import mysql from 'mysql2/promise';
import dotenv from 'dotenv';

dotenv.config();

function resolveDbCredentials() {
  let host = (process.env.DB_HOST || '').trim();
  let user = (process.env.DB_USER || '').trim();
  let password = process.env.DB_PASSWORD ?? '';
  let database = (process.env.DB_NAME || '').trim();
  let port = parseInt((process.env.DB_PORT || '3306').trim(), 10) || 3306;
  const sslRaw = (process.env.DB_SSL || '').trim().toLowerCase();

  // Optional fallback: parse mysql:// URL if individual DB_* vars are not set
  const rawUrl = (process.env.MYSQL_URL || process.env.DATABASE_URL || '').trim();
  if ((!host || !user || !database) && rawUrl.startsWith('mysql://')) {
    try {
      const parsed = new URL(rawUrl);
      host = host || parsed.hostname;
      user = user || decodeURIComponent(parsed.username);
      password = password || decodeURIComponent(parsed.password);
      database = database || parsed.pathname.replace(/^\//, '');
      if (parsed.port) port = parseInt(parsed.port, 10) || port;
    } catch {
      // Ignore malformed URL; fall back to missing-config state
    }
  }

  return { host, user, password, database, port, sslEnabled: sslRaw === 'true' };
}

const creds = resolveDbCredentials();
export const hasDbConfig = Boolean(creds.host && creds.user && creds.database);

const dbConfig = hasDbConfig
  ? {
      host: creds.host,
      user: creds.user,
      password: creds.password,
      database: creds.database,
      port: creds.port,
      waitForConnections: true,
      connectionLimit: process.env.VERCEL ? 3 : 5,
      queueLimit: 0,
      connectTimeout: 7500,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000,
      ...(creds.sslEnabled
        ? {
            ssl: {
              rejectUnauthorized: (process.env.DB_SSL_REJECT_UNAUTHORIZED || '').trim() !== 'false'
            }
          }
        : {})
    }
  : null;

if (dbConfig) {
  console.log(`[MySQL] Pool configured for ${dbConfig.host}:${dbConfig.port} (database: ${dbConfig.database}, SSL: ${Boolean(dbConfig.ssl)}).`);
} else {
  console.warn('⚠️ [MySQL] Database environment variables (DB_HOST, DB_USER, DB_NAME) not configured. Running in local in-memory fallback mode.');
}

export let isDbConnected = false;
export let connectionError = hasDbConfig ? null : 'MISSING_DB_ENV';

export function markDbConnected() {
  isDbConnected = true;
  connectionError = null;
}

export function markDbDisconnected(error) {
  isDbConnected = false;
  connectionError = error?.code || error?.message || 'DB_CONNECTION_ERROR';
}

export function getDbDiagnosticHint() {
  if (!hasDbConfig) {
    return 'Missing DB_HOST, DB_USER, or DB_NAME in Vercel Environment Variables. Add them and redeploy.';
  }
  switch (connectionError) {
    case 'ETIMEDOUT':
    case 'ECONNREFUSED':
    case 'EHOSTUNREACH':
    case 'ENOTFOUND':
      return `Cannot reach MySQL server (${connectionError}). Verify DB_HOST/DB_PORT and allow remote connections (%) in your MySQL host.`;
    case 'ER_ACCESS_DENIED_ERROR':
      return 'MySQL login rejected (ER_ACCESS_DENIED_ERROR). Check DB_USER, DB_PASSWORD, and remote user host privileges.';
    case 'ER_BAD_DB_ERROR':
      return 'MySQL database does not exist (ER_BAD_DB_ERROR). Verify DB_NAME in environment variables.';
    case 'HANDSHAKE_SSL_ERROR':
      return 'MySQL SSL handshake failed. Check DB_SSL and DB_SSL_REJECT_UNAUTHORIZED settings.';
    default:
      return connectionError
        ? `MySQL connection error (${connectionError}). Check database credentials and remote access.`
        : 'MySQL connection not established.';
  }
}

const pool = dbConfig ? mysql.createPool(dbConfig) : null;

// In-memory database fallback store for when MySQL host is unreachable
const memoryStore = new Map();

let dbInitPromise = null;
let lastAttemptAt = 0;
const RETRY_COOLDOWN_MS = 3000;

export function ensureDb() {
  if (!pool) {
    isDbConnected = false;
    connectionError = 'MISSING_DB_ENV';
    return Promise.resolve();
  }
  if (isDbConnected) {
    return Promise.resolve();
  }
  if (dbInitPromise) {
    return dbInitPromise;
  }
  if (Date.now() - lastAttemptAt < RETRY_COOLDOWN_MS) {
    return Promise.resolve();
  }
  lastAttemptAt = Date.now();
  dbInitPromise = initDb().finally(() => {
    dbInitPromise = null;
  });
  return dbInitPromise;
}

const TABLE_DEFINITIONS = [
  ['students', `CREATE TABLE IF NOT EXISTS students (
        id VARCHAR(255) PRIMARY KEY,
        first_name VARCHAR(255) NOT NULL,
        middle_name VARCHAR(255),
        last_name VARCHAR(255) NOT NULL,
        name VARCHAR(255) NOT NULL,
        dob DATE,
        blood_group VARCHAR(50),
        mother_name VARCHAR(255),
        mother_email VARCHAR(255),
        father_name VARCHAR(255),
        father_email VARCHAR(255),
        program VARCHAR(255),
        date_of_joining DATE,
        offer VARCHAR(100) DEFAULT 'Regular',
        emergency_contact JSON,
        attendance DECIMAL(5,2) DEFAULT 100.00,
        fees_status VARCHAR(50) DEFAULT 'Pending',
        bus_route VARCHAR(255) DEFAULT 'Self Pickup',
        image LONGTEXT,
        parent_id VARCHAR(255),
        parent_phone VARCHAR(50) NOT NULL,
        parent_email VARCHAR(255),
        address TEXT,
        gender VARCHAR(50),
        password VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['staff', `CREATE TABLE IF NOT EXISTS staff (
        id VARCHAR(255) PRIMARY KEY,
        first_name VARCHAR(255) NOT NULL,
        middle_name VARCHAR(255),
        last_name VARCHAR(255) NOT NULL,
        name VARCHAR(255) NOT NULL,
        phone VARCHAR(50) NOT NULL,
        aadhaar_number VARCHAR(100),
        email VARCHAR(255),
        date_of_joining DATE,
        class_assigned VARCHAR(255),
        marital_status VARCHAR(50),
        gender VARCHAR(50),
        status VARCHAR(50) DEFAULT 'Active',
        role VARCHAR(100) NOT NULL,
        image LONGTEXT,
        signature LONGTEXT,
        emergency_contact JSON,
        salary_details JSON,
        password VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['invoices', `CREATE TABLE IF NOT EXISTS invoices (
        id VARCHAR(255) PRIMARY KEY,
        student_id VARCHAR(255),
        student_name VARCHAR(255) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        breakdown JSON,
        due_date DATE,
        status VARCHAR(50) DEFAULT 'Pending',
        type VARCHAR(100) NOT NULL,
        payment_method VARCHAR(100),
        paid_at TIMESTAMP NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['leave_requests', `CREATE TABLE IF NOT EXISTS leave_requests (
        id VARCHAR(255) PRIMARY KEY,
        student_id VARCHAR(255),
        student_name VARCHAR(255),
        staff_id VARCHAR(255),
        staff_name VARCHAR(255),
        parent_id VARCHAR(255),
        start_date DATE,
        end_date DATE,
        reason TEXT,
        status VARCHAR(50) DEFAULT 'Pending',
        request_date DATE,
        type VARCHAR(50),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['notices', `CREATE TABLE IF NOT EXISTS notices (
        id VARCHAR(255) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        content TEXT,
        priority VARCHAR(50) DEFAULT 'Low',
        target_group VARCHAR(100) DEFAULT 'All',
        sender VARCHAR(255),
        date DATE,
        attachments JSON,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['chats', `CREATE TABLE IF NOT EXISTS chats (
        id VARCHAR(255) PRIMARY KEY,
        sender_id VARCHAR(255),
        receiver_id VARCHAR(255),
        sender_name VARCHAR(255),
        sender_role VARCHAR(100),
        text TEXT,
        timestamp VARCHAR(255),
        is_read TINYINT(1) DEFAULT 0,
        type VARCHAR(50),
        role VARCHAR(50),
        attachments JSON,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['certificates', `CREATE TABLE IF NOT EXISTS certificates (
        id VARCHAR(255) PRIMARY KEY,
        type VARCHAR(100) NOT NULL,
        student_name VARCHAR(255) NOT NULL,
        student_id VARCHAR(255) NOT NULL,
        request_date DATE,
        status VARCHAR(50) DEFAULT 'Pending',
        reason TEXT,
        issue_date DATE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['attendance_records', `CREATE TABLE IF NOT EXISTS attendance_records (
        id VARCHAR(255) PRIMARY KEY,
        date DATE NOT NULL,
        present INT DEFAULT 0,
        absent INT DEFAULT 0,
        late INT DEFAULT 0,
        status VARCHAR(50) DEFAULT 'Pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['attendance_logs', `CREATE TABLE IF NOT EXISTS attendance_logs (
        id VARCHAR(255) PRIMARY KEY,
        date DATE NOT NULL,
        student_id VARCHAR(255) NOT NULL,
        status VARCHAR(50) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['announcements', `CREATE TABLE IF NOT EXISTS announcements (
        id VARCHAR(255) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        message TEXT,
        created_by VARCHAR(255),
        role VARCHAR(100),
        class_id VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        attachments JSON,
        is_pinned TINYINT(1) DEFAULT 0,
        read_by JSON,
        likes JSON
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['homework', `CREATE TABLE IF NOT EXISTS homework (
        id VARCHAR(255) PRIMARY KEY,
        subject VARCHAR(255) NOT NULL,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        program VARCHAR(255),
        student_id VARCHAR(255),
        due_date DATE,
        assigned_by VARCHAR(255),
        status VARCHAR(50) DEFAULT 'Ongoing',
        attachments JSON,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['timetable', `CREATE TABLE IF NOT EXISTS timetable (
        id VARCHAR(255) PRIMARY KEY,
        day_of_week VARCHAR(30) DEFAULT 'Monday',
        time VARCHAR(100) NOT NULL,
        subject VARCHAR(255) NOT NULL,
        \`desc\` TEXT,
        status VARCHAR(50) DEFAULT 'Upcoming',
        program VARCHAR(100) DEFAULT 'All',
        room VARCHAR(100),
        teacher_name VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['results', `CREATE TABLE IF NOT EXISTS results (
        id VARCHAR(255) PRIMARY KEY,
        student_id VARCHAR(255) NOT NULL,
        student_name VARCHAR(255) NOT NULL,
        program VARCHAR(100) NOT NULL,
        term VARCHAR(50) NOT NULL,
        subject VARCHAR(255) NOT NULL,
        score DECIMAL(6,2) DEFAULT 0,
        max_score DECIMAL(6,2) DEFAULT 100,
        grade VARCHAR(20),
        remarks TEXT,
        recorded_at VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['buses', `CREATE TABLE IF NOT EXISTS buses (
        id VARCHAR(255) PRIMARY KEY,
        route VARCHAR(255) NOT NULL,
        driver VARCHAR(255) NOT NULL,
        driver_phone VARCHAR(50),
        status VARCHAR(50) DEFAULT 'Moving',
        speed INT DEFAULT 0,
        next_stop VARCHAR(255),
        progress INT DEFAULT 0,
        stops JSON,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['cameras', `CREATE TABLE IF NOT EXISTS cameras (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        location VARCHAR(255),
        stream_url TEXT NOT NULL,
        status VARCHAR(50) DEFAULT 'Online',
        type VARCHAR(50) DEFAULT 'Indoor',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['role_permissions', `CREATE TABLE IF NOT EXISTS role_permissions (
        role VARCHAR(100) PRIMARY KEY,
        views JSON NOT NULL,
        updated_by VARCHAR(255),
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['notification_events', `CREATE TABLE IF NOT EXISTS notification_events (
        id VARCHAR(255) PRIMARY KEY,
        fingerprint VARCHAR(255) NOT NULL,
        payload JSON NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['push_subscriptions', `CREATE TABLE IF NOT EXISTS push_subscriptions (
        id VARCHAR(255) PRIMARY KEY,
        endpoint TEXT NOT NULL,
        endpoint_hash VARCHAR(64) NOT NULL,
        user_id VARCHAR(255) NOT NULL,
        parent_id VARCHAR(255),
        role VARCHAR(100) NOT NULL,
        phone VARCHAR(50),
        class_assigned VARCHAR(255),
        program VARCHAR(255),
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_endpoint_hash (endpoint_hash)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['push_config', `CREATE TABLE IF NOT EXISTS push_config (
        id VARCHAR(64) PRIMARY KEY,
        public_key TEXT NOT NULL,
        private_key TEXT NOT NULL,
        subject VARCHAR(255) NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['notification_reads', `CREATE TABLE IF NOT EXISTS notification_reads (
        id VARCHAR(255) PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL,
        fingerprint VARCHAR(255) NOT NULL,
        read_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_user_fp (user_id, fingerprint)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`],
  ['app_meta', `CREATE TABLE IF NOT EXISTS app_meta (
        meta_key VARCHAR(100) PRIMARY KEY,
        meta_value VARCHAR(255) NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`]
];

const COLUMN_MIGRATIONS = [
  { table: 'timetable', column: 'day_of_week', sql: "ALTER TABLE timetable ADD COLUMN day_of_week VARCHAR(30) DEFAULT 'Monday'" },
  { table: 'timetable', column: 'room', sql: 'ALTER TABLE timetable ADD COLUMN room VARCHAR(100) DEFAULT NULL' },
  { table: 'timetable', column: 'teacher_name', sql: 'ALTER TABLE timetable ADD COLUMN teacher_name VARCHAR(255) DEFAULT NULL' },
  { table: 'homework', column: 'student_id', sql: 'ALTER TABLE homework ADD COLUMN student_id VARCHAR(255) DEFAULT NULL' },
  { table: 'homework', column: 'attachments', sql: 'ALTER TABLE homework ADD COLUMN attachments JSON DEFAULT NULL' }
];

export async function initDb() {
  if (!pool) {
    isDbConnected = false;
    connectionError = 'MISSING_DB_ENV';
    return;
  }

  let connection = null;
  try {
    connection = await pool.getConnection();
    console.log('✅ [MySQL] Connection established successfully.');
    markDbConnected();

    // Inspect existing schema in one round-trip to avoid 21 DDL queries on every serverless cold start
    const existingColsByTable = new Map();
    let schemaInspected = false;
    try {
      const [cols] = await connection.query(
        'SELECT TABLE_NAME, COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE()'
      );
      for (const row of cols) {
        const tableName = String(row.TABLE_NAME || '').toLowerCase();
        const colName = String(row.COLUMN_NAME || '').toLowerCase();
        if (!existingColsByTable.has(tableName)) {
          existingColsByTable.set(tableName, new Set());
        }
        existingColsByTable.get(tableName).add(colName);
      }
      schemaInspected = true;
    } catch {
      schemaInspected = false;
    }

    for (const [tableName, sql] of TABLE_DEFINITIONS) {
      if (!schemaInspected || !existingColsByTable.has(tableName)) {
        await connection.query(sql);
      }
    }

    for (const mig of COLUMN_MIGRATIONS) {
      const existingCols = existingColsByTable.get(mig.table);
      if (schemaInspected && existingCols && existingCols.has(mig.column)) {
        continue;
      }
      if (schemaInspected && !existingCols) {
        // Table was just created above with all columns already included
        continue;
      }
      try {
        await connection.query(mig.sql);
      } catch (migErr) {
        // Ignore ER_DUP_FIELDNAME (1060) when column already exists
        if (migErr?.errno !== 1060 && migErr?.code !== 'ER_DUP_FIELDNAME') {
          console.warn(`⚠️ [MySQL] Migration warning (${mig.sql}):`, migErr.message);
        }
      }
    }

    console.log('✅ [MySQL] All tables initialized / verified successfully.');
  } catch (error) {
    markDbDisconnected(error);
    console.warn(`⚠️ [MySQL] Could not connect to configured host (${connectionError}).`);
    console.warn('⚠️ [MySQL] Backend will serve requests using local in-memory fallback mode until MySQL connection is established.');
  } finally {
    if (connection) {
      connection.release();
    }
  }
}

export function getMemoryStore(collection) {
  if (!memoryStore.has(collection)) {
    memoryStore.set(collection, []);
  }
  return memoryStore.get(collection);
}

export default pool;
