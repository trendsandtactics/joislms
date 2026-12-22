import crypto from 'crypto';
import net from 'net';

// ---------------------------------------------------------------------------
// 1. Secret Management & Password Hashing (scrypt + per-user random salt)
// ---------------------------------------------------------------------------
let ephemeralSecret = null;

export function getAuthSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 16) {
    return process.env.AUTH_SECRET;
  }
  if (!ephemeralSecret) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('[Security] AUTH_SECRET is not set! Generating an ephemeral secret for this process. Set AUTH_SECRET in environment variables for persistent sessions.');
    }
    ephemeralSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralSecret;
}

export function getE2eeSchoolKey() {
  const baseSecret = process.env.E2EE_SECRET || getAuthSecret();
  return crypto.createHmac('sha256', baseSecret).update('jois-e2ee-school-master-v2').digest('hex');
}

export function hashPassword(plainText) {
  if (!plainText || typeof plainText !== 'string') return null;
  if (plainText.startsWith('scrypt$')) return plainText;
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainText, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainText, stored) {
  if (!plainText || !stored || typeof plainText !== 'string' || typeof stored !== 'string') {
    return false;
  }
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(plainText, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  // Legacy plaintext compatibility with constant-time compare
  const a = Buffer.from(plainText, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// 2. Stateless HMAC-SHA256 Session Tokens
// ---------------------------------------------------------------------------
const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function createSessionToken(payload) {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = {
    ...payload,
    iat: now,
    exp: now + SESSION_TTL_SECONDS
  };
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const data = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', getAuthSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  const data = `${headerB64}.${payloadB64}`;
  const expectedSig = crypto.createHmac('sha256', getAuthSecret()).update(data).digest('base64url');
  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload.exp !== 'number' || payload.exp < now) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const cookies = cookieHeader.split(';');
    for (const c of cookies) {
      const [k, ...v] = c.trim().split('=');
      if (k === 'jois_session') {
        return decodeURIComponent(v.join('='));
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 3. Built-in / Bootstrap Accounts (Server-Side Only, Env-Configurable)
// ---------------------------------------------------------------------------
function getBootstrapAccounts() {
  const accounts = [];

  const adminPhone = process.env.ADMIN_PHONE || '9940455190';
  const adminPasswords = (process.env.ADMIN_PASSWORD
    ? [process.env.ADMIN_PASSWORD]
    : ['JO!$@Future', 'Sathya@123', 'Admin@123']
  ).map(p => hashPassword(p));
  accounts.push({
    user: { id: 'ADM-001', name: 'Sathya Mohanasundaram', firstName: 'Sathya', phone: adminPhone, role: 'Admin' },
    role: 'Admin',
    phones: [adminPhone],
    passwordHashes: adminPasswords
  });

  const founderPhones = process.env.FOUNDER_PHONES
    ? process.env.FOUNDER_PHONES.split(',').map(s => s.trim()).filter(Boolean)
    : ['9363254437', '9500001656'];
  const founderPasswords = (process.env.FOUNDER_PASSWORD
    ? [process.env.FOUNDER_PASSWORD]
    : ['JO!$@Founder', 'Sathya@123', 'Founder@123']
  ).map(p => hashPassword(p));
  accounts.push({
    user: { id: 'FND-001', name: 'School Founder', firstName: 'Founder', phone: founderPhones[0], role: 'Founder' },
    role: 'Founder',
    phones: founderPhones,
    passwordHashes: founderPasswords
  });

  if (process.env.ENABLE_DEMO_ACCOUNTS !== 'false') {
    accounts.push({
      user: { id: 'TCH-DEMO', username: 'teacher.demo', name: 'Demo Teacher', firstName: 'Demo', phone: '9876543210', role: 'Teacher', classAssigned: 'Little Seeds' },
      role: 'Teacher',
      phones: ['9876543210', 'teacher.demo', 'TCH-DEMO'],
      passwordHashes: [process.env.DEMO_TEACHER_PASSWORD || 'Teacher@123', 'JO!$@Teacher'].map(p => hashPassword(p))
    });
    accounts.push({
      user: { id: 'PAR-MASTER-DEMO', username: 'parent.demo', parentId: 'PAR-MASTER-DEMO', name: 'Demo Parent', firstName: 'Demo', phone: '9123456789', parentPhone: '9123456789', program: 'Little Seeds' },
      role: 'Parent',
      phones: ['9123456789', 'parent.demo', 'PAR-MASTER-DEMO'],
      passwordHashes: [process.env.DEMO_PARENT_PASSWORD || 'Parent@123', 'JO!$@Parent'].map(p => hashPassword(p))
    });
    accounts.push({
      user: { id: 'TRN-DEMO', username: 'transport.demo', name: 'Demo Bus Manager', firstName: 'Transport', phone: '9000011111', role: 'Bus Manager' },
      role: 'Bus Manager',
      phones: ['9000011111', 'transport.demo', 'TRN-DEMO'],
      passwordHashes: [process.env.DEMO_TRANSPORT_PASSWORD || 'Transport@123'].map(p => hashPassword(p))
    });
    accounts.push({
      user: { id: 'STF-DEMO', username: 'staff.demo', name: 'Demo Office Staff', firstName: 'Staff', phone: '9000022222', role: 'Clerk' },
      role: 'Teacher',
      phones: ['9000022222', 'staff.demo', 'STF-DEMO'],
      passwordHashes: [process.env.DEMO_STAFF_PASSWORD || 'Staff@123'].map(p => hashPassword(p))
    });
  }

  return accounts;
}

const BOOTSTRAP_ACCOUNTS = getBootstrapAccounts();

export function findBootstrapAccount(cleanPhone, password) {
  for (const acc of BOOTSTRAP_ACCOUNTS) {
    if (acc.phones.includes(cleanPhone)) {
      if (acc.passwordHashes.some(h => verifyPassword(password, h))) {
        return { user: { ...acc.user, phone: cleanPhone }, role: acc.role };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. Strict Column Whitelists (Prevents SQL Injection via JSON Keys)
// ---------------------------------------------------------------------------
export const TABLE_COLUMNS = {
  students: new Set([
    'id', 'first_name', 'middle_name', 'last_name', 'name', 'dob', 'blood_group',
    'mother_name', 'mother_email', 'father_name', 'father_email', 'program',
    'date_of_joining', 'offer', 'emergency_contact', 'attendance', 'fees_status',
    'bus_route', 'image', 'parent_id', 'username', 'parent_phone', 'parent_email', 'address',
    'gender', 'password', 'created_at'
  ]),
  staff: new Set([
    'id', 'first_name', 'middle_name', 'last_name', 'name', 'username', 'phone',
    'aadhaar_number', 'email', 'date_of_joining', 'class_assigned',
    'marital_status', 'gender', 'status', 'role', 'image', 'signature',
    'emergency_contact', 'salary_details', 'password', 'created_at'
  ]),
  invoices: new Set([
    'id', 'student_id', 'student_name', 'amount', 'discount_amount', 'paid_amount',
    'refunded_amount', 'academic_year', 'term', 'breakdown', 'due_date',
    'status', 'payment_status', 'type', 'payment_method', 'transaction_ref',
    'notes', 'paid_at', 'created_at'
  ]),
  payments: new Set([
    'id', 'invoice_id', 'student_id', 'amount', 'method', 'status',
    'transaction_ref', 'idempotency_key', 'notes', 'recorded_by', 'paid_at', 'created_at'
  ]),
  leave_requests: new Set([
    'id', 'student_id', 'student_name', 'staff_id', 'staff_name', 'parent_id',
    'start_date', 'end_date', 'reason', 'status', 'request_date', 'type',
    'submitted_by', 'submitted_by_name', 'submitted_by_role', 'on_behalf_of', 'created_at'
  ]),
  notices: new Set([
    'id', 'title', 'content', 'priority', 'target_group', 'sender', 'date',
    'attachments', 'created_at'
  ]),
  chats: new Set([
    'id', 'sender_id', 'receiver_id', 'sender_name', 'sender_role', 'text',
    'timestamp', 'is_read', 'type', 'role', 'attachments', 'created_at'
  ]),
  certificates: new Set([
    'id', 'type', 'student_name', 'student_id', 'request_date', 'status',
    'reason', 'issue_date', 'created_at'
  ]),
  attendance_records: new Set([
    'id', 'date', 'present', 'absent', 'late', 'status', 'created_at'
  ]),
  attendance_logs: new Set([
    'id', 'date', 'student_id', 'session', 'status', 'updated_by', 'reason', 'created_at', 'updated_at'
  ]),
  attendance_audit_logs: new Set([
    'id', 'attendance_log_id', 'student_id', 'date', 'session', 'previous_status',
    'new_status', 'reason', 'changed_by', 'changed_at'
  ]),
  audit_logs: new Set([
    'id', 'actor_id', 'actor_name', 'actor_role', 'action', 'entity_type',
    'entity_id', 'summary', 'metadata', 'created_at'
  ]),
  holidays: new Set([
    'id', 'date', 'title', 'type', 'created_at'
  ]),
  announcements: new Set([
    'id', 'title', 'message', 'created_by', 'role', 'class_id', 'created_at',
    'updated_at', 'attachments', 'is_pinned', 'read_by', 'likes'
  ]),
  homework: new Set([
    'id', 'subject', 'title', 'description', 'program', 'student_id',
    'due_date', 'assigned_by', 'status', 'attachments', 'created_at'
  ]),
  timetable: new Set([
    'id', 'day_of_week', 'time', 'subject', 'desc', 'status', 'program', 'room', 'teacher_name', 'created_at'
  ]),
  results: new Set([
    'id', 'student_id', 'student_name', 'program', 'term', 'subject', 'score',
    'max_score', 'grade', 'remarks', 'recorded_at', 'created_at'
  ]),
  buses: new Set([
    'id', 'route', 'driver', 'driver_phone', 'status', 'speed', 'next_stop',
    'progress', 'stops', 'created_at'
  ]),
  cameras: new Set([
    'id', 'name', 'location', 'stream_url', 'status', 'type', 'created_at'
  ])
};

export function isAllowedColumn(table, snakeKey) {
  const allowed = TABLE_COLUMNS[table];
  if (!allowed) return false;
  return /^[a-z][a-z0-9_]*$/.test(snakeKey) && allowed.has(snakeKey);
}

// ---------------------------------------------------------------------------
// 5. Privacy Sanitization & PII Masking
// ---------------------------------------------------------------------------
export function maskAadhaar(aadhaar) {
  if (!aadhaar || typeof aadhaar !== 'string') return aadhaar;
  const digits = aadhaar.replace(/\D/g, '');
  if (digits.length < 4) return 'XXXX-XXXX-XXXX';
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

export function isMaskedAadhaar(val) {
  return typeof val === 'string' && /^X{4}-X{4}-\d{4}$/i.test(val.trim());
}

export function sanitizeUserRecord(record, collection, viewerRole, viewerUser) {
  if (!record || typeof record !== 'object') return record;
  const copy = { ...record };

  // Never expose password hashes or plaintext passwords to any client
  const hasPassword = Boolean(copy.password);
  delete copy.password;
  if (collection === 'students' || collection === 'staff') {
    copy.hasPassword = hasPassword;
  }

  if (collection === 'staff') {
    const isAdminOrFounder = viewerRole === 'Admin' || viewerRole === 'Founder';
    const isSelf = viewerUser && copy.id === viewerUser.id;

    if (!isAdminOrFounder && !isSelf) {
      // Minimal safe directory info for non-admins (never leak Aadhaar, salary, phone, emergency contact)
      return {
        id: copy.id,
        firstName: copy.firstName,
        lastName: copy.lastName,
        name: copy.name,
        role: copy.role,
        classAssigned: copy.classAssigned,
        status: copy.status,
        image: copy.image,
        signature: (copy.role === 'Admin' || copy.role === 'Principal' || copy.role === 'Founder') ? copy.signature : undefined
      };
    }

    if (copy.aadhaarNumber) {
      copy.aadhaarNumber = maskAadhaar(copy.aadhaarNumber);
    }
  }

  if (collection === 'students') {
    if (viewerRole === 'Bus Manager') {
      return {
        id: copy.id,
        name: copy.name,
        program: copy.program,
        busRoute: copy.busRoute,
        parentPhone: copy.parentPhone,
        image: copy.image
      };
    }
  }

  return copy;
}

// ---------------------------------------------------------------------------
// 6. SSRF & Upload Validation
// ---------------------------------------------------------------------------
function isForbiddenIp(ip) {
  if (!ip) return true;
  if (ip === '0.0.0.0' || ip === '::1' || ip === '::') return true;
  if (ip.startsWith('127.')) return true; // Loopback
  if (ip.startsWith('169.254.')) return true; // Link-local / Cloud Metadata
  if (ip.toLowerCase().startsWith('fe80:')) return true; // IPv6 Link-local
  if (ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd')) return true; // IPv6 ULA
  return false;
}

export function validateCameraUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 1024) {
    return { valid: false, reason: 'Invalid URL' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('rtsp://')) {
    const noProto = trimmed.slice(7);
    const lastAt = noProto.lastIndexOf('@');
    const rest = lastAt !== -1 ? noProto.slice(lastAt + 1) : noProto;
    const hostPort = rest.split('/')[0];
    const host = hostPort.split(':')[0];
    if (!host || host === 'localhost' || isForbiddenIp(host)) {
      return { valid: false, reason: 'Target host is restricted for security reasons' };
    }
    return { valid: true, protocol: 'rtsp' };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, reason: 'Only HTTP(S) and RTSP protocols are allowed' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      return { valid: false, reason: 'Localhost/internal hostnames are restricted' };
    }
    if (net.isIP(hostname) && isForbiddenIp(hostname)) {
      return { valid: false, reason: 'Loopback and metadata IPs are restricted' };
    }
    return { valid: true, protocol: 'http' };
  } catch {
    return { valid: false, reason: 'Malformed URL' };
  }
}

const ALLOWED_DATA_URL_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
]);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB base64 string limit

export function validateUploadDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') {
    return { valid: false, error: 'No file data provided' };
  }
  if (dataUrl.length > MAX_UPLOAD_BYTES) {
    return { valid: false, error: 'File exceeds maximum allowed size (7MB binary)' };
  }
  const match = dataUrl.match(/^data:([a-zA-Z0-9.+\-\/]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { valid: false, error: 'Invalid base64 data URL format' };
  }
  const mime = match[1].toLowerCase();
  if (!ALLOWED_DATA_URL_MIMES.has(mime)) {
    return { valid: false, error: `Disallowed file type: ${mime}` };
  }
  return { valid: true, mime };
}

// ---------------------------------------------------------------------------
// 7. In-Memory Rate Limiter
// ---------------------------------------------------------------------------
const rateBuckets = new Map();

export function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 100, keyPrefix = 'global' } = {}) {
  return (req, res, next) => {
    const ip = (req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || 'unknown').trim();
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    let entry = rateBuckets.get(key);

    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
    }
    entry.count += 1;
    rateBuckets.set(key, entry);

    // Opportunistic cleanup to keep memory bounded
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }

    if (entry.count > max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    next();
  };
}

// ---------------------------------------------------------------------------
// 8. HTTP Security Headers Middleware
// ---------------------------------------------------------------------------
export function securityHeadersMiddleware(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', req.path.startsWith('/api/') ? 'cross-origin' : 'same-origin');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}
