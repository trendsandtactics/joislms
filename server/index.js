import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import net from 'net';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as webpush from 'web-push';
import { fileURLToPath } from 'url';
import pool, {
  initDb,
  ensureDb,
  isDbConnected,
  connectionError,
  markDbConnected,
  markDbDisconnected,
  getDbDiagnosticHint,
  getMemoryStore
} from './db.js';
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  extractTokenFromRequest,
  getE2eeSchoolKey,
  getDefaultAdminSeedConfig,
  findBootstrapAccount,
  isAllowedColumn,
  sanitizeUserRecord,
  isMaskedAadhaar,
  validateCameraUrl,
  validateUploadDataUrl,
  createRateLimiter,
  securityHeadersMiddleware
} from './security.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, '..', 'dist');

const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(securityHeadersMiddleware);

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'http://localhost:3000',
  'http://localhost:5000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost'
]);

const ENV_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);
for (const o of ENV_ORIGINS) DEFAULT_ALLOWED_ORIGINS.add(o);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (DEFAULT_ALLOWED_ORIGINS.has(origin) || origin.endsWith('.vercel.app')) {
      return callback(null, true);
    }
    return callback(new Error('CORS origin not allowed'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, keyPrefix: 'login' });
const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 250, keyPrefix: 'api' });

app.use('/api/', apiLimiter);

const ALLOWED_TABLES = new Set([
  'students',
  'staff',
  'invoices',
  'leave_requests',
  'notices',
  'chats',
  'certificates',
  'attendance_records',
  'attendance_logs',
  'announcements',
  'homework',
  'timetable',
  'results',
  'buses',
  'cameras'
]);

const toSnakeTable = (str) => str.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
const toSnakeCaseKey = (str) => str.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();

const resolveSafeTable = (collection) => {
  const table = toSnakeTable(String(collection || ''));
  return ALLOWED_TABLES.has(table) ? table : null;
};

const toCamelCase = (obj) => {
  if (!obj || typeof obj !== 'object') return obj;
  if (obj instanceof Date) {
    return obj.toISOString().split('T')[0];
  }
  if (Array.isArray(obj)) return obj.map(toCamelCase);
  const camelObj = {};
  for (const key in obj) {
    const camelKey = key.replace(/(_\w)/g, (m) => m[1].toUpperCase());
    let value = obj[key];
    if (typeof value === 'string' && (value.startsWith('{') || value.startsWith('['))) {
      try {
        value = JSON.parse(value);
      } catch (e) {}
    }
    if (value !== null && typeof value === 'object') {
      value = toCamelCase(value);
    }
    camelObj[camelKey] = value;
  }
  return camelObj;
};

const processRowForClient = (row) => toCamelCase(row);

// ---------------------------------------------------------------------------
// Database Helper Functions (SQL-Injection Safe via Whitelisted Columns)
// ---------------------------------------------------------------------------
async function fetchCollectionRaw(collection) {
  const table = resolveSafeTable(collection);
  if (!table) return [];
  const memStore = getMemoryStore(collection);
  if (!isDbConnected || !pool) {
    return [...memStore];
  }
  try {
    const [rows] = await pool.query(`SELECT * FROM \`${table}\``);
    const data = rows.map(processRowForClient);
    const dbIds = new Set(data.map(i => i.id));
    const pendingMem = memStore.filter(i => i && i.id && !dbIds.has(i.id));
    return [...data, ...pendingMem];
  } catch (error) {
    console.error(`Error fetching collection ${table}:`, error.message);
    return [...memStore];
  }
}

async function insertOrUpdateItem(table, item) {
  if (!pool) return;
  const columns = [];
  const values = [];
  const placeholders = [];

  for (const key in item) {
    if (item[key] === undefined) continue;
    const snakeKey = toSnakeCaseKey(key);
    if (!isAllowedColumn(table, snakeKey)) continue;
    columns.push(`\`${snakeKey}\``);

    let val = item[key];
    if (val !== null && typeof val === 'object') {
      val = JSON.stringify(val);
    }
    values.push(val);
    placeholders.push('?');
  }

  if (columns.length === 0) return;

  const sql = `INSERT INTO \`${table}\` (${columns.join(', ')}) VALUES (${placeholders.join(', ')}) ON DUPLICATE KEY UPDATE ${columns.map(c => `${c}=VALUES(${c})`).join(', ')}`;
  await pool.query(sql, values);
}

async function updateItemColumns(table, id, updates) {
  if (!pool) return;
  const setClauses = [];
  const values = [];

  for (const key in updates) {
    if (key === 'id' || updates[key] === undefined) continue;
    const snakeKey = toSnakeCaseKey(key);
    if (!isAllowedColumn(table, snakeKey)) continue;
    setClauses.push(`\`${snakeKey}\` = ?`);

    let val = updates[key];
    if (val !== null && typeof val === 'object') {
      val = JSON.stringify(val);
    }
    values.push(val);
  }

  if (setClauses.length === 0) return;
  values.push(id);
  const sql = `UPDATE \`${table}\` SET ${setClauses.join(', ')} WHERE \`id\` = ?`;
  await pool.query(sql, values);
}

// ---------------------------------------------------------------------------
// Authentication Middleware & Cookie Helper
// ---------------------------------------------------------------------------
function setSessionCookie(res, req, token) {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `jois_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${60 * 60 * 24}`
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res, req) {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = ['jois_session=', 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function requireAuth(req, res, next) {
  const token = extractTokenFromRequest(req);
  const decoded = verifySessionToken(token);
  if (!decoded) {
    if (token && process.env.VERCEL && (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 16)) {
      return res.status(401).json({
        error: 'Server AUTH_SECRET is not set in Vercel Environment Variables. Add AUTH_SECRET (16+ chars) and redeploy.',
        code: 'MISSING_AUTH_SECRET'
      });
    }
    return res.status(401).json({ error: 'Authentication required' });
  }
  req.user = decoded;
  next();
}

// ---------------------------------------------------------------------------
// Privacy & RBAC Scoping Helpers
// ---------------------------------------------------------------------------
const ADMIN_ROLES = new Set(['Admin', 'Founder']);

function getUserIdentifiers(user) {
  const ids = new Set();
  if (user?.id) ids.add(user.id);
  if (user?.parentId) ids.add(user.parentId);
  return ids;
}

async function getParentStudentIds(user) {
  const allStudents = await fetchCollectionRaw('students');
  const cleanPhone = (user.phone || '').replace(/\s+/g, '');
  const matched = allStudents.filter(s =>
    s &&
    (s.id === user.id ||
      (user.parentId && s.parentId === user.parentId) ||
      (cleanPhone && s.parentPhone && s.parentPhone.replace(/\s+/g, '') === cleanPhone))
  );
  return new Set(matched.map(s => s.id));
}

async function getTeacherStudentIds(user) {
  const allStudents = await fetchCollectionRaw('students');
  if (!user.classAssigned) return new Set(allStudents.map(s => s.id));
  return new Set(allStudents.filter(s => s.program === user.classAssigned).map(s => s.id));
}

async function filterCollectionForUser(collection, rows, user) {
  const role = user.role;

  if (ADMIN_ROLES.has(role)) {
    if (collection === 'students' || collection === 'staff') {
      return rows.map(r => sanitizeUserRecord(r, collection, role, user));
    }
    return rows;
  }

  if (role === 'Bus Manager') {
    if (collection === 'buses' || collection === 'cameras' || collection === 'notices' || collection === 'announcements' || collection === 'timetable') {
      return rows;
    }
    if (collection === 'students') {
      return rows.map(r => sanitizeUserRecord(r, 'students', role, user));
    }
    if (collection === 'staff') {
      return rows.map(r => sanitizeUserRecord(r, 'staff', role, user));
    }
    if (collection === 'chats') {
      const ids = getUserIdentifiers(user);
      return rows.filter(c => ids.has(c.senderId) || ids.has(c.receiverId) || c.receiverId === 'ALL' || String(c.receiverId || '').startsWith('GROUP_'));
    }
    return [];
  }

  if (role === 'Teacher') {
    if (collection === 'invoices') return [];
    if (collection === 'students') {
      const filtered = user.classAssigned ? rows.filter(s => s.program === user.classAssigned) : rows;
      return filtered.map(r => sanitizeUserRecord(r, 'students', role, user));
    }
    if (collection === 'staff') {
      return rows.map(r => sanitizeUserRecord(r, 'staff', role, user));
    }
    if (collection === 'chats') {
      const ids = getUserIdentifiers(user);
      return rows.filter(c => ids.has(c.senderId) || ids.has(c.receiverId) || c.receiverId === 'ALL' || String(c.receiverId || '').startsWith('GROUP_'));
    }
    if (collection === 'leaveRequests') {
      const teacherStudentIds = await getTeacherStudentIds(user);
      return rows.filter(l => l.staffId === user.id || (l.studentId && teacherStudentIds.has(l.studentId)));
    }
    if (collection === 'timetable') {
      if (!user.classAssigned) return rows;
      return rows.filter(t => !t.program || t.program === 'All' || t.program === user.classAssigned);
    }
    if (collection === 'homework') {
      if (!user.classAssigned) return rows;
      const teacherStudentIds = await getTeacherStudentIds(user);
      return rows.filter(h =>
        (!h.program || h.program === 'All' || h.program === user.classAssigned) &&
        (!h.studentId || teacherStudentIds.has(h.studentId))
      );
    }
    if (collection === 'results') {
      if (!user.classAssigned) return rows;
      const teacherStudentIds = await getTeacherStudentIds(user);
      return rows.filter(r => r.program === user.classAssigned || teacherStudentIds.has(r.studentId));
    }
    return rows;
  }

  if (role === 'Parent') {
    const childIds = await getParentStudentIds(user);
    const parentIds = getUserIdentifiers(user);

    switch (collection) {
      case 'students':
        return rows.filter(s => childIds.has(s.id)).map(r => sanitizeUserRecord(r, 'students', role, user));
      case 'staff':
        return rows.map(r => sanitizeUserRecord(r, 'staff', role, user));
      case 'invoices':
        return rows.filter(inv => childIds.has(inv.studentId));
      case 'leaveRequests':
        return rows.filter(l => childIds.has(l.studentId) || parentIds.has(l.parentId));
      case 'certificates':
        return rows.filter(c => childIds.has(c.studentId));
      case 'attendanceLogs':
        return rows.filter(l => childIds.has(l.studentId));
      case 'results':
        return rows.filter(r => childIds.has(r.studentId));
      case 'homework': {
        const children = (await fetchCollectionRaw('students')).filter(s => childIds.has(s.id));
        const programs = new Set(children.map(c => c.program).filter(Boolean));
        if (user.program) programs.add(user.program);
        return rows.filter(h =>
          (h.studentId && childIds.has(h.studentId)) ||
          (!h.studentId && (!h.program || h.program === 'All' || programs.has(h.program)))
        );
      }
      case 'announcements': {
        const children = (await fetchCollectionRaw('students')).filter(s => childIds.has(s.id));
        const programs = new Set(children.map(c => c.program).filter(Boolean));
        if (user.program) programs.add(user.program);
        return rows.filter(a => !a.classId || a.classId === 'All' || programs.has(a.classId));
      }
      case 'notices': {
        const children = (await fetchCollectionRaw('students')).filter(s => childIds.has(s.id));
        const programs = new Set(children.map(c => c.program).filter(Boolean));
        if (user.program) programs.add(user.program);
        return rows.filter(n => !n.targetGroup || n.targetGroup === 'All' || programs.has(n.targetGroup));
      }
      case 'chats':
        return rows.filter(c => parentIds.has(c.senderId) || parentIds.has(c.receiverId) || c.receiverId === 'ALL' || String(c.receiverId || '').startsWith('GROUP_'));
      case 'timetable': {
        const children = (await fetchCollectionRaw('students')).filter(s => childIds.has(s.id));
        const programs = new Set(children.map(c => c.program).filter(Boolean));
        if (user.program) programs.add(user.program);
        return rows.filter(t => !t.program || t.program === 'All' || programs.has(t.program));
      }
      case 'attendanceRecords':
      case 'buses':
        return rows;
      case 'cameras': {
        const perms = await getSavedRolePermissions();
        if (Array.isArray(perms?.Parent) && perms.Parent.includes('Security')) {
          return rows;
        }
        return [];
      }
      default:
        return [];
    }
  }

  return [];
}

async function authorizeWrite(collection, method, body, targetId, user) {
  const role = user.role;
  if (ADMIN_ROLES.has(role)) return { allowed: true };

  if (collection === 'chats') {
    if (method === 'POST') {
      const ids = getUserIdentifiers(user);
      if (!body.senderId || !ids.has(body.senderId)) {
        return { allowed: false, reason: 'Cannot send messages on behalf of another user' };
      }
      return { allowed: true };
    }
    return { allowed: false, reason: 'Only administrators can modify or delete chat logs' };
  }

  if (role === 'Bus Manager') {
    if (collection === 'buses' || collection === 'cameras') return { allowed: true };
    if ((collection === 'notices' || collection === 'announcements') && method === 'POST') return { allowed: true };
    if (collection === 'staff' && method === 'PUT' && targetId === user.id) {
      if (Object.keys(body || {}).every(k => k === 'signature')) return { allowed: true };
    }
    return { allowed: false, reason: 'Insufficient permissions for this resource' };
  }

  if (role === 'Teacher') {
    if (['attendanceRecords', 'attendanceLogs', 'announcements', 'notices'].includes(collection)) {
      return { allowed: true };
    }
    if (['timetable', 'homework', 'results'].includes(collection)) {
      const assigned = typeof user.classAssigned === 'string' ? user.classAssigned.trim() : '';
      if (!assigned) return { allowed: true };
      const norm = (v) => (typeof v === 'string' ? v.trim() : '');
      if (method === 'POST') {
        if (body?.program && norm(body.program) !== assigned) {
          return { allowed: false, reason: `Teachers can only manage ${collection} for their allocated class (${assigned})` };
        }
        if (!body.program) body.program = assigned;
        if (body?.studentId) {
          const teacherStudentIds = await getTeacherStudentIds(user);
          if (!teacherStudentIds.has(body.studentId)) {
            return { allowed: false, reason: `Selected student does not belong to your allocated class (${assigned})` };
          }
        }
        return { allowed: true };
      }
      const existing = (await fetchCollectionRaw(collection)).find(item => item.id === targetId);
      if (existing && norm(existing.program) !== assigned) {
        return { allowed: false, reason: `Teachers can only modify ${collection} for their allocated class (${assigned})` };
      }
      if (method === 'PUT' && body) {
        if (body.program && norm(body.program) !== assigned) {
          return { allowed: false, reason: `Cannot reassign ${collection} outside your allocated class (${assigned})` };
        }
        if (body.studentId) {
          const teacherStudentIds = await getTeacherStudentIds(user);
          if (!teacherStudentIds.has(body.studentId)) {
            return { allowed: false, reason: `Selected student does not belong to your allocated class (${assigned})` };
          }
        }
      }
      return { allowed: true };
    }
    if (collection === 'students' && method === 'PUT') {
      const keys = Object.keys(body || {});
      if (keys.every(k => k === 'attendance')) return { allowed: true };
      return { allowed: false, reason: 'Teachers can only update student attendance' };
    }
    if (collection === 'leaveRequests') {
      if (method === 'POST') return { allowed: true };
      if (method === 'PUT') return { allowed: true };
    }
    if (collection === 'certificates' && method === 'PUT') {
      if (body?.status === 'Verified' || body?.status === 'Declined') return { allowed: true };
      return { allowed: false, reason: 'Only Admin/Founder can issue certificates' };
    }
    if (collection === 'staff' && method === 'PUT' && targetId === user.id) {
      if (Object.keys(body || {}).every(k => k === 'signature')) return { allowed: true };
    }
    return { allowed: false, reason: 'Insufficient permissions for this operation' };
  }

  if (role === 'Parent') {
    const childIds = await getParentStudentIds(user);
    const parentIds = getUserIdentifiers(user);

    if (collection === 'leaveRequests' && method === 'POST') {
      if (!body.studentId || !childIds.has(body.studentId)) {
        return { allowed: false, reason: 'Can only request leave for your own child' };
      }
      body.status = 'Pending';
      body.parentId = user.parentId || user.id;
      return { allowed: true };
    }

    if (collection === 'certificates' && method === 'POST') {
      if (!body.studentId || !childIds.has(body.studentId)) {
        return { allowed: false, reason: 'Can only request documents for your own child' };
      }
      body.status = 'Pending';
      delete body.issueDate;
      return { allowed: true };
    }

    if (collection === 'invoices' && method === 'PUT') {
      const allInvoices = await fetchCollectionRaw('invoices');
      const targetInvoice = allInvoices.find(i => i.id === targetId);
      if (!targetInvoice || !childIds.has(targetInvoice.studentId)) {
        return { allowed: false, reason: 'Cannot access another family invoice' };
      }
      const allowedKeys = new Set(['status', 'paymentMethod', 'paidAt']);
      if (!Object.keys(body || {}).every(k => allowedKeys.has(k)) || body.status !== 'Paid') {
        return { allowed: false, reason: 'Invalid invoice update' };
      }
      return { allowed: true };
    }

    if (collection === 'students' && method === 'PUT' && childIds.has(targetId)) {
      const keys = Object.keys(body || {});
      if (keys.every(k => k === 'feesStatus' || k === 'signature')) {
        return { allowed: true };
      }
    }

    if (collection === 'announcements' && method === 'PUT') {
      const keys = Object.keys(body || {});
      if (keys.every(k => k === 'readBy' || k === 'likes' || k === 'updatedAt')) {
        return { allowed: true };
      }
    }

    if (collection === 'leaveRequests' && method === 'DELETE') {
      const allLeaves = await fetchCollectionRaw('leaveRequests');
      const target = allLeaves.find(l => l.id === targetId);
      if (target && (childIds.has(target.studentId) || parentIds.has(target.parentId)) && target.status === 'Pending') {
        return { allowed: true };
      }
    }

    return { allowed: false, reason: 'Insufficient permissions for this operation' };
  }

  return { allowed: false, reason: 'Forbidden' };
}

// Build normalized chat thread summaries from message rows
function buildThreadSummaries(rows, userId, isSnakeCase) {
  const threadsMap = new Map();
  const sorted = [...rows].sort((a, b) => {
    const ta = new Date(a.timestamp || a.created_at || 0).getTime();
    const tb = new Date(b.timestamp || b.created_at || 0).getTime();
    return ta - tb;
  });

  for (const raw of sorted) {
    const msg = isSnakeCase ? processRowForClient(raw) : raw;
    const senderId = msg.senderId;
    const receiverId = msg.receiverId;
    if (senderId !== userId && receiverId !== userId) continue;

    const partnerId = senderId === userId ? receiverId : senderId;
    if (!partnerId || partnerId === 'ALL' || partnerId.startsWith('GROUP_')) continue;

    const threadId = [userId, partnerId].sort().join(':');
    if (!threadsMap.has(threadId)) {
      threadsMap.set(threadId, {
        threadId,
        participants: [userId, partnerId],
        lastMessage: msg,
        unreadCount: 0
      });
    }
    const thread = threadsMap.get(threadId);
    thread.lastMessage = msg;
    if (receiverId === userId && !msg.isRead) {
      thread.unreadCount += 1;
    }
  }
  return Array.from(threadsMap.values());
}

// ---------------------------------------------------------------------------
// Public Health Endpoint (Sanitized - no DB IP/User/Error leaks)
// ---------------------------------------------------------------------------
app.get('/api/health', async (req, res) => {
  await ensureDb();
  const token = extractTokenFromRequest(req);
  const caller = verifySessionToken(token);
  const isAdmin = caller && ADMIN_ROLES.has(caller.role);

  if (!isDbConnected || !pool) {
    return res.json({
      status: 'fallback',
      dbConnected: false,
      ...(isAdmin
        ? {
            database: 'Local Cache Mode',
            errorCode: connectionError,
            error: getDbDiagnosticHint()
          }
        : {})
    });
  }
  let connection = null;
  try {
    connection = await pool.getConnection();
    await connection.query('SELECT 1');
    markDbConnected();
    return res.json({
      status: 'ok',
      dbConnected: true,
      ...(isAdmin ? { database: (process.env.DB_NAME || '').trim() || 'MySQL' } : {})
    });
  } catch (err) {
    markDbDisconnected(err);
    return res.json({
      status: 'fallback',
      dbConnected: false,
      ...(isAdmin
        ? {
            database: 'Local Cache Mode',
            errorCode: connectionError,
            error: getDbDiagnosticHint()
          }
        : {})
    });
  } finally {
    if (connection) connection.release();
  }
});

// ---------------------------------------------------------------------------
// Authentication Endpoints (MySQL-Backed Admin + Staff + Students)
// ---------------------------------------------------------------------------
const memoryAppMeta = new Map();
let adminSeedCheckedForDb = false;

async function getAppMetaFlag(key) {
  if (memoryAppMeta.has(key)) return memoryAppMeta.get(key);
  if (isDbConnected && pool) {
    try {
      const [rows] = await pool.query('SELECT `meta_value` FROM `app_meta` WHERE `meta_key` = ? LIMIT 1', [key]);
      if (rows?.[0]?.meta_value !== undefined) {
        memoryAppMeta.set(key, rows[0].meta_value);
        return rows[0].meta_value;
      }
    } catch {}
  }
  return null;
}

async function setAppMetaFlag(key, value) {
  memoryAppMeta.set(key, String(value));
  if (isDbConnected && pool) {
    try {
      await pool.query(
        'INSERT INTO `app_meta` (`meta_key`, `meta_value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `meta_value` = VALUES(`meta_value`)',
        [key, String(value)]
      );
    } catch {}
  }
}

async function ensureDefaultAdminInStaff() {
  const seed = getDefaultAdminSeedConfig();
  const memStaff = getMemoryStore('staff');

  const applyRenameIfLegacy = (rec) => {
    if (!rec) return false;
    const nm = String(rec.name || '').trim();
    const fn = String(rec.firstName || '').trim();
    if (/^sathya/i.test(nm) || /^sathya/i.test(fn)) {
      rec.name = 'Admin';
      rec.firstName = 'Admin';
      rec.lastName = '';
      return true;
    }
    return false;
  };

  if (isDbConnected && pool) {
    if (!adminSeedCheckedForDb) {
      try {
        await pool.query(
          "UPDATE `staff` SET `name` = 'Admin', `first_name` = 'Admin', `last_name` = '' WHERE (`id` = ? OR REPLACE(`phone`, ' ', '') = ? OR `role` IN ('Admin', 'Principal')) AND (`name` LIKE 'Sathya%' OR `first_name` LIKE 'Sathya%')",
          [seed.id, seed.phone]
        );
        const [rows] = await pool.query('SELECT * FROM `staff` WHERE `id` = ? LIMIT 1', [seed.id]);
        if (!rows || rows.length === 0) {
          const [phoneRows] = await pool.query(
            "SELECT * FROM `staff` WHERE REPLACE(`phone`, ' ', '') = ? LIMIT 1",
            [seed.phone]
          );
          if (phoneRows && phoneRows.length > 0) {
            const existingByPhone = processRowForClient(phoneRows[0]);
            if (applyRenameIfLegacy(existingByPhone)) {
              await updateItemColumns('staff', existingByPhone.id, {
                name: 'Admin',
                firstName: 'Admin',
                lastName: ''
              });
            }
            const idx = memStaff.findIndex(s => s.id === existingByPhone.id);
            if (idx === -1) memStaff.push(existingByPhone);
            else memStaff[idx] = { ...memStaff[idx], ...existingByPhone };
          } else {
            const initialAdmin = {
              id: seed.id,
              firstName: seed.firstName,
              lastName: seed.lastName,
              name: seed.name,
              phone: seed.phone,
              role: seed.role,
              status: seed.status,
              password: hashPassword(seed.defaultPassword)
            };
            await insertOrUpdateItem('staff', initialAdmin);
            const idx = memStaff.findIndex(s => s.id === seed.id);
            if (idx === -1) memStaff.push(initialAdmin);
          }
        } else {
          const existing = processRowForClient(rows[0]);
          if (applyRenameIfLegacy(existing)) {
            await updateItemColumns('staff', seed.id, {
              name: 'Admin',
              firstName: 'Admin',
              lastName: ''
            });
          }
          if (!existing.password) {
            const hashed = hashPassword(seed.defaultPassword);
            existing.password = hashed;
            await updateItemColumns('staff', seed.id, { password: hashed });
          }
          const idx = memStaff.findIndex(s => s.id === seed.id);
          if (idx === -1) memStaff.push(existing);
          else memStaff[idx] = { ...memStaff[idx], ...existing };
        }
        adminSeedCheckedForDb = true;
      } catch (err) {
        console.warn('⚠️ [Auth] Could not sync Admin account in MySQL:', err.message);
      }
    }
    return;
  }

  const memIdx = memStaff.findIndex(s => s && s.id === seed.id);
  if (memIdx === -1) {
    memStaff.push({
      id: seed.id,
      firstName: seed.firstName,
      lastName: seed.lastName,
      name: seed.name,
      phone: seed.phone,
      role: seed.role,
      status: seed.status,
      password: hashPassword(seed.defaultPassword)
    });
  } else {
    applyRenameIfLegacy(memStaff[memIdx]);
  }
}

app.post('/api/auth/login', loginLimiter, async (req, res) => {
  await ensureDb();
  await ensureDefaultAdminInStaff();
  const { phone, password } = req.body || {};
  if (!phone || !password || typeof phone !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Phone number and password are required' });
  }

  const cleanPhone = phone.replace(/\s+/g, '');

  // 1. Check Staff & Students in MySQL / memory first (supports updated MySQL Admin & user passwords)
  const [staffRows, studentRows] = await Promise.all([
    fetchCollectionRaw('staff'),
    fetchCollectionRaw('students')
  ]);

  const matchedStaffList = staffRows.filter(
    s => s && s.phone && s.phone.replace(/\s+/g, '') === cleanPhone
  );
  let staffMember = matchedStaffList.find(s => verifyPassword(password, s.password));

  if (!staffMember) {
    const adminRow = matchedStaffList.find(s => s.id === 'ADM-001');
    if (adminRow) {
      const customized = (await getAppMetaFlag('admin_password_customized')) === 'true';
      if (!customized) {
        const legacyMatch = findBootstrapAccount(cleanPhone, password);
        if (legacyMatch && legacyMatch.user?.id === 'ADM-001') {
          const upgradedHash = hashPassword(password);
          adminRow.password = upgradedHash;
          const memStaff = getMemoryStore('staff');
          const mIdx = memStaff.findIndex(s => s.id === 'ADM-001');
          if (mIdx !== -1) memStaff[mIdx].password = upgradedHash;
          if (isDbConnected && pool) {
            updateItemColumns('staff', 'ADM-001', { password: upgradedHash }).catch(() => {});
          }
          staffMember = adminRow;
        }
      }
    }
  }

  if (staffMember) {
    // Transparently upgrade legacy plaintext password to scrypt hash
    if (staffMember.password && !staffMember.password.startsWith('scrypt$')) {
      const upgradedHash = hashPassword(password);
      staffMember.password = upgradedHash;
      updateItemColumns('staff', staffMember.id, { password: upgradedHash }).catch(() => {});
    }

    let assignedRole = 'Teacher';
    if (staffMember.role === 'Admin' || staffMember.role === 'Principal') {
      assignedRole = 'Admin';
    } else if (staffMember.role === 'Founder') {
      assignedRole = 'Founder';
    } else if (staffMember.role === 'Driver') {
      assignedRole = 'Bus Manager';
    }

    const safeUser = sanitizeUserRecord(staffMember, 'staff', assignedRole, staffMember);
    if (assignedRole === 'Admin' && (/^sathya/i.test(String(safeUser.name || '')) || /^sathya/i.test(String(safeUser.firstName || '')))) {
      safeUser.name = 'Admin';
      safeUser.firstName = 'Admin';
      safeUser.lastName = '';
      if (isDbConnected && pool) {
        updateItemColumns('staff', staffMember.id, { name: 'Admin', firstName: 'Admin', lastName: '' }).catch(() => {});
      }
    }
    const token = createSessionToken({
      id: staffMember.id,
      role: assignedRole,
      phone: cleanPhone,
      classAssigned: staffMember.classAssigned
    });
    setSessionCookie(res, req, token);
    return res.json({
      token,
      user: safeUser,
      role: assignedRole,
      e2eeKey: getE2eeSchoolKey()
    });
  }

  const student = studentRows.find(
    s => s && s.parentPhone && s.parentPhone.replace(/\s+/g, '') === cleanPhone && verifyPassword(password, s.password)
  );
  if (student) {
    if (student.password && !student.password.startsWith('scrypt$')) {
      const upgradedHash = hashPassword(password);
      student.password = upgradedHash;
      updateItemColumns('students', student.id, { password: upgradedHash }).catch(() => {});
    }

    const safeUser = sanitizeUserRecord(student, 'students', 'Parent', student);
    const token = createSessionToken({
      id: student.id,
      parentId: student.parentId || `PAR-${student.id}`,
      role: 'Parent',
      phone: cleanPhone,
      program: student.program
    });
    setSessionCookie(res, req, token);
    return res.json({
      token,
      user: safeUser,
      role: 'Parent',
      e2eeKey: getE2eeSchoolKey()
    });
  }

  // 2. Fallback to server-side bootstrap accounts (Founder / Demo accounts if not yet stored in DB)
  const bootstrapMatch = findBootstrapAccount(cleanPhone, password);
  if (bootstrapMatch && (bootstrapMatch.user?.id !== 'ADM-001' || matchedStaffList.length === 0)) {
    const { user, role } = bootstrapMatch;
    const token = createSessionToken({
      id: user.id,
      parentId: user.parentId,
      role,
      phone: cleanPhone,
      classAssigned: user.classAssigned,
      program: user.program
    });
    setSessionCookie(res, req, token);
    return res.json({
      token,
      user,
      role,
      e2eeKey: getE2eeSchoolKey()
    });
  }

  return res.status(401).json({ error: 'Invalid phone number or password. Please try again.' });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res, req);
  res.json({ success: true });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  await ensureDb();
  await ensureDefaultAdminInStaff();
  const collection = req.user.role === 'Parent' ? 'students' : 'staff';
  let liveProfile = {};
  try {
    const rows = await fetchCollectionRaw(collection);
    const match = rows.find(r => r && r.id === req.user.id);
    if (match) {
      const safe = sanitizeUserRecord(match, collection, req.user.role, match);
      liveProfile = {
        name: safe.name,
        firstName: safe.firstName,
        lastName: safe.lastName,
        image: safe.image,
        signature: safe.signature
      };
    }
  } catch {}
  if (
    (req.user.id === 'ADM-001' && (!liveProfile.name || /^sathya/i.test(String(liveProfile.name)))) ||
    (req.user.role === 'Admin' && /^sathya/i.test(String(liveProfile.name || '')))
  ) {
    liveProfile.name = 'Admin';
    liveProfile.firstName = 'Admin';
    liveProfile.lastName = '';
  }

  res.json({
    user: {
      id: req.user.id,
      parentId: req.user.parentId,
      role: req.user.role,
      phone: req.user.phone,
      classAssigned: req.user.classAssigned,
      program: req.user.program,
      ...liveProfile
    },
    role: req.user.role,
    e2eeKey: getE2eeSchoolKey()
  });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  await ensureDb();
  await ensureDefaultAdminInStaff();
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters long' });
  }

  const collection = req.user.role === 'Parent' ? 'students' : 'staff';
  const table = resolveSafeTable(collection);
  const rows = await fetchCollectionRaw(collection);
  let target = rows.find(r => r.id === req.user.id);
  const cleanPhone = String(req.user.phone || '').replace(/\s+/g, '');

  if (!target && collection === 'staff') {
    if (!currentPassword) {
      return res.status(400).json({ error: 'Current password is required' });
    }
    const bootstrapVerify = findBootstrapAccount(cleanPhone, currentPassword);
    if (!bootstrapVerify || bootstrapVerify.user?.id !== req.user.id) {
      return res.status(403).json({ error: 'Current password is incorrect' });
    }
    const hashed = hashPassword(newPassword);
    const newStaffRecord = {
      id: req.user.id,
      firstName: bootstrapVerify.user.firstName || bootstrapVerify.user.name || req.user.role,
      lastName: bootstrapVerify.user.lastName || '',
      name: bootstrapVerify.user.name || req.user.role,
      phone: cleanPhone,
      role: req.user.role,
      status: 'Active',
      password: hashed
    };
    const memStore = getMemoryStore('staff');
    memStore.push(newStaffRecord);
    if (isDbConnected && pool) {
      await insertOrUpdateItem(table, newStaffRecord);
    }
    if (req.user.id === 'ADM-001') {
      await setAppMetaFlag('admin_password_customized', 'true');
    }
    return res.json({ success: true });
  }

  if (!target) {
    return res.status(404).json({ error: 'Account record not found' });
  }

  if (target.password) {
    if (!currentPassword) {
      return res.status(400).json({ error: 'Current password is required' });
    }
    let validCurrent = verifyPassword(currentPassword, target.password);
    if (!validCurrent && target.id === 'ADM-001') {
      const customized = (await getAppMetaFlag('admin_password_customized')) === 'true';
      if (!customized) {
        const legacyMatch = findBootstrapAccount(cleanPhone, currentPassword);
        if (legacyMatch && legacyMatch.user?.id === 'ADM-001') {
          validCurrent = true;
        }
      }
    }
    if (!validCurrent) {
      return res.status(403).json({ error: 'Current password is incorrect' });
    }
  }

  const hashed = hashPassword(newPassword);
  const memStore = getMemoryStore(collection);
  const idx = memStore.findIndex(i => i.id === req.user.id);
  if (idx !== -1) {
    memStore[idx].password = hashed;
  } else {
    memStore.push({ ...target, password: hashed });
  }

  if (isDbConnected && pool) {
    await insertOrUpdateItem(table, { ...target, password: hashed });
  }
  if (req.user.id === 'ADM-001') {
    await setAppMetaFlag('admin_password_customized', 'true');
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Real-Time Notification SSE Hub & Polling Feed (Scoped per Role & Family/Class)
// ---------------------------------------------------------------------------
const sseClients = new Set();
const recentNotificationLog = [];
const MAX_RECENT_NOTIFICATIONS = 200;
const memoryPushSubscriptions = new Map(); // endpointHash -> subscription record
const memoryNotificationReads = new Map(); // userId -> Set<fingerprint>
let cachedVapidConfig = null;
let vapidInitPromise = null;

function hashPushEndpoint(endpoint) {
  return crypto.createHash('sha256').update(String(endpoint || '')).digest('hex');
}

async function ensureVapidConfig() {
  if (cachedVapidConfig) return cachedVapidConfig;
  if (vapidInitPromise) return vapidInitPromise;

  vapidInitPromise = (async () => {
    await ensureDb();
    const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
    const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
    const envSubject = (process.env.VAPID_SUBJECT || 'mailto:admin@joischools.com').trim();

    if (envPublic && envPrivate) {
      webpush.setVapidDetails(envSubject, envPublic, envPrivate);
      cachedVapidConfig = { publicKey: envPublic, privateKey: envPrivate, subject: envSubject };
      return cachedVapidConfig;
    }

    if (isDbConnected && pool) {
      try {
        const [rows] = await pool.query(
          'SELECT `public_key`, `private_key`, `subject` FROM `push_config` WHERE `id` = ? LIMIT 1',
          ['default']
        );
        if (rows?.[0]?.public_key && rows?.[0]?.private_key) {
          const subject = rows[0].subject || envSubject;
          webpush.setVapidDetails(subject, rows[0].public_key, rows[0].private_key);
          cachedVapidConfig = {
            publicKey: rows[0].public_key,
            privateKey: rows[0].private_key,
            subject
          };
          return cachedVapidConfig;
        }
      } catch {}
    }

    const generated = webpush.generateVAPIDKeys();
    webpush.setVapidDetails(envSubject, generated.publicKey, generated.privateKey);
    cachedVapidConfig = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject: envSubject
    };

    if (isDbConnected && pool) {
      try {
        await pool.query(
          'INSERT INTO `push_config` (`id`, `public_key`, `private_key`, `subject`) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE `public_key` = VALUES(`public_key`), `private_key` = VALUES(`private_key`), `subject` = VALUES(`subject`)',
          ['default', generated.publicKey, generated.privateKey, envSubject]
        );
      } catch {}
    }
    return cachedVapidConfig;
  })().finally(() => {
    vapidInitPromise = null;
  });

  return vapidInitPromise;
}

async function listPushSubscriptions() {
  if (isDbConnected && pool) {
    try {
      const [rows] = await pool.query('SELECT * FROM `push_subscriptions`');
      const list = rows.map(r => ({
        id: r.id,
        endpoint: r.endpoint,
        endpointHash: r.endpoint_hash,
        userId: r.user_id,
        parentId: r.parent_id,
        role: r.role,
        phone: r.phone,
        classAssigned: r.class_assigned,
        program: r.program,
        keys: { p256dh: r.p256dh, auth: r.auth },
        userAgent: r.user_agent
      }));
      for (const item of list) {
        memoryPushSubscriptions.set(item.endpointHash, item);
      }
      return list;
    } catch {}
  }
  return Array.from(memoryPushSubscriptions.values());
}

async function deletePushSubscriptionByHash(endpointHash) {
  memoryPushSubscriptions.delete(endpointHash);
  if (isDbConnected && pool) {
    try {
      await pool.query('DELETE FROM `push_subscriptions` WHERE `endpoint_hash` = ?', [endpointHash]);
    } catch {}
  }
}

function buildPushClickUrl(event) {
  const params = new URLSearchParams();
  if (event.view) params.set('view', String(event.view));
  if (event.category) params.set('category', String(event.category));
  if (event.senderId) params.set('senderId', String(event.senderId));
  if (event.senderName) params.set('senderName', String(event.senderName));
  if (event.senderRole) params.set('senderRole', String(event.senderRole));
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}

async function sendWebPushForEvent(event) {
  if (!event || event.type !== 'notification') return { sent: 0, failed: 0, total: 0 };
  const subs = await listPushSubscriptions();
  if (subs.length === 0) return { sent: 0, failed: 0, total: 0 };

  const vapid = await ensureVapidConfig().catch(() => null);
  if (!vapid) return { sent: 0, failed: 0, total: 0 };

  const title = event.category === 'chat' && !String(event.title || '').startsWith('Message from ')
    ? `Message from ${event.title || 'JOIS User'}`
    : (event.title || 'JOIS LMS Update');
  const body = event.subtitle || 'Tap to view details in JOIS LMS';
  const payloadStr = JSON.stringify({
    title,
    body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: event.fingerprint || event.id || `jois-${Date.now()}`,
    url: buildPushClickUrl(event),
    category: event.category || 'announcement',
    view: event.view || 'Home',
    senderId: event.senderId || null,
    senderName: event.senderName || null,
    senderRole: event.senderRole || null,
    fingerprint: event.fingerprint || event.id || null
  });

  const targets = [];
  for (const sub of subs) {
    const subUser = {
      id: sub.userId,
      parentId: sub.parentId,
      role: sub.role,
      phone: sub.phone,
      classAssigned: sub.classAssigned,
      program: sub.program
    };
    if (await shouldReceiveNotification(subUser, event)) {
      targets.push(sub);
    }
  }

  let sent = 0;
  let failed = 0;
  await Promise.allSettled(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payloadStr,
          { TTL: 86400, timeout: 5000 }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const status = err?.statusCode;
        if (status === 404 || status === 410) {
          await deletePushSubscriptionByHash(sub.endpointHash);
        }
      }
    })
  );

  return { sent, failed, total: targets.length };
}

async function getReadFingerprintsForUser(userId) {
  if (!userId) return new Set();
  const memSet = memoryNotificationReads.get(userId) || new Set();
  if (isDbConnected && pool) {
    try {
      const [rows] = await pool.query(
        'SELECT `fingerprint` FROM `notification_reads` WHERE `user_id` = ? ORDER BY `read_at` DESC LIMIT 500',
        [String(userId)]
      );
      const merged = new Set(memSet);
      for (const row of rows) {
        if (row.fingerprint) merged.add(row.fingerprint);
      }
      memoryNotificationReads.set(userId, merged);
      return merged;
    } catch {}
  }
  return memSet;
}

async function markFingerprintsReadForUser(userId, fingerprints) {
  if (!userId || !Array.isArray(fingerprints) || fingerprints.length === 0) return;
  const clean = fingerprints.filter(fp => typeof fp === 'string' && fp.trim().length > 0).slice(0, 100);
  if (clean.length === 0) return;

  if (!memoryNotificationReads.has(userId)) {
    memoryNotificationReads.set(userId, new Set());
  }
  const memSet = memoryNotificationReads.get(userId);
  for (const fp of clean) memSet.add(fp);

  if (isDbConnected && pool) {
    for (const fp of clean) {
      const rowId = crypto.createHash('sha256').update(`${userId}::${fp}`).digest('hex').slice(0, 48);
      try {
        await pool.query(
          'INSERT IGNORE INTO `notification_reads` (`id`, `user_id`, `fingerprint`) VALUES (?, ?, ?)',
          [rowId, String(userId), fp]
        );
      } catch {}
    }
  }
}

function writeSseEvent(res, eventName, data) {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {}
}

async function shouldReceiveNotification(clientUser, payload) {
  if (!clientUser) return false;
  if (payload.actorId && clientUser.id === payload.actorId) return false;

  const role = clientUser.role;
  const userIds = getUserIdentifiers(clientUser);
  if (payload.type === 'permissions_updated') return true;

  if (payload.collection === 'chats') {
    if (payload.senderId && userIds.has(payload.senderId)) return false;
    return userIds.has(payload.receiverId) || payload.receiverId === 'ALL' || String(payload.receiverId || '').startsWith('GROUP_');
  }

  if (ADMIN_ROLES.has(role)) return true;

  if (role === 'Bus Manager') {
    if (payload.staffId && userIds.has(payload.staffId)) return true;
    return ['notices', 'announcements', 'buses'].includes(payload.collection);
  }

  if (role === 'Teacher') {
    if (payload.staffId) {
      return userIds.has(payload.staffId);
    }
    if (clientUser.classAssigned && payload.program && payload.program !== 'All' && payload.program !== clientUser.classAssigned) {
      return false;
    }
    return ['announcements', 'notices', 'homework', 'timetable', 'results', 'leaveRequests', 'attendanceRecords', 'certificates', 'buses'].includes(payload.collection);
  }

  if (role === 'Parent') {
    const childIds = await getParentStudentIds(clientUser);

    if (payload.studentId) {
      return childIds.has(payload.studentId);
    }
    if (payload.parentId && userIds.has(payload.parentId)) {
      return true;
    }
    if (payload.collection === 'buses') {
      return true;
    }
    if (['announcements', 'notices', 'homework', 'timetable', 'results'].includes(payload.collection)) {
      if (!payload.program || payload.program === 'All') return true;
      const children = (await fetchCollectionRaw('students')).filter(s => childIds.has(s.id));
      const programs = new Set(children.map(c => c.program).filter(Boolean));
      if (clientUser.program) programs.add(clientUser.program);
      return programs.has(payload.program);
    }
    return false;
  }

  return false;
}

async function emitRealtimeNotification(payload) {
  const event = {
    id: payload.id || `NTF-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fingerprint: payload.fingerprint || payload.id || `${payload.collection || 'evt'}-${Date.now()}`,
    timestamp: payload.timestamp || new Date().toISOString(),
    ...payload
  };

  if (event.type === 'notification') {
    if (event.entityKey) {
      for (let i = recentNotificationLog.length - 1; i >= 0; i--) {
        if (recentNotificationLog[i].entityKey === event.entityKey) {
          recentNotificationLog.splice(i, 1);
        }
      }
    }
    recentNotificationLog.unshift(event);
    if (recentNotificationLog.length > MAX_RECENT_NOTIFICATIONS) {
      recentNotificationLog.length = MAX_RECENT_NOTIFICATIONS;
    }

    if (isDbConnected && pool) {
      (async () => {
        try {
          await pool.query(
            'INSERT INTO `notification_events` (`id`, `fingerprint`, `payload`) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE `payload` = VALUES(`payload`)',
            [event.id, event.fingerprint, JSON.stringify(event)]
          );
        } catch {}
      })();
    }
  }

  if (sseClients.size > 0) {
    for (const client of Array.from(sseClients)) {
      try {
        if (await shouldReceiveNotification(client.user, event)) {
          writeSseEvent(client.res, event.type || 'notification', event);
        }
      } catch {}
    }
  }

  if (event.type === 'notification') {
    await sendWebPushForEvent(event).catch(() => {});
  }
}

function buildCollectionNotification(collection, method, item, actor, changedKeys = null) {
  const actorId = actor?.id;
  if (!item || typeof item !== 'object') return null;

  switch (collection) {
    case 'announcements': {
      if (method === 'PUT' && Array.isArray(changedKeys)) {
        const meaningful = changedKeys.some(k => !['readBy', 'likes', 'updatedAt'].includes(k));
        if (!meaningful) return null;
      } else if (method !== 'POST') {
        return null;
      }
      return {
        type: 'notification',
        collection,
        category: 'announcement',
        entityKey: `announcements:${item.id}`,
        fingerprint: `anc-${item.id}-${method === 'POST' ? 'new' : (item.updatedAt || Date.now())}`,
        title: method === 'POST' ? (item.title || 'New Announcement') : `Announcement Updated: ${item.title || 'Notice'}`,
        subtitle: item.classId || item.class_id || 'All Classes',
        program: item.classId || item.class_id || 'All',
        view: 'Messages',
        actorId: actorId || item.createdBy
      };
    }
    case 'notices':
      return {
        type: 'notification',
        collection,
        category: 'announcement',
        fingerprint: `ntc-${item.id}-${method}-${item.date || item.title || ''}`,
        title: method === 'POST' ? (item.title || 'New Bulletin') : `Bulletin Updated: ${item.title || 'Notice'}`,
        subtitle: item.targetGroup || 'All',
        program: item.targetGroup || 'All',
        view: 'Messages',
        actorId
      };
    case 'homework':
      return {
        type: 'notification',
        collection,
        category: 'academics',
        entityKey: `homework:${item.id}`,
        fingerprint: `hw-${item.id}-${item.status || ''}-${item.dueDate || ''}-${item.title || ''}`,
        title: method === 'POST' ? `New Homework: ${item.title || item.subject || 'Assignment'}` : `Homework Updated: ${item.title || 'Assignment'}`,
        subtitle: `${item.subject || 'Subject'} • ${item.program || 'All'}`,
        program: item.program || 'All',
        studentId: item.studentId || undefined,
        view: 'Academics',
        actorId: actorId || item.assignedBy
      };
    case 'timetable':
      return {
        type: 'notification',
        collection,
        category: 'academics',
        entityKey: `timetable:${item.id}`,
        fingerprint: `tt-${item.id}-${item.dayOfWeek || ''}-${item.time || ''}-${item.subject || ''}-${item.status || ''}`,
        title: method === 'POST' ? `Schedule Added: ${item.subject || 'Class'}` : `Schedule Updated: ${item.subject || 'Class'}`,
        subtitle: `${item.dayOfWeek || 'Weekly'} • ${item.time || ''} (${item.program || 'All'})`.trim(),
        program: item.program || 'All',
        view: 'Academics',
        actorId
      };
    case 'results':
      return {
        type: 'notification',
        collection,
        category: 'academics',
        entityKey: `results:${item.id}`,
        fingerprint: `res-${item.id}-${item.score ?? ''}-${item.grade || ''}-${item.term || ''}`,
        title: method === 'POST' ? `Assessment Published: ${item.subject || 'Score'}` : `Assessment Updated: ${item.subject || 'Score'}`,
        subtitle: `${item.studentName || 'Student'} • ${item.term || ''} (${item.grade || ''})`.trim(),
        program: item.program,
        studentId: item.studentId,
        view: 'Academics',
        actorId
      };
    case 'leaveRequests':
      return {
        type: 'notification',
        collection,
        category: 'leave',
        entityKey: `leaveRequests:${item.id}`,
        fingerprint: `lv-${item.id}-${item.status || 'Pending'}`,
        title: method === 'POST'
          ? `Leave Request: ${item.studentName || item.staffName || 'Member'}`
          : `Leave ${item.status || 'Updated'}: ${item.studentName || item.staffName || 'Member'}`,
        subtitle: `${item.startDate || ''} to ${item.endDate || ''}`.trim(),
        studentId: item.studentId,
        staffId: item.staffId,
        parentId: item.parentId,
        view: 'Leave Requests',
        actorId: actorId || (item.status === 'Pending' ? (item.staffId || item.parentId) : undefined)
      };
    case 'attendanceRecords':
      return {
        type: 'notification',
        collection,
        category: 'attendance',
        fingerprint: `attrec-${item.id}-${item.status || ''}-${item.present ?? 0}-${item.absent ?? 0}-${item.late ?? 0}`,
        title: `Attendance Saved (${item.date || 'Today'})`,
        subtitle: `${item.present ?? 0} Present • ${item.absent ?? 0} Absent`,
        view: 'Attendance',
        actorId
      };
    case 'attendanceLogs':
      if (!item.studentId) return null;
      return {
        type: 'notification',
        collection,
        category: 'attendance',
        fingerprint: `attlog-${item.id}-${item.status || ''}-${item.date || ''}`,
        title: `Attendance Marked: ${item.status || 'Updated'}`,
        subtitle: `Date: ${item.date || 'Today'}`,
        studentId: item.studentId,
        view: 'Attendance',
        actorId
      };
    case 'certificates':
      return {
        type: 'notification',
        collection,
        category: 'document',
        entityKey: `certificates:${item.id}`,
        fingerprint: `cert-${item.id}-${item.status || 'Pending'}`,
        title: method === 'POST' ? `Document Request: ${item.type || 'Certificate'}` : `Document ${item.status || 'Updated'}`,
        subtitle: item.studentName || 'Student',
        studentId: item.studentId,
        view: 'Documents',
        actorId
      };
    case 'chats': {
      if (method !== 'POST') return null;
      const atts = Array.isArray(item.attachments) ? item.attachments : [];
      const hasPdf = atts.some(a => a?.type === 'document');
      const hasAtt = atts.length > 0;
      return {
        type: 'notification',
        collection,
        category: 'chat',
        fingerprint: `chat-${item.id}`,
        title: `${item.senderName || 'JOIS User'}`,
        subtitle: hasPdf ? 'Sent an encrypted PDF document' : hasAtt ? 'Sent an encrypted attachment' : (item.type === 'Broadcast' ? 'Broadcast Message' : 'New encrypted message'),
        senderId: item.senderId,
        senderName: item.senderName,
        senderRole: item.senderRole,
        receiverId: item.receiverId,
        timestamp: item.timestamp || item.createdAt || new Date().toISOString(),
        view: 'Messages',
        actorId
      };
    }
    case 'invoices':
      return {
        type: 'notification',
        collection,
        category: 'finance',
        entityKey: `invoices:${item.id}`,
        fingerprint: `inv-${item.id}-${item.status || 'Pending'}`,
        title: method === 'POST'
          ? `New Fee Invoice: ${item.type || 'Fee'}`
          : (item.status === 'Paid' ? 'Fee Payment Received' : `Fee Invoice Updated`),
        subtitle: `${item.studentName || 'Student'} • ₹${Number(item.amount || 0).toLocaleString('en-IN')}`,
        studentId: item.studentId,
        view: 'Finance',
        actorId
      };
    case 'buses':
      return {
        type: 'notification',
        collection,
        category: 'transport',
        entityKey: `buses:${item.id}`,
        fingerprint: `bus-${item.id}-${item.status || ''}-${item.nextStop || ''}`,
        title: method === 'POST' ? `Bus Route Added: ${item.route || item.id}` : `Bus Update: ${item.route || item.id}`,
        subtitle: `${item.status || 'Updated'}${item.nextStop ? ` • Next: ${item.nextStop}` : ''}`,
        view: 'Bus Tracking',
        actorId
      };
    case 'students': {
      if (method === 'PUT' && Array.isArray(changedKeys)) {
        const meaningful = changedKeys.some(k => ['program', 'feesStatus', 'busRoute', 'attendance'].includes(k));
        if (!meaningful) return null;
      } else if (method !== 'POST') {
        return null;
      }
      return {
        type: 'notification',
        collection,
        category: 'academics',
        fingerprint: `stu-${item.id}-${method}-${item.program || ''}-${item.feesStatus || ''}-${item.busRoute || ''}`,
        title: method === 'POST' ? `New Student Enrolled: ${item.name || 'Student'}` : `Student Record Updated: ${item.name || 'Student'}`,
        subtitle: `${item.program || 'Class'} • Fees: ${item.feesStatus || 'Pending'}`,
        program: item.program,
        studentId: item.id,
        view: 'Students',
        actorId
      };
    }
    default:
      return null;
  }
}

app.get('/api/notifications/feed', requireAuth, async (req, res) => {
  await ensureDb();
  const limit = Math.min(50, Math.max(5, parseInt(String(req.query.limit || '30'), 10) || 30));
  const candidates = [];
  const seenFingerprints = new Set();

  const pushIfAllowed = async (evt) => {
    if (!evt || !evt.fingerprint || seenFingerprints.has(evt.fingerprint)) return;
    if (await shouldReceiveNotification(req.user, evt)) {
      seenFingerprints.add(evt.fingerprint);
      candidates.push(evt);
    }
  };

  if (isDbConnected && pool) {
    try {
      const [eventRows] = await pool.query(
        'SELECT `payload`, `created_at` FROM `notification_events` ORDER BY `created_at` DESC LIMIT 60'
      );
      for (const row of eventRows) {
        let evt = row.payload;
        if (typeof evt === 'string') {
          try { evt = JSON.parse(evt); } catch { evt = null; }
        }
        if (evt) {
          if (!evt.timestamp && row.created_at) {
            evt.timestamp = new Date(row.created_at).toISOString();
          }
          await pushIfAllowed(evt);
        }
        if (candidates.length >= limit) break;
      }
    } catch {}
  }

  for (const evt of recentNotificationLog) {
    await pushIfAllowed(evt);
    if (candidates.length >= limit) break;
  }

  const readSet = await getReadFingerprintsForUser(req.user.id);
  candidates.sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
  const enriched = candidates.slice(0, limit).map(evt => ({
    ...evt,
    read: readSet.has(evt.fingerprint || evt.id)
  }));
  res.json({
    items: enriched,
    mode: process.env.VERCEL ? 'serverless' : 'realtime',
    serverTime: new Date().toISOString()
  });
});

app.post('/api/notifications/read', requireAuth, async (req, res) => {
  await ensureDb();
  const { fingerprints } = req.body || {};
  if (!Array.isArray(fingerprints)) {
    return res.status(400).json({ error: 'fingerprints array is required' });
  }
  await markFingerprintsReadForUser(req.user.id, fingerprints);
  res.json({ success: true });
});

app.get('/api/push/vapid-public-key', requireAuth, async (req, res) => {
  try {
    const cfg = await ensureVapidConfig();
    res.json({ publicKey: cfg.publicKey, enabled: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to initialize Web Push keys' });
  }
});

app.post('/api/push/subscribe', requireAuth, async (req, res) => {
  await ensureDb();
  const { subscription, userAgent } = req.body || {};
  const endpoint = subscription?.endpoint;
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;

  if (
    typeof endpoint !== 'string' ||
    !endpoint.startsWith('https://') ||
    typeof p256dh !== 'string' ||
    !p256dh ||
    typeof auth !== 'string' ||
    !auth
  ) {
    return res.status(400).json({ error: 'Invalid push subscription payload' });
  }

  const endpointHash = hashPushEndpoint(endpoint);
  const subId = endpointHash.slice(0, 48);
  const record = {
    id: subId,
    endpoint,
    endpointHash,
    userId: String(req.user.id),
    parentId: req.user.parentId ? String(req.user.parentId) : null,
    role: String(req.user.role || ''),
    phone: req.user.phone ? String(req.user.phone) : null,
    classAssigned: req.user.classAssigned ? String(req.user.classAssigned) : null,
    program: req.user.program ? String(req.user.program) : null,
    keys: { p256dh, auth },
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 240) : null
  };

  memoryPushSubscriptions.set(endpointHash, record);

  if (isDbConnected && pool) {
    try {
      await pool.query(
        'INSERT INTO `push_subscriptions` (`id`, `endpoint`, `endpoint_hash`, `user_id`, `parent_id`, `role`, `phone`, `class_assigned`, `program`, `p256dh`, `auth`, `user_agent`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE `user_id` = VALUES(`user_id`), `parent_id` = VALUES(`parent_id`), `role` = VALUES(`role`), `phone` = VALUES(`phone`), `class_assigned` = VALUES(`class_assigned`), `program` = VALUES(`program`), `p256dh` = VALUES(`p256dh`), `auth` = VALUES(`auth`), `user_agent` = VALUES(`user_agent`)',
        [
          record.id,
          record.endpoint,
          record.endpointHash,
          record.userId,
          record.parentId,
          record.role,
          record.phone,
          record.classAssigned,
          record.program,
          p256dh,
          auth,
          record.userAgent
        ]
      );
    } catch (err) {
      console.warn('Error saving push subscription to DB:', err.message);
    }
  }

  res.json({ success: true, id: subId });
});

app.post('/api/push/unsubscribe', requireAuth, async (req, res) => {
  await ensureDb();
  const { endpoint } = req.body || {};
  if (typeof endpoint !== 'string' || !endpoint) {
    return res.status(400).json({ error: 'Missing subscription endpoint' });
  }
  const endpointHash = hashPushEndpoint(endpoint);
  const existing = memoryPushSubscriptions.get(endpointHash);
  if (existing && existing.userId !== String(req.user.id)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (isDbConnected && pool) {
    try {
      await pool.query(
        'DELETE FROM `push_subscriptions` WHERE `endpoint_hash` = ? AND `user_id` = ?',
        [endpointHash, String(req.user.id)]
      );
      memoryPushSubscriptions.delete(endpointHash);
    } catch {}
  } else {
    memoryPushSubscriptions.delete(endpointHash);
  }
  res.json({ success: true });
});

app.post('/api/push/test', requireAuth, async (req, res) => {
  await ensureDb();
  const vapid = await ensureVapidConfig().catch(() => null);
  if (!vapid) {
    return res.status(500).json({ error: 'Web Push VAPID configuration unavailable' });
  }
  const allSubs = await listPushSubscriptions();
  const userSubs = allSubs.filter(s => s.userId === String(req.user.id));
  if (userSubs.length === 0) {
    return res.json({ sent: 0, failed: 0, total: 0 });
  }

  const payloadStr = JSON.stringify({
    title: 'JOIS Push Notifications Active',
    body: 'You will receive real-time push alerts even when the app is closed.',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: `jois-test-${Date.now()}`,
    url: '/?view=Home',
    category: 'announcement',
    view: 'Home'
  });

  let sent = 0;
  let failed = 0;
  await Promise.allSettled(
    userSubs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payloadStr,
          { TTL: 300, timeout: 5000 }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          await deletePushSubscriptionByHash(sub.endpointHash);
        }
      }
    })
  );

  res.json({ sent, failed, total: userSubs.length });
});

app.get('/api/notifications/stream', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  const client = { res, user: req.user };
  sseClients.add(client);
  const mode = process.env.VERCEL ? 'serverless' : 'realtime';
  writeSseEvent(res, 'connected', { ok: true, userId: req.user.id, role: req.user.role, mode });

  let lastDbPollIso = new Date().toISOString();
  const sentStreamFingerprints = new Set();

  const dbStreamPoll = (process.env.VERCEL && isDbConnected && pool)
    ? setInterval(async () => {
        try {
          const [rows] = await pool.query(
            'SELECT `payload`, `created_at` FROM `notification_events` WHERE `created_at` >= ? ORDER BY `created_at` ASC LIMIT 25',
            [lastDbPollIso.slice(0, 19).replace('T', ' ')]
          );
          for (const row of rows) {
            let evt = row.payload;
            if (typeof evt === 'string') {
              try { evt = JSON.parse(evt); } catch { evt = null; }
            }
            if (!evt || !evt.fingerprint || sentStreamFingerprints.has(evt.fingerprint)) continue;
            sentStreamFingerprints.add(evt.fingerprint);
            if (await shouldReceiveNotification(req.user, evt)) {
              writeSseEvent(res, evt.type || 'notification', evt);
            }
            if (row.created_at) {
              lastDbPollIso = new Date(row.created_at).toISOString();
            }
          }
        } catch {}
      }, 2500)
    : null;

  const heartbeat = setInterval(() => {
    try {
      res.write(':heartbeat\n\n');
    } catch {}
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    if (dbStreamPoll) clearInterval(dbStreamPoll);
    sseClients.delete(client);
  });
});

// ---------------------------------------------------------------------------
// Role Feature Permissions (Admin-Allocated, Persisted in MySQL / Memory)
// ---------------------------------------------------------------------------
const VALID_ROLES = ['Admin', 'Founder', 'Teacher', 'Parent', 'Bus Manager'];
const VALID_VIEWS = new Set([
  'Home', 'Students', 'Academics', 'Attendance', 'Bus Tracking',
  'Security', 'Finance', 'Documents', 'Messages', 'Staff', 'Settings', 'Leave Requests'
]);

const DEFAULT_ROLE_PERMISSIONS = {
  Admin: ['Home', 'Students', 'Staff', 'Academics', 'Attendance', 'Leave Requests', 'Finance', 'Documents', 'Bus Tracking', 'Security', 'Messages', 'Settings'],
  Founder: ['Home', 'Students', 'Staff', 'Academics', 'Attendance', 'Leave Requests', 'Finance', 'Documents', 'Bus Tracking', 'Security', 'Messages', 'Settings'],
  Teacher: ['Home', 'Students', 'Academics', 'Attendance', 'Leave Requests', 'Documents', 'Messages', 'Settings'],
  Parent: ['Home', 'Academics', 'Attendance', 'Leave Requests', 'Finance', 'Documents', 'Messages', 'Settings'],
  'Bus Manager': ['Home', 'Bus Tracking', 'Security', 'Settings']
};

function sanitizeRolePermissionsMap(input) {
  const result = {};
  for (const r of VALID_ROLES) {
    const rawList = Array.isArray(input?.[r]) ? input[r] : DEFAULT_ROLE_PERMISSIONS[r];
    const deduped = Array.from(new Set(rawList.filter(v => typeof v === 'string' && VALID_VIEWS.has(v))));
    if ((r === 'Admin' || r === 'Founder') && !deduped.includes('Settings')) {
      deduped.push('Settings');
    }
    result[r] = deduped;
  }
  return result;
}

async function getSavedRolePermissions() {
  const memStore = getMemoryStore('rolePermissions');
  const merged = {};
  for (const r of VALID_ROLES) {
    merged[r] = [...DEFAULT_ROLE_PERMISSIONS[r]];
  }

  for (const item of memStore) {
    if (item && VALID_ROLES.includes(item.role) && Array.isArray(item.views)) {
      merged[item.role] = item.views;
    }
  }

  if (isDbConnected && pool) {
    try {
      const [rows] = await pool.query('SELECT role, views FROM `role_permissions`');
      for (const row of rows) {
        let parsedViews = row.views;
        if (typeof parsedViews === 'string') {
          try { parsedViews = JSON.parse(parsedViews); } catch { parsedViews = null; }
        }
        if (VALID_ROLES.includes(row.role) && Array.isArray(parsedViews)) {
          merged[row.role] = parsedViews;
        }
      }
    } catch (error) {
      console.error('Error fetching role permissions:', error.message);
    }
  }

  return sanitizeRolePermissionsMap(merged);
}

app.get('/api/permissions', requireAuth, async (req, res) => {
  await ensureDb();
  const permissions = await getSavedRolePermissions();
  res.json({ permissions });
});

async function saveRolePermissionsHandler(req, res) {
  await ensureDb();
  if (!ADMIN_ROLES.has(req.user.role)) {
    return res.status(403).json({ error: 'Only Administrators or Founders can allocate role permissions' });
  }

  const { permissions } = req.body || {};
  if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
    return res.status(400).json({ error: 'Invalid permissions payload' });
  }

  const sanitized = sanitizeRolePermissionsMap(permissions);
  const memStore = getMemoryStore('rolePermissions');
  memStore.length = 0;
  for (const r of VALID_ROLES) {
    memStore.push({ role: r, views: sanitized[r], updatedBy: req.user.id });
  }

  if (!isDbConnected || !pool) {
    emitRealtimeNotification({ type: 'permissions_updated', permissions: sanitized, actorId: req.user.id });
    return res.json({ success: true, permissions: sanitized, fallbackMode: true });
  }

  try {
    for (const r of VALID_ROLES) {
      await pool.query(
        'INSERT INTO `role_permissions` (`role`, `views`, `updated_by`) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE `views` = VALUES(`views`), `updated_by` = VALUES(`updated_by`)',
        [r, JSON.stringify(sanitized[r]), req.user.id]
      );
    }
    emitRealtimeNotification({ type: 'permissions_updated', permissions: sanitized, actorId: req.user.id });
    res.json({ success: true, permissions: sanitized });
  } catch (error) {
    console.error('Error saving role permissions:', error.message);
    res.status(500).json({ error: 'Failed to save role permissions' });
  }
}

app.put('/api/permissions', requireAuth, saveRolePermissionsHandler);
app.post('/api/permissions', requireAuth, saveRolePermissionsHandler);

// ---------------------------------------------------------------------------
// Authenticated Camera Stream Diagnostic Endpoint (SSRF-Protected)
// ---------------------------------------------------------------------------
function parseRtspUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.startsWith('rtsp://')) return null;
  const noProto = rawUrl.slice(7);
  const lastAt = noProto.lastIndexOf('@');
  let auth = '', rest = noProto;
  if (lastAt !== -1) {
    auth = noProto.slice(0, lastAt);
    rest = noProto.slice(lastAt + 1);
  }
  const firstSlash = rest.indexOf('/');
  const hostPort = firstSlash === -1 ? rest : rest.slice(0, firstSlash);
  const reqPath = firstSlash === -1 ? '/' : rest.slice(firstSlash);
  const [host, port] = hostPort.split(':');
  const [user, ...passParts] = auth.split(':');
  return {
    user: user || null,
    pass: passParts.join(':') || null,
    host,
    port: parseInt(port || '554', 10),
    path: reqPath
  };
}

app.get('/api/camera/test', requireAuth, async (req, res) => {
  if (!ADMIN_ROLES.has(req.user.role) && req.user.role !== 'Bus Manager') {
    return res.status(403).json({ error: 'Insufficient permissions to probe camera streams' });
  }

  const { url } = req.query;
  const validation = validateCameraUrl(url);
  if (!validation.valid) {
    return res.status(400).json({ error: validation.reason });
  }

  const isRtsp = String(url).startsWith('rtsp://');
  if (isRtsp) {
    const parsed = parseRtspUrl(String(url));
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid RTSP URL format' });
    }

    const isPrivate = /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(parsed.host);
    const socket = new net.Socket();
    let responded = false;
    const timeoutMs = 2500;

    const timer = setTimeout(() => {
      if (!responded) {
        responded = true;
        socket.destroy();
        return res.json({
          available: false,
          protocol: 'rtsp',
          host: parsed.host,
          port: parsed.port,
          channel: String(url).match(/channel=(\d+)/)?.[1] || '1',
          isPrivateIp: isPrivate,
          error: `Connection timed out after ${timeoutMs}ms`,
          diagnostic: isPrivate
            ? `Camera IP (${parsed.host}) is on a private local area network (LAN). It cannot be reached directly from this cloud server environment without a local bridge or VPN.`
            : `Camera host ${parsed.host}:${parsed.port} did not respond within ${timeoutMs}ms.`
        });
      }
    }, timeoutMs);

    socket.connect(parsed.port, parsed.host, () => {
      socket.write(`OPTIONS rtsp://${parsed.host}:${parsed.port}${parsed.path} RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: JoisApp/1.0\r\n\r\n`);
    });

    socket.on('data', (data) => {
      if (responded) return;
      responded = true;
      clearTimeout(timer);
      socket.destroy();
      const statusLine = data.toString().split('\r\n')[0];
      return res.json({
        available: true,
        protocol: 'rtsp',
        host: parsed.host,
        port: parsed.port,
        channel: String(url).match(/channel=(\d+)/)?.[1] || '1',
        statusLine,
        diagnostic: `RTSP service active and responded: ${statusLine}`
      });
    });

    socket.on('error', (err) => {
      if (responded) return;
      responded = true;
      clearTimeout(timer);
      socket.destroy();
      return res.json({
        available: false,
        protocol: 'rtsp',
        host: parsed.host,
        port: parsed.port,
        channel: String(url).match(/channel=(\d+)/)?.[1] || '1',
        isPrivateIp: isPrivate,
        error: err.message,
        diagnostic: isPrivate
          ? `Host ${parsed.host} is on a private local network (LAN) and unreachable from this cloud environment.`
          : `Connection error to ${parsed.host}:${parsed.port}: ${err.message}`
      });
    });
  } else {
    try {
      const response = await fetch(String(url), { method: 'HEAD', signal: AbortSignal.timeout(3000) });
      return res.json({
        available: response.ok,
        protocol: 'http',
        status: response.status,
        diagnostic: response.ok ? 'Stream URL reachable' : `HTTP status ${response.status}`
      });
    } catch (e) {
      return res.json({
        available: false,
        protocol: 'http',
        error: e.message,
        diagnostic: `Could not reach stream URL: ${e.message}`
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Authenticated & Scoped Chat Endpoints
// ---------------------------------------------------------------------------
app.get('/api/chats/thread', requireAuth, async (req, res) => {
  await ensureDb();
  const { participantA, participantB } = req.query;
  if (!participantA || !participantB) {
    return res.status(400).json({ error: 'Missing participantA or participantB' });
  }
  const userIds = getUserIdentifiers(req.user);
  if (!userIds.has(String(participantA)) && !userIds.has(String(participantB))) {
    return res.status(403).json({ error: 'Forbidden: you can only view your own chat conversations' });
  }

  if (!isDbConnected || !pool) {
    const memoryChats = getMemoryStore('chats');
    const filtered = memoryChats.filter(c =>
      (c.senderId === participantA && c.receiverId === participantB) ||
      (c.senderId === participantB && c.receiverId === participantA)
    );
    return res.json(filtered);
  }
  try {
    const [rows] = await pool.query(
      `SELECT * FROM \`chats\` 
       WHERE (sender_id = ? AND receiver_id = ?) 
          OR (sender_id = ? AND receiver_id = ?) 
       ORDER BY created_at ASC`,
      [participantA, participantB, participantB, participantA]
    );
    res.json(rows.map(processRowForClient));
  } catch (error) {
    console.error('Error fetching chat messages from MySQL:', error.message);
    const memoryChats = getMemoryStore('chats');
    const filtered = memoryChats.filter(c =>
      (c.senderId === participantA && c.receiverId === participantB) ||
      (c.senderId === participantB && c.receiverId === participantA)
    );
    res.json(filtered);
  }
});

app.get('/api/chats/threads/:userId', requireAuth, async (req, res) => {
  await ensureDb();
  const { userId } = req.params;
  const userIds = getUserIdentifiers(req.user);
  if (!userIds.has(userId)) {
    return res.status(403).json({ error: 'Forbidden: you can only view your own chat threads' });
  }

  if (!isDbConnected || !pool) {
    const memoryChats = getMemoryStore('chats');
    return res.json(buildThreadSummaries(memoryChats, userId, false));
  }
  try {
    const [rows] = await pool.query(
      `SELECT * FROM \`chats\` 
       WHERE sender_id = ? OR receiver_id = ? 
       ORDER BY created_at ASC`,
      [userId, userId]
    );
    res.json(buildThreadSummaries(rows, userId, true));
  } catch (error) {
    console.error('Error fetching chat threads:', error.message);
    const memoryChats = getMemoryStore('chats');
    res.json(buildThreadSummaries(memoryChats, userId, false));
  }
});

async function markChatReadHandler(req, res) {
  await ensureDb();
  const { userId, partnerId } = req.body || {};
  if (!userId || !partnerId) {
    return res.status(400).json({ error: 'Missing userId or partnerId' });
  }
  const userIds = getUserIdentifiers(req.user);
  if (!userIds.has(String(userId))) {
    return res.status(403).json({ error: 'Forbidden: cannot mark another user messages as read' });
  }

  const memoryChats = getMemoryStore('chats');
  for (const msg of memoryChats) {
    if (msg.senderId === partnerId && msg.receiverId === userId && !msg.isRead) {
      msg.isRead = true;
    }
  }

  if (isDbConnected && pool) {
    try {
      await pool.query(
        'UPDATE `chats` SET `is_read` = 1 WHERE `sender_id` = ? AND `receiver_id` = ? AND (`is_read` = 0 OR `is_read` IS NULL)',
        [partnerId, userId]
      );
    } catch (error) {
      console.error('Error marking chat thread read:', error.message);
    }
  }

  emitRealtimeNotification({
    type: 'chat_read',
    collection: 'chats',
    readerId: userId,
    receiverId: partnerId,
    actorId: req.user.id
  });

  res.json({ success: true });
}

app.put('/api/chats/read', requireAuth, markChatReadHandler);
app.post('/api/chats/read', requireAuth, markChatReadHandler);

// ---------------------------------------------------------------------------
// Authenticated & Validated Upload Endpoint
// ---------------------------------------------------------------------------
app.post('/api/upload', requireAuth, async (req, res) => {
  try {
    const { fileDataUrl } = req.body || {};
    const check = validateUploadDataUrl(fileDataUrl);
    if (!check.valid) {
      return res.status(400).json({ error: check.error });
    }
    res.json({ url: fileDataUrl, mime: check.mime });
  } catch (error) {
    res.status(500).json({ error: 'Upload processing error' });
  }
});

// ---------------------------------------------------------------------------
// Authenticated, RBAC-Protected, Privacy-Scoped Collection CRUD Endpoints
// ---------------------------------------------------------------------------
app.get('/api/:collection', requireAuth, async (req, res) => {
  await ensureDb();
  const collection = req.params.collection;
  const table = resolveSafeTable(collection);
  if (!table) {
    return res.status(400).json({ error: 'Unknown collection' });
  }

  const rawRows = await fetchCollectionRaw(collection);

  if (isDbConnected && pool) {
    const memStore = getMemoryStore(collection);
    const dbIds = new Set(rawRows.map(i => i.id));
    const pendingMem = memStore.filter(i => i && i.id && i._pendingSync && !dbIds.has(i.id));
    for (const pItem of pendingMem) {
      const { _pendingSync, ...clean } = pItem;
      insertOrUpdateItem(table, clean).catch(e => console.warn(`Async sync to ${table} failed:`, e.message));
    }
  }

  const scoped = await filterCollectionForUser(collection, rawRows, req.user);
  res.json(scoped);
});

app.post('/api/:collection', requireAuth, async (req, res) => {
  await ensureDb();
  const collection = req.params.collection;
  const table = resolveSafeTable(collection);
  if (!table) {
    return res.status(400).json({ error: 'Unknown collection' });
  }

  const item = req.body;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return res.status(400).json({ error: 'Invalid payload' });
  }

  const authz = await authorizeWrite(collection, 'POST', item, item.id, req.user);
  if (!authz.allowed) {
    return res.status(403).json({ error: authz.reason || 'Forbidden' });
  }

  // Hash passwords before saving
  const itemToStore = { ...item };
  if ((collection === 'students' || collection === 'staff') && itemToStore.password) {
    itemToStore.password = hashPassword(itemToStore.password);
  }

  const memStore = getMemoryStore(collection);
  const existingIdx = memStore.findIndex(i => i.id === itemToStore.id);
  if (existingIdx !== -1) {
    memStore[existingIdx] = { ...memStore[existingIdx], ...itemToStore };
  } else {
    memStore.push(itemToStore);
  }

  const safeResponseItem = (collection === 'students' || collection === 'staff')
    ? sanitizeUserRecord(itemToStore, collection, req.user.role, req.user)
    : itemToStore;

  if (!isDbConnected || !pool) {
    const note = buildCollectionNotification(collection, 'POST', itemToStore, req.user);
    if (note) await emitRealtimeNotification(note);
    return res.json({ success: true, item: safeResponseItem, fallbackMode: true });
  }

  try {
    await insertOrUpdateItem(table, itemToStore);
    const note = buildCollectionNotification(collection, 'POST', itemToStore, req.user);
    if (note) await emitRealtimeNotification(note);
    res.json({ success: true, item: safeResponseItem });
  } catch (error) {
    console.error(`Error inserting into ${table}:`, error.message);
    res.status(500).json({ error: 'Failed to save record' });
  }
});

app.put('/api/:collection/:id', requireAuth, async (req, res) => {
  await ensureDb();
  const { collection, id } = req.params;
  const table = resolveSafeTable(collection);
  if (!table) {
    return res.status(400).json({ error: 'Unknown collection' });
  }

  const updates = req.body;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    return res.status(400).json({ error: 'Invalid payload' });
  }

  const authz = await authorizeWrite(collection, 'PUT', updates, id, req.user);
  if (!authz.allowed) {
    return res.status(403).json({ error: authz.reason || 'Forbidden' });
  }

  const cleanUpdates = { ...updates };
  if ((collection === 'students' || collection === 'staff')) {
    if (cleanUpdates.password && typeof cleanUpdates.password === 'string') {
      cleanUpdates.password = hashPassword(cleanUpdates.password);
    } else {
      delete cleanUpdates.password;
    }
    delete cleanUpdates.hasPassword;
    // Do not overwrite real Aadhaar with masked placeholder on edit
    if (collection === 'staff' && isMaskedAadhaar(cleanUpdates.aadhaarNumber)) {
      delete cleanUpdates.aadhaarNumber;
    }
  }

  const memStore = getMemoryStore(collection);
  const idx = memStore.findIndex(i => i.id === id);
  let mergedForNote = idx !== -1 ? { ...memStore[idx], ...cleanUpdates } : { id, ...cleanUpdates };
  if (idx === -1 && sseClients.size > 0 && isDbConnected && pool) {
    try {
      const [rows] = await pool.query(`SELECT * FROM \`${table}\` WHERE \`id\` = ? LIMIT 1`, [id]);
      if (rows?.[0]) {
        mergedForNote = { ...processRowForClient(rows[0]), ...cleanUpdates };
      }
    } catch {}
  }
  if (idx !== -1) {
    memStore[idx] = { ...memStore[idx], ...cleanUpdates };
  }

  const changedKeys = Object.keys(cleanUpdates || {});

  if (!isDbConnected || !pool) {
    const note = buildCollectionNotification(collection, 'PUT', mergedForNote, req.user, changedKeys);
    if (note) await emitRealtimeNotification(note);
    return res.json({ success: true, id, fallbackMode: true });
  }

  try {
    await updateItemColumns(table, id, cleanUpdates);
    const note = buildCollectionNotification(collection, 'PUT', mergedForNote, req.user, changedKeys);
    if (note) await emitRealtimeNotification(note);
    res.json({ success: true, id });
  } catch (error) {
    console.error(`Error updating ${table}:`, error.message);
    res.status(500).json({ error: 'Failed to update record' });
  }
});

app.delete('/api/:collection/:id', requireAuth, async (req, res) => {
  await ensureDb();
  const { collection, id } = req.params;
  const table = resolveSafeTable(collection);
  if (!table) {
    return res.status(400).json({ error: 'Unknown collection' });
  }

  const authz = await authorizeWrite(collection, 'DELETE', null, id, req.user);
  if (!authz.allowed) {
    return res.status(403).json({ error: authz.reason || 'Forbidden' });
  }
  if (collection === 'staff' && id === 'ADM-001') {
    return res.status(403).json({ error: 'Primary Admin account cannot be deleted' });
  }

  const memStore = getMemoryStore(collection);
  const newStore = memStore.filter(i => i.id !== id);
  memStore.length = 0;
  memStore.push(...newStore);

  if (!isDbConnected || !pool) {
    return res.json({ success: true, id, fallbackMode: true });
  }

  try {
    await pool.query(`DELETE FROM \`${table}\` WHERE \`id\` = ?`, [id]);
    res.json({ success: true, id });
  } catch (error) {
    console.error(`Error deleting from ${table}:`, error.message);
    res.status(500).json({ error: 'Failed to delete record' });
  }
});

// Serve built frontend in standalone production deployments (non-Vercel)
if (!process.env.VERCEL && fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

if (!process.env.VERCEL) {
  ensureDb()
    .then(() => ensureDefaultAdminInStaff())
    .catch(err => {
      console.error('Failed to initialize MySQL DB:', err.message);
    });

  if (!process.env.NO_LISTEN) {
    app.listen(PORT, () => {
      console.log(`🚀 [Server] JOIS LMS backend API listening on port ${PORT}`);
    });
  }
}

export default app;
