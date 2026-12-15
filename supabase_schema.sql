
-- ==========================================
-- EDUNEXUS SUPABASE / POSTGRESQL SCHEMA
-- ==========================================

-- Repair existing invoices table if it exists
ALTER TABLE IF EXISTS invoices ADD COLUMN IF NOT EXISTS breakdown JSONB;
ALTER TABLE IF EXISTS invoices ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE IF EXISTS invoices ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- Ensure Students and Staff tables have gender column if missing
ALTER TABLE IF EXISTS students ADD COLUMN IF NOT EXISTS gender TEXT;
ALTER TABLE IF EXISTS staff ADD COLUMN IF NOT EXISTS gender TEXT;

-- ==========================================
-- TABLE DEFINITIONS
-- ==========================================

-- 1. Students Table
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  middle_name TEXT,
  last_name TEXT NOT NULL,
  name TEXT NOT NULL,
  dob DATE,
  blood_group TEXT,
  mother_name TEXT,
  mother_email TEXT,
  father_name TEXT,
  father_email TEXT,
  program TEXT,
  date_of_joining DATE NOT NULL,
  offer TEXT DEFAULT 'Regular',
  emergency_contact JSONB,
  attendance NUMERIC DEFAULT 100,
  fees_status TEXT DEFAULT 'Pending',
  bus_route TEXT DEFAULT 'Self Pickup',
  image TEXT,
  parent_id TEXT,
  parent_phone TEXT NOT NULL,
  parent_email TEXT,
  address TEXT,
  gender TEXT,
  password TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Staff Table
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL,
  middle_name TEXT,
  last_name TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  aadhaar_number TEXT,
  email TEXT,
  date_of_joining DATE,
  class_assigned TEXT,
  marital_status TEXT,
  gender TEXT,
  status TEXT DEFAULT 'Active',
  role TEXT NOT NULL,
  image TEXT,
  signature TEXT,
  emergency_contact JSONB,
  salary_details JSONB,
  password TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Invoices Table
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
  student_name TEXT NOT NULL,
  amount NUMERIC NOT NULL,
  breakdown JSONB, -- Stores {application, registration, material, term1, term2, term3}
  due_date DATE,
  status TEXT DEFAULT 'Pending',
  type TEXT NOT NULL,
  payment_method TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Leave Requests Table
CREATE TABLE IF NOT EXISTS leave_requests (
  id TEXT PRIMARY KEY,
  student_id TEXT,
  student_name TEXT,
  staff_id TEXT,
  staff_name TEXT,
  parent_id TEXT,
  start_date DATE,
  end_date DATE,
  reason TEXT,
  status TEXT DEFAULT 'Pending',
  request_date DATE,
  type TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Notices Table
CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT,
  priority TEXT DEFAULT 'Low',
  target_group TEXT DEFAULT 'All',
  sender TEXT,
  date DATE,
  attachments JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Chats Table
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  sender_id TEXT,
  receiver_id TEXT,
  sender_name TEXT,
  sender_role TEXT,
  text TEXT,
  timestamp TEXT,
  is_read BOOLEAN DEFAULT FALSE,
  type TEXT,
  role TEXT,
  attachments JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Certificates Table
CREATE TABLE IF NOT EXISTS certificates (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  student_name TEXT NOT NULL,
  student_id TEXT NOT NULL,
  request_date DATE,
  status TEXT DEFAULT 'Pending',
  reason TEXT,
  issue_date DATE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. Attendance Records Table
CREATE TABLE IF NOT EXISTS attendance_records (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL,
  present INT DEFAULT 0,
  absent INT DEFAULT 0,
  late INT DEFAULT 0,
  status TEXT DEFAULT 'Pending',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. Attendance Logs Table
CREATE TABLE IF NOT EXISTS attendance_logs (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL,
  student_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 10. Announcements Table
CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT,
  created_by TEXT,
  role TEXT,
  class_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  attachments JSONB,
  is_pinned BOOLEAN DEFAULT FALSE,
  read_by JSONB,
  likes JSONB
);

-- 11. Homework Table
CREATE TABLE IF NOT EXISTS homework (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  program TEXT,
  due_date DATE,
  assigned_by TEXT,
  status TEXT DEFAULT 'Ongoing',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================================
-- SECURITY & REALTIME SETUP
-- ==========================================

-- Enable Realtime
DO $$ 
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END $$;

DO $$
DECLARE
    row record;
BEGIN
    FOR row IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' 
    LOOP
        BEGIN
            EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE ' || quote_ident(row.tablename);
        EXCEPTION WHEN others THEN NULL;
        END;
    END LOOP;
END $$;

-- Enable Row Level Security & Restrict Public/Anonymous Access
-- Server-side API routes use the service_role key and enforce RBAC + row-level scoping.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

DO $$
DECLARE
    t text;
BEGIN
    FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    LOOP
        EXECUTE 'ALTER TABLE ' || quote_ident(t) || ' ENABLE ROW LEVEL SECURITY';
        EXECUTE 'ALTER TABLE ' || quote_ident(t) || ' FORCE ROW LEVEL SECURITY';
        EXECUTE 'DROP POLICY IF EXISTS "Allow All Access" ON ' || quote_ident(t);
        EXECUTE 'DROP POLICY IF EXISTS "Deny Anon Access" ON ' || quote_ident(t);
        EXECUTE 'CREATE POLICY "Deny Anon Access" ON ' || quote_ident(t) || ' AS RESTRICTIVE FOR ALL TO anon USING (false) WITH CHECK (false)';
    END LOOP;
END $$;

-- Authenticated role scoped policies (service_role bypasses RLS automatically)
DROP POLICY IF EXISTS "Parents read own student" ON students;
CREATE POLICY "Parents read own student" ON students
  FOR SELECT TO authenticated
  USING (
    auth.jwt() ->> 'role' IN ('Admin', 'Founder', 'Teacher')
    OR id = auth.uid()::text
    OR parent_id = auth.uid()::text
  );

DROP POLICY IF EXISTS "Authenticated read own chats" ON chats;
CREATE POLICY "Authenticated read own chats" ON chats
  FOR SELECT TO authenticated
  USING (
    sender_id = auth.uid()::text
    OR receiver_id = auth.uid()::text
    OR receiver_id = 'ALL'
    OR receiver_id LIKE 'GROUP_%'
  );

