import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import net from 'net';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pool, {
  initDb,
  ensureDb,
  isDbConnected,
  connectionError,
  markDbConnected,
  markDbDisconnected,
  getDbDiagnosticHint,
  getMemoryStore,
  hasTable,
  hasTableColumn
} from './db.js';
import {
  toPaise,
  fromPaise,
  getSchoolDateStr,
  computeInvoiceStateServer
} from './finance.js';
import {
  validateStudentPayload,
  validateStaffPayload
} from './validation.js';
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  extractTokenFromRequest,
  getE2eeSchoolKey,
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
    return getSchoolDateStr(obj);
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

const SQL_TIMESTAMP_COLUMNS = new Set(['created_at', 'updated_at', 'paid_at']);
const SQL_BOOLEAN_COLUMNS = new Set(['is_pinned', 'is_read']);

function formatSqlValue(snakeKey, rawVal) {
  if (rawVal === undefined || rawVal === null) return null;
  if (SQL_BOOLEAN_COLUMNS.has(snakeKey)) {
    return rawVal ? 1 : 0;
  }
  if (SQL_TIMESTAMP_COLUMNS.has(snakeKey) && typeof rawVal === 'string') {
    const trimmed = rawVal.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      const d = new Date(trimmed);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString().slice(0, 19).replace('T', ' ');
      }
    }
    return trimmed;
  }
  if (typeof rawVal === 'object') {
    return JSON.stringify(rawVal);
  }
  return rawVal;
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
    if (hasTable(table) && !hasTableColumn(table, snakeKey)) continue;
    columns.push(`\`${snakeKey}\``);
    values.push(formatSqlValue(snakeKey, item[key]));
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
    if (hasTable(table) && !hasTableColumn(table, snakeKey)) continue;
    setClauses.push(`\`${snakeKey}\` = ?`);
    values.push(formatSqlValue(snakeKey, updates[key]));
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
      if (method === 'PUT') {
        const existing = (await fetchCollectionRaw('leaveRequests')).find(l => l.id === targetId);
        if (!existing) return { allowed: false, reason: 'Leave request not found' };
        if (existing.staffId && existing.staffId === user.id) {
          return { allowed: false, reason: 'Teachers cannot approve or modify their own staff leave request' };
        }
        if (existing.studentId && user.classAssigned) {
          const teacherStudentIds = await getTeacherStudentIds(user);
          if (!teacherStudentIds.has(existing.studentId)) {
            return { allowed: false, reason: `Can only manage leave requests for ${user.classAssigned}` };
          }
        }
        return { allowed: true };
      }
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
// Authentication Endpoints
// ---------------------------------------------------------------------------
app.post('/api/auth/login', loginLimiter, async (req, res) => {
  await ensureDb();
  const { phone, password } = req.body || {};
  if (!phone || !password || typeof phone !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Phone number and password are required' });
  }

  const cleanPhone = phone.replace(/\s+/g, '');

  // 1. Check server-side bootstrap accounts
  const bootstrapMatch = findBootstrapAccount(cleanPhone, password);
  if (bootstrapMatch) {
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

  // 2. Check Staff & Students in DB / memory
  const [staffRows, studentRows] = await Promise.all([
    fetchCollectionRaw('staff'),
    fetchCollectionRaw('students')
  ]);

  const staffMember = staffRows.find(
    s => s && (
      (s.phone && s.phone.replace(/\s+/g, '') === cleanPhone) ||
      (s.username && String(s.username).toLowerCase() === cleanPhone.toLowerCase()) ||
      (s.id && String(s.id).toLowerCase() === cleanPhone.toLowerCase())
    ) && verifyPassword(password, s.password)
  );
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
    } else if (staffMember.role === 'Driver') {
      assignedRole = 'Bus Manager';
    }

    const safeUser = sanitizeUserRecord(staffMember, 'staff', assignedRole, staffMember);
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
    s => s && (
      (s.parentPhone && s.parentPhone.replace(/\s+/g, '') === cleanPhone) ||
      (s.username && String(s.username).toLowerCase() === cleanPhone.toLowerCase()) ||
      (s.parentId && String(s.parentId).toLowerCase() === cleanPhone.toLowerCase()) ||
      (s.id && String(s.id).toLowerCase() === cleanPhone.toLowerCase())
    ) && verifyPassword(password, s.password)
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

  return res.status(401).json({ error: 'Invalid phone number or password. Please try again.' });
});

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res, req);
  res.json({ success: true });
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      parentId: req.user.parentId,
      role: req.user.role,
      phone: req.user.phone,
      classAssigned: req.user.classAssigned,
      program: req.user.program
    },
    role: req.user.role,
    e2eeKey: getE2eeSchoolKey()
  });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  await ensureDb();
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters long' });
  }

  const collection = req.user.role === 'Parent' ? 'students' : 'staff';
  const table = resolveSafeTable(collection);
  const rows = await fetchCollectionRaw(collection);
  const target = rows.find(r => r.id === req.user.id);

  if (!target) {
    return res.status(400).json({ error: 'Demo/bootstrap account passwords must be changed via server environment configuration.' });
  }

  if (target.password && currentPassword) {
    if (!verifyPassword(currentPassword, target.password)) {
      return res.status(403).json({ error: 'Current password is incorrect' });
    }
  } else if (target.password && !currentPassword) {
    return res.status(400).json({ error: 'Current password is required' });
  }

  const hashed = hashPassword(newPassword);
  const memStore = getMemoryStore(collection);
  const idx = memStore.findIndex(i => i.id === req.user.id);
  if (idx !== -1) memStore[idx].password = hashed;

  if (isDbConnected && pool) {
    await updateItemColumns(table, req.user.id, { password: hashed });
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Real-Time Notification SSE Hub & Polling Feed (Scoped per Role & Family/Class)
// ---------------------------------------------------------------------------
const sseClients = new Set();
const recentNotificationLog = [];
const MAX_RECENT_NOTIFICATIONS = 200;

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
  }

  if (sseClients.size === 0) return;
  for (const client of Array.from(sseClients)) {
    try {
      if (await shouldReceiveNotification(client.user, event)) {
        writeSseEvent(client.res, event.type || 'notification', event);
      }
    } catch {}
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

  for (const evt of recentNotificationLog) {
    await pushIfAllowed(evt);
    if (candidates.length >= limit) break;
  }

  const collectionsToScan = [
    { name: 'chats', method: 'POST', tail: 15 },
    { name: 'announcements', method: 'POST', tail: 8 },
    { name: 'notices', method: 'POST', tail: 8 },
    { name: 'leaveRequests', method: 'PUT', tail: 10 },
    { name: 'homework', method: 'POST', tail: 8 },
    { name: 'timetable', method: 'POST', tail: 8 },
    { name: 'results', method: 'POST', tail: 8 },
    { name: 'certificates', method: 'PUT', tail: 8 },
    { name: 'invoices', method: 'PUT', tail: 8 },
    { name: 'attendanceLogs', method: 'POST', tail: 10 },
    { name: 'buses', method: 'PUT', tail: 6 }
  ];

  const userIds = getUserIdentifiers(req.user);

  // Scan sequentially so a single notification poll does not burst-acquire multiple pooled MySQL connections
  for (const { name, method, tail } of collectionsToScan) {
    if (candidates.length >= limit) break;
    try {
      const rows = await fetchCollectionRaw(name);
      const scoped = await filterCollectionForUser(name, rows, req.user);
      const recentRows = scoped.slice(-tail).reverse();
      for (const row of recentRows) {
        if (name === 'chats') {
          if (row.isRead || userIds.has(row.senderId)) continue;
        }
        const effectiveMethod = (name === 'leaveRequests' || name === 'certificates' || name === 'invoices')
          ? (row.status === 'Pending' ? 'POST' : 'PUT')
          : method;
        const note = buildCollectionNotification(name, effectiveMethod, row, null);
        if (note) {
          await pushIfAllowed({
            id: note.fingerprint,
            timestamp: row.timestamp || row.updatedAt || row.createdAt || row.requestDate || row.date || '',
            ...note
          });
        }
      }
    } catch {}
  }

  candidates.sort((a, b) => {
    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
  res.json({
    items: candidates.slice(0, limit),
    mode: process.env.VERCEL ? 'serverless' : 'realtime',
    serverTime: new Date().toISOString()
  });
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
  writeSseEvent(res, 'connected', {
    ok: true,
    userId: req.user.id,
    role: req.user.role,
    mode: process.env.VERCEL ? 'serverless' : 'realtime'
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(':heartbeat\n\n');
    } catch {}
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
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
  Teacher: ['Home', 'Students', 'Academics', 'Attendance', 'Leave Requests', 'Documents', 'Messages'],
  Parent: ['Home', 'Academics', 'Attendance', 'Leave Requests', 'Finance', 'Documents', 'Messages'],
  'Bus Manager': ['Home', 'Bus Tracking', 'Security', 'Settings']
};

function sanitizeRolePermissionsMap(input) {
  const result = {};
  for (const r of VALID_ROLES) {
    const rawList = Array.isArray(input?.[r]) ? input[r] : DEFAULT_ROLE_PERMISSIONS[r];
    const deduped = Array.from(new Set(rawList.filter(v => typeof v === 'string' && VALID_VIEWS.has(v))));
    if (r === 'Parent' || r === 'Teacher') {
      result[r] = deduped.filter(v => v !== 'Settings');
      continue;
    }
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
// Audit Logging Helper (Sanitized - never logs passwords or Aadhaar)
// ---------------------------------------------------------------------------
async function recordAuditLog({ actor, action, entityType, entityId, summary, metadata = null }) {
  const entry = {
    id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actorId: actor?.id || null,
    actorName: actor?.name || actor?.firstName || actor?.role || 'System',
    actorRole: actor?.role || 'System',
    action,
    entityType,
    entityId: entityId || null,
    summary,
    metadata,
    createdAt: new Date().toISOString()
  };
  const mem = getMemoryStore('auditLogs');
  mem.unshift(entry);
  if (mem.length > 500) mem.length = 500;

  if (isDbConnected && pool && hasTable('audit_logs')) {
    try {
      await pool.query(
        'INSERT INTO `audit_logs` (`id`, `actor_id`, `actor_name`, `actor_role`, `action`, `entity_type`, `entity_id`, `summary`, `metadata`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [entry.id, entry.actorId, entry.actorName, entry.actorRole, entry.action, entry.entityType, entry.entityId, entry.summary, metadata ? JSON.stringify(metadata) : null]
      );
    } catch {}
  }
  return entry;
}

async function fetchPaymentsForInvoices(invoiceIds = null) {
  const memPayments = getMemoryStore('payments');
  let dbPayments = [];
  if (isDbConnected && pool && hasTable('payments')) {
    try {
      const [rows] = await pool.query('SELECT * FROM `payments` ORDER BY paid_at ASC');
      dbPayments = rows.map(processRowForClient);
    } catch {}
  }
  const dbIds = new Set(dbPayments.map(p => p.id));
  const combined = [...dbPayments, ...memPayments.filter(p => p && p.id && !dbIds.has(p.id))];
  if (!invoiceIds) return combined;
  return combined.filter(p => invoiceIds.has(p.invoiceId));
}

async function attachPaymentsToInvoices(invoices) {
  if (!Array.isArray(invoices) || invoices.length === 0) return invoices;
  const ids = new Set(invoices.map(i => i.id));
  const payments = await fetchPaymentsForInvoices(ids);
  const byInvoice = new Map();
  for (const p of payments) {
    if (!byInvoice.has(p.invoiceId)) byInvoice.set(p.invoiceId, []);
    byInvoice.get(p.invoiceId).push(p);
  }
  return invoices.map(inv => {
    const txs = byInvoice.get(inv.id) || [];
    const computed = computeInvoiceStateServer(inv, txs);
    return {
      ...inv,
      payments: txs,
      paidAmount: computed.totalPaid,
      refundedAmount: computed.refunded,
      paymentStatus: computed.status
    };
  });
}

// ---------------------------------------------------------------------------
// Idempotent Payments, Refunds, Finance & Attendance Reconciliation Endpoints
// ---------------------------------------------------------------------------
app.post('/api/invoices/:id/payments', requireAuth, async (req, res) => {
  await ensureDb();
  const invoiceId = req.params.id;
  const { amount, method = 'Online', idempotencyKey, transactionRef, notes } = req.body || {};

  const cleanKey = String(idempotencyKey || '').trim();
  if (!cleanKey || cleanKey.length < 8) {
    return res.status(400).json({ error: 'Valid idempotencyKey is required to prevent duplicate payments' });
  }
  const payPaise = toPaise(amount);
  if (payPaise <= 0) {
    return res.status(400).json({ error: 'Payment amount must be greater than ₹0' });
  }

  const allInvoices = await fetchCollectionRaw('invoices');
  const invoice = allInvoices.find(i => i.id === invoiceId);
  if (!invoice) {
    return res.status(404).json({ error: 'Invoice not found' });
  }

  // Authorization: Admin/Founder or linked Parent only
  if (!ADMIN_ROLES.has(req.user.role)) {
    if (req.user.role !== 'Parent') {
      return res.status(403).json({ error: 'Insufficient permissions to record payments' });
    }
    const childIds = await getParentStudentIds(req.user);
    if (!childIds.has(invoice.studentId)) {
      return res.status(403).json({ error: 'Cannot pay another family invoice' });
    }
  }

  // Check idempotency across memory + DB BEFORE modifying anything
  const allPayments = await fetchPaymentsForInvoices(new Set([invoiceId]));
  const existingTx = allPayments.find(p => p.idempotencyKey === cleanKey);
  if (existingTx) {
    const state = computeInvoiceStateServer(invoice, allPayments);
    return res.json({
      success: true,
      idempotentReplay: true,
      payment: existingTx,
      invoice: { ...invoice, payments: allPayments, paidAmount: state.totalPaid, refundedAmount: state.refunded, paymentStatus: state.status },
      remainingBalance: state.outstanding
    });
  }

  const currentState = computeInvoiceStateServer(invoice, allPayments);
  if (currentState.status === 'Cancelled' || currentState.status === 'Refunded') {
    return res.status(409).json({ error: `Cannot collect payment on a ${currentState.status} invoice` });
  }
  if (currentState.outstandingPaise <= 0) {
    return res.status(409).json({ error: 'This invoice is already paid in full' });
  }
  if (payPaise > currentState.outstandingPaise) {
    return res.status(400).json({
      error: `Payment amount (₹${fromPaise(payPaise)}) exceeds remaining balance (₹${currentState.outstanding})`
    });
  }

  const allowedMethods = new Set(['Cash', 'Online', 'Cheque', 'UPI', 'Card', 'NetBanking']);
  const safeMethod = allowedMethods.has(method) ? method : 'Online';
  const nowIso = new Date().toISOString();
  const txId = `PAY-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const txRef = String(transactionRef || `TXN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`).slice(0, 120);

  const paymentRow = {
    id: txId,
    invoiceId,
    studentId: invoice.studentId,
    amount: fromPaise(payPaise),
    method: safeMethod,
    status: 'Succeeded',
    transactionRef: txRef,
    idempotencyKey: cleanKey,
    notes: notes ? String(notes).slice(0, 400) : null,
    recordedBy: req.user.id,
    paidAt: nowIso
  };

  // Store payment in memory store
  const memPayments = getMemoryStore('payments');
  memPayments.push(paymentRow);

  if (isDbConnected && pool && hasTable('payments')) {
    try {
      await pool.query(
        'INSERT INTO `payments` (`id`, `invoice_id`, `student_id`, `amount`, `method`, `status`, `transaction_ref`, `idempotency_key`, `notes`, `recorded_by`, `paid_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [paymentRow.id, paymentRow.invoiceId, paymentRow.studentId, paymentRow.amount, paymentRow.method, paymentRow.status, paymentRow.transactionRef, paymentRow.idempotencyKey, paymentRow.notes, paymentRow.recordedBy, nowIso.slice(0, 19).replace('T', ' ')]
      );
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        const replay = (await fetchPaymentsForInvoices(new Set([invoiceId]))).find(p => p.idempotencyKey === cleanKey);
        return res.json({ success: true, idempotentReplay: true, payment: replay || paymentRow });
      }
      console.error('Error recording payment in DB:', err.message);
      return res.status(500).json({ error: 'Failed to record payment transaction' });
    }
  }

  const updatedPayments = [...allPayments, paymentRow];
  const nextState = computeInvoiceStateServer(invoice, updatedPayments);
  const invUpdates = {
    status: nextState.legacyStatus,
    paymentStatus: nextState.status,
    paidAmount: nextState.totalPaid,
    refundedAmount: nextState.refunded,
    paymentMethod: safeMethod === 'UPI' || safeMethod === 'Card' || safeMethod === 'NetBanking' ? 'Online' : safeMethod,
    transactionRef: txRef,
    paidAt: nowIso
  };

  const memInvoices = getMemoryStore('invoices');
  const invIdx = memInvoices.findIndex(i => i.id === invoiceId);
  if (invIdx !== -1) {
    memInvoices[invIdx] = { ...memInvoices[invIdx], ...invUpdates };
  } else {
    memInvoices.push({ ...invoice, ...invUpdates });
  }

  if (isDbConnected && pool) {
    try {
      await updateItemColumns('invoices', invoiceId, {
        ...invUpdates,
        paidAt: nowIso.slice(0, 19).replace('T', ' ')
      });
    } catch (err) {
      console.error('Error updating invoice after payment:', err.message);
    }
  }

  // Recompute student cached fees_status from ALL of this student's invoices
  const studentInvoices = allInvoices
    .filter(i => i.studentId === invoice.studentId)
    .map(i => (i.id === invoiceId ? { ...i, ...invUpdates } : i));
  const stuPayments = await fetchPaymentsForInvoices(new Set(studentInvoices.map(i => i.id)));
  const hasOverdue = studentInvoices.some(inv => {
    const txs = stuPayments.filter(p => p.invoiceId === inv.id);
    const st = computeInvoiceStateServer(inv, txs);
    return st.status === 'Overdue' && st.outstandingPaise > 0;
  });
  const hasOutstanding = studentInvoices.some(inv => {
    const txs = stuPayments.filter(p => p.invoiceId === inv.id);
    const st = computeInvoiceStateServer(inv, txs);
    return st.outstandingPaise > 0;
  });
  const nextFeesStatus = hasOverdue ? 'Overdue' : hasOutstanding ? 'Pending' : 'Paid';

  const memStudents = getMemoryStore('students');
  const sIdx = memStudents.findIndex(s => s.id === invoice.studentId);
  if (sIdx !== -1) memStudents[sIdx].feesStatus = nextFeesStatus;
  if (isDbConnected && pool && invoice.studentId) {
    updateItemColumns('students', invoice.studentId, { feesStatus: nextFeesStatus }).catch(() => {});
  }

  await recordAuditLog({
    actor: req.user,
    action: 'PAYMENT_RECORDED',
    entityType: 'invoices',
    entityId: invoiceId,
    summary: `Collected ₹${paymentRow.amount} (${safeMethod}) for ${invoice.studentName}. Remaining: ₹${nextState.outstanding}`,
    metadata: { paymentId: txId, transactionRef: txRef, amount: paymentRow.amount, remainingBalance: nextState.outstanding, status: nextState.status }
  });

  emitRealtimeNotification(buildCollectionNotification('invoices', 'PUT', { ...invoice, ...invUpdates }, req.user));

  res.json({
    success: true,
    idempotentReplay: false,
    payment: paymentRow,
    invoice: {
      ...invoice,
      ...invUpdates,
      payments: updatedPayments
    },
    remainingBalance: nextState.outstanding,
    status: nextState.status
  });
});

app.post('/api/invoices/:id/refund', requireAuth, async (req, res) => {
  await ensureDb();
  if (!ADMIN_ROLES.has(req.user.role)) {
    return res.status(403).json({ error: 'Only Administrators or Founders can issue refunds' });
  }
  const invoiceId = req.params.id;
  const { amount, reason = 'Fee refund' } = req.body || {};
  const refundPaise = toPaise(amount);
  if (refundPaise <= 0) {
    return res.status(400).json({ error: 'Refund amount must be greater than ₹0' });
  }

  const allInvoices = await fetchCollectionRaw('invoices');
  const invoice = allInvoices.find(i => i.id === invoiceId);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

  const allPayments = await fetchPaymentsForInvoices(new Set([invoiceId]));
  const currentState = computeInvoiceStateServer(invoice, allPayments);
  if (refundPaise > currentState.netPaidPaise) {
    return res.status(400).json({ error: `Refund amount (₹${fromPaise(refundPaise)}) exceeds net paid amount (₹${currentState.netPaid})` });
  }

  const nowIso = new Date().toISOString();
  const refundRow = {
    id: `RFD-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    invoiceId,
    studentId: invoice.studentId,
    amount: fromPaise(refundPaise),
    method: 'Refund',
    status: 'Refunded',
    transactionRef: `REF-${Date.now().toString(36).toUpperCase()}`,
    idempotencyKey: `RFD-${invoiceId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    notes: String(reason).slice(0, 400),
    recordedBy: req.user.id,
    paidAt: nowIso
  };
  getMemoryStore('payments').push(refundRow);
  if (isDbConnected && pool && hasTable('payments')) {
    await pool.query(
      'INSERT INTO `payments` (`id`, `invoice_id`, `student_id`, `amount`, `method`, `status`, `transaction_ref`, `idempotency_key`, `notes`, `recorded_by`, `paid_at`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [refundRow.id, refundRow.invoiceId, refundRow.studentId, refundRow.amount, refundRow.method, refundRow.status, refundRow.transactionRef, refundRow.idempotencyKey, refundRow.notes, refundRow.recordedBy, nowIso.slice(0, 19).replace('T', ' ')]
    ).catch(() => {});
  }

  const updatedPayments = [...allPayments, refundRow];
  const nextState = computeInvoiceStateServer(invoice, updatedPayments);
  const invUpdates = {
    status: nextState.legacyStatus,
    paymentStatus: nextState.status,
    refundedAmount: nextState.refunded
  };
  if (isDbConnected && pool) {
    await updateItemColumns('invoices', invoiceId, invUpdates).catch(() => {});
  }
  const memInvoices = getMemoryStore('invoices');
  const idx = memInvoices.findIndex(i => i.id === invoiceId);
  if (idx !== -1) memInvoices[idx] = { ...memInvoices[idx], ...invUpdates };

  await recordAuditLog({
    actor: req.user,
    action: 'INVOICE_REFUNDED',
    entityType: 'invoices',
    entityId: invoiceId,
    summary: `Refunded ₹${refundRow.amount} on ${invoiceId} (${invoice.studentName}). Reason: ${refundRow.notes}`,
    metadata: { refundId: refundRow.id, amount: refundRow.amount, reason: refundRow.notes }
  });

  res.json({ success: true, refund: refundRow, status: nextState.status, refunded: nextState.refunded });
});

app.get('/api/finance/reconciliation', requireAuth, async (req, res) => {
  await ensureDb();
  if (!ADMIN_ROLES.has(req.user.role)) {
    return res.status(403).json({ error: 'Only Administrators or Founders can access finance reconciliation' });
  }
  const [students, rawInvoices] = await Promise.all([
    fetchCollectionRaw('students'),
    fetchCollectionRaw('invoices')
  ]);
  const invoices = await attachPaymentsToInvoices(rawInvoices);
  const stuMap = new Map(students.map(s => [s.id, s]));
  const issues = [];

  for (const inv of invoices) {
    const st = computeInvoiceStateServer(inv, inv.payments || []);
    if (!inv.studentId) {
      issues.push({ code: 'NULL_STUDENT_ID', severity: 'critical', invoiceId: inv.id, message: `Invoice ${inv.id} has no student_id` });
    } else if (!stuMap.has(inv.studentId)) {
      issues.push({ code: 'ORPHAN_STUDENT_ID', severity: 'critical', invoiceId: inv.id, studentId: inv.studentId, message: `Invoice ${inv.id} references missing student ${inv.studentId}` });
    } else {
      const stu = stuMap.get(inv.studentId);
      if (stu.name && inv.studentName && stu.name.trim().toLowerCase() !== inv.studentName.trim().toLowerCase()) {
        issues.push({ code: 'STUDENT_NAME_MISMATCH', severity: 'warning', invoiceId: inv.id, studentId: inv.studentId, message: `Name mismatch on ${inv.id}: "${inv.studentName}" vs "${stu.name}"` });
      }
    }
    if (st.netPaidPaise > st.netBilledPaise && st.netBilledPaise > 0) {
      issues.push({ code: 'OVERPAID_INVOICE', severity: 'critical', invoiceId: inv.id, message: `Invoice ${inv.id} net paid exceeds net billed` });
    }
  }

  for (const s of students) {
    const sInvs = invoices.filter(i => i.studentId === s.id);
    if (sInvs.length === 0) continue;
    const states = sInvs.map(i => computeInvoiceStateServer(i, i.payments || []));
    const expected = states.some(st => st.status === 'Overdue' && st.outstandingPaise > 0)
      ? 'Overdue'
      : states.some(st => st.outstandingPaise > 0)
        ? 'Pending'
        : 'Paid';
    if (s.feesStatus !== expected) {
      issues.push({ code: 'FEES_STATUS_MISMATCH', severity: 'warning', studentId: s.id, message: `${s.name} (${s.id}) cached="${s.feesStatus}" vs computed="${expected}"` });
    }
  }

  const phoneGroups = new Map();
  for (const s of students) {
    const digits = String(s.parentPhone || '').replace(/\D/g, '');
    if (digits.length < 7) continue;
    if (!phoneGroups.has(digits)) phoneGroups.set(digits, []);
    phoneGroups.get(digits).push({ id: s.id, name: s.name, parentId: s.parentId });
  }
  for (const [phone, group] of phoneGroups.entries()) {
    if (group.length > 1 && new Set(group.map(x => x.parentId)).size > 1) {
      issues.push({
        code: 'SHARED_PHONE_DIFFERENT_PARENT_ID',
        severity: 'info',
        message: `${group.length} students share parent phone ending in ${phone.slice(-4)} with different parent_id values`,
        students: group
      });
    }
  }

  res.json({
    generatedAt: new Date().toISOString(),
    totalStudents: students.length,
    totalInvoices: invoices.length,
    issueCount: issues.length,
    issues
  });
});

app.get('/api/attendance/reconciliation', requireAuth, async (req, res) => {
  await ensureDb();
  if (!ADMIN_ROLES.has(req.user.role)) {
    return res.status(403).json({ error: 'Only Administrators or Founders can access attendance reconciliation' });
  }
  const [students, logs] = await Promise.all([
    fetchCollectionRaw('students'),
    fetchCollectionRaw('attendanceLogs')
  ]);
  const stuIds = new Set(students.map(s => s.id));
  const groups = new Map();
  const orphanLogs = [];

  for (const l of logs) {
    const d = getSchoolDateStr(l.date);
    const session = String(l.session || 'Full Day').trim();
    const key = `${l.studentId}|${d}|${session}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id: l.id, status: l.status, date: d, session });
    if (!stuIds.has(l.studentId)) {
      orphanLogs.push({ id: l.id, studentId: l.studentId, date: d, status: l.status });
    }
  }

  const duplicates = [];
  for (const [key, entries] of groups.entries()) {
    if (entries.length > 1) {
      const [studentId, date, session] = key.split('|');
      duplicates.push({ key, studentId, date, session, count: entries.length, entries });
    }
  }

  res.json({
    generatedAt: new Date().toISOString(),
    totalLogs: logs.length,
    duplicateGroupCount: duplicates.length,
    orphanLogCount: orphanLogs.length,
    duplicates,
    orphanLogs
  });
});

app.get('/api/audit-logs', requireAuth, async (req, res) => {
  await ensureDb();
  if (!ADMIN_ROLES.has(req.user.role)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  const limit = Math.min(100, Math.max(5, parseInt(String(req.query.limit || '30'), 10) || 30));
  const mem = getMemoryStore('auditLogs');
  let dbRows = [];
  if (isDbConnected && pool && hasTable('audit_logs')) {
    try {
      const [rows] = await pool.query('SELECT * FROM `audit_logs` ORDER BY created_at DESC LIMIT ?', [limit]);
      dbRows = rows.map(processRowForClient);
    } catch {}
  }
  const dbIds = new Set(dbRows.map(r => r.id));
  const items = [...dbRows, ...mem.filter(m => !dbIds.has(m.id))]
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, limit);
  res.json({ items });
});

app.get('/api/holidays', requireAuth, async (req, res) => {
  await ensureDb();
  const mem = getMemoryStore('holidays');
  let dbRows = [];
  if (isDbConnected && pool && hasTable('holidays')) {
    try {
      const [rows] = await pool.query('SELECT * FROM `holidays` ORDER BY date ASC');
      dbRows = rows.map(processRowForClient);
    } catch {}
  }
  const dbIds = new Set(dbRows.map(r => r.id));
  res.json([...dbRows, ...mem.filter(m => !dbIds.has(m.id))]);
});

app.post('/api/holidays', requireAuth, async (req, res) => {
  await ensureDb();
  if (!ADMIN_ROLES.has(req.user.role)) return res.status(403).json({ error: 'Admin access required' });
  const { date, title, type = 'Holiday' } = req.body || {};
  const cleanDate = getSchoolDateStr(date);
  if (!cleanDate || !title) return res.status(400).json({ error: 'date and title are required' });
  const row = { id: `HOL-${cleanDate}`, date: cleanDate, title: String(title).slice(0, 200), type };
  const mem = getMemoryStore('holidays');
  const idx = mem.findIndex(m => m.date === cleanDate);
  if (idx !== -1) mem[idx] = row; else mem.push(row);
  if (isDbConnected && pool && hasTable('holidays')) {
    await insertOrUpdateItem('holidays', row).catch(() => {});
  }
  res.json({ success: true, item: row });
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

  let rawRows = await fetchCollectionRaw(collection);

  if (isDbConnected && pool) {
    const memStore = getMemoryStore(collection);
    const dbIds = new Set(rawRows.map(i => i.id));
    const pendingMem = memStore.filter(i => i && i.id && i._pendingSync && !dbIds.has(i.id));
    for (const pItem of pendingMem) {
      const { _pendingSync, ...clean } = pItem;
      insertOrUpdateItem(table, clean).catch(e => console.warn(`Async sync to ${table} failed:`, e.message));
    }
  }

  if (collection === 'invoices') {
    rawRows = await attachPaymentsToInvoices(rawRows);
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

  // Strict server-side validation for Students and Staff creation
  if (collection === 'students') {
    const val = validateStudentPayload(item, false);
    if (!val.valid) {
      return res.status(400).json({ error: 'Please complete all required student fields correctly.', fields: val.errors });
    }
    if (!item.username) item.username = item.parentId || `PAR-${item.id}`;
  } else if (collection === 'staff') {
    const val = validateStaffPayload(item, false);
    if (!val.valid) {
      return res.status(400).json({ error: 'Please complete all required staff fields correctly.', fields: val.errors });
    }
    if (!item.username) item.username = item.id;
  } else if (collection === 'leaveRequests') {
    if (!item.startDate || !item.endDate || !String(item.reason || '').trim()) {
      return res.status(400).json({ error: 'Start date, end date, and reason are required.' });
    }
    if (String(item.endDate) < String(item.startDate)) {
      return res.status(400).json({ error: 'End date cannot be earlier than start date.' });
    }
    item.submittedBy = item.submittedBy || req.user.id;
    item.submittedByRole = item.submittedByRole || req.user.role;
    item.onBehalfOf = Boolean(
      item.type === 'Staff' && ADMIN_ROLES.has(req.user.role) && item.staffId && item.staffId !== req.user.id
    );
  }

  // Hash passwords before saving
  const itemToStore = { ...item };
  if ((collection === 'students' || collection === 'staff') && itemToStore.password) {
    itemToStore.password = hashPassword(itemToStore.password);
  }

  const memStore = getMemoryStore(collection);
  const existingIdx = memStore.findIndex(i => i.id === itemToStore.id);
  const prevMemSnapshot = existingIdx !== -1 ? { ...memStore[existingIdx] } : null;
  if (existingIdx !== -1) {
    memStore[existingIdx] = { ...memStore[existingIdx], ...itemToStore };
  } else {
    memStore.push(itemToStore);
  }

  const safeResponseItem = (collection === 'students' || collection === 'staff')
    ? sanitizeUserRecord(itemToStore, collection, req.user.role, req.user)
    : itemToStore;

  const auditOnCreate = ['students', 'staff', 'invoices', 'leaveRequests', 'certificates'].includes(collection);
  if (auditOnCreate) {
    recordAuditLog({
      actor: req.user,
      action: `${collection.toUpperCase()}_CREATED`,
      entityType: collection,
      entityId: itemToStore.id,
      summary: `Created ${collection} record ${itemToStore.name || itemToStore.studentName || itemToStore.title || itemToStore.id}`
    }).catch(() => {});
  }

  if (!isDbConnected || !pool) {
    const note = buildCollectionNotification(collection, 'POST', itemToStore, req.user);
    if (note) emitRealtimeNotification(note);
    return res.json({ success: true, item: safeResponseItem, fallbackMode: true });
  }

  try {
    await insertOrUpdateItem(table, itemToStore);
    const note = buildCollectionNotification(collection, 'POST', itemToStore, req.user);
    if (note) emitRealtimeNotification(note);
    res.json({ success: true, item: safeResponseItem });
  } catch (error) {
    // Roll back memory entry on DB write failure so rejected rows never ghost in memory
    const rollbackIdx = memStore.findIndex(i => i.id === itemToStore.id);
    if (prevMemSnapshot) {
      if (rollbackIdx !== -1) memStore[rollbackIdx] = prevMemSnapshot;
    } else if (rollbackIdx !== -1) {
      memStore.splice(rollbackIdx, 1);
    }
    console.error(`Error inserting into ${table}:`, error.message);
    const isRateLimited = error?.code === 'ER_USER_LIMIT_REACHED' || String(error?.message || '').includes('max_connections_per_hour');
    res.status(isRateLimited ? 503 : 500).json({
      error: isRateLimited
        ? 'Database hourly connection limit reached. Please retry shortly.'
        : (error?.message || 'Failed to save record')
    });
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

  // Strict server-side validation on profile updates (skip tiny status/signature-only patches)
  const updateKeys = Object.keys(updates || {});
  const isTinyPatch = updateKeys.every(k => ['attendance', 'feesStatus', 'signature', 'password'].includes(k));
  if (collection === 'students' && !isTinyPatch) {
    const val = validateStudentPayload(updates, true);
    if (!val.valid) {
      return res.status(400).json({ error: 'Please fix invalid or missing student fields.', fields: val.errors });
    }
  } else if (collection === 'staff' && !isTinyPatch) {
    const val = validateStaffPayload(updates, true);
    if (!val.valid) {
      return res.status(400).json({ error: 'Please fix invalid or missing staff fields.', fields: val.errors });
    }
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
    if (note) emitRealtimeNotification(note);
    return res.json({ success: true, id, fallbackMode: true });
  }

  // Record attendance correction audit log if status changed
  if (collection === 'attendanceLogs' && cleanUpdates.status) {
    try {
      const prevStatus = idx !== -1 ? memStore[idx]?.status : null;
      if (prevStatus !== cleanUpdates.status) {
        const auditId = `ATAD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (hasTable('attendance_audit_logs')) {
          await pool.query(
            'INSERT INTO `attendance_audit_logs` (`id`, `attendance_log_id`, `student_id`, `date`, `session`, `previous_status`, `new_status`, `reason`, `changed_by`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [auditId, id, mergedForNote.studentId || '', getSchoolDateStr(mergedForNote.date), mergedForNote.session || 'Full Day', prevStatus, cleanUpdates.status, cleanUpdates.reason || null, req.user.id]
          ).catch(() => {});
        }
        recordAuditLog({
          actor: req.user,
          action: 'ATTENDANCE_CORRECTED',
          entityType: 'attendanceLogs',
          entityId: id,
          summary: `Attendance changed for ${mergedForNote.studentId} (${mergedForNote.date}) to ${cleanUpdates.status}${cleanUpdates.reason ? `: ${cleanUpdates.reason}` : ''}`
        }).catch(() => {});
      }
    } catch {}
  } else if (collection === 'leaveRequests' && cleanUpdates.status) {
    recordAuditLog({
      actor: req.user,
      action: `LEAVE_${String(cleanUpdates.status).toUpperCase()}`,
      entityType: 'leaveRequests',
      entityId: id,
      summary: `Leave ${cleanUpdates.status} for ${mergedForNote.studentName || mergedForNote.staffName || id}`
    }).catch(() => {});
  } else if (['students', 'staff', 'invoices', 'certificates'].includes(collection)) {
    recordAuditLog({
      actor: req.user,
      action: `${collection.toUpperCase()}_UPDATED`,
      entityType: collection,
      entityId: id,
      summary: `Updated ${collection} ${mergedForNote.name || mergedForNote.studentName || id} (${changedKeys.filter(k => k !== 'password').join(', ')})`
    }).catch(() => {});
  }

  try {
    await updateItemColumns(table, id, cleanUpdates);
    const note = buildCollectionNotification(collection, 'PUT', mergedForNote, req.user, changedKeys);
    if (note) emitRealtimeNotification(note);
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
  ensureDb().catch(err => {
    console.error('Failed to initialize MySQL DB:', err.message);
  });

  if (!process.env.NO_LISTEN) {
    app.listen(PORT, () => {
      console.log(`🚀 [Server] JOIS LMS backend API listening on port ${PORT}`);
    });
  }
}

export default app;
