-- ============================================================================
-- JOIS LMS MIGRATION 001: Finance & Attendance Hardening (Additive & Safe)
-- Run manually in phpMyAdmin / MySQL Workbench AFTER taking a full backup.
-- Does NOT delete, overwrite, or reassign any existing student/invoice rows.
-- ============================================================================

-- 1. Extend invoices for academic year, term, discounts, partial payments & refunds
ALTER TABLE `invoices`
  ADD COLUMN IF NOT EXISTS `discount_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS `paid_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS `refunded_amount` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS `academic_year` VARCHAR(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `term` VARCHAR(50) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `payment_status` VARCHAR(40) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `transaction_ref` VARCHAR(120) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `notes` TEXT DEFAULT NULL;

-- Backfill paid_amount for existing Paid invoices (idempotent)
UPDATE `invoices`
SET `paid_amount` = `amount`, `payment_status` = 'Paid'
WHERE `status` = 'Paid' AND (`paid_amount` = 0 OR `paid_amount` IS NULL);

-- 2. Authoritative payments ledger with UNIQUE idempotency key
CREATE TABLE IF NOT EXISTS `payments` (
  `id` VARCHAR(255) NOT NULL,
  `invoice_id` VARCHAR(255) NOT NULL,
  `student_id` VARCHAR(255) DEFAULT NULL,
  `amount` DECIMAL(12,2) NOT NULL,
  `method` VARCHAR(50) NOT NULL DEFAULT 'Online',
  `status` VARCHAR(40) NOT NULL DEFAULT 'Succeeded',
  `transaction_ref` VARCHAR(120) DEFAULT NULL,
  `idempotency_key` VARCHAR(191) NOT NULL,
  `notes` TEXT DEFAULT NULL,
  `recorded_by` VARCHAR(255) DEFAULT NULL,
  `paid_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_payments_idempotency` (`idempotency_key`),
  KEY `idx_payments_invoice_id` (`invoice_id`),
  KEY `idx_payments_student_id` (`student_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Extend attendance_logs with session, audit metadata & update tracking
ALTER TABLE `attendance_logs`
  ADD COLUMN IF NOT EXISTS `session` VARCHAR(40) NOT NULL DEFAULT 'Full Day',
  ADD COLUMN IF NOT EXISTS `updated_by` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `reason` TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP;

-- 4. Attendance audit history (tracks every manual correction)
CREATE TABLE IF NOT EXISTS `attendance_audit_logs` (
  `id` VARCHAR(255) NOT NULL,
  `attendance_log_id` VARCHAR(255) NOT NULL,
  `student_id` VARCHAR(255) NOT NULL,
  `date` DATE NOT NULL,
  `session` VARCHAR(40) NOT NULL DEFAULT 'Full Day',
  `previous_status` VARCHAR(50) DEFAULT NULL,
  `new_status` VARCHAR(50) NOT NULL,
  `reason` TEXT DEFAULT NULL,
  `changed_by` VARCHAR(255) DEFAULT NULL,
  `changed_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_att_audit_student_date` (`student_id`, `date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Administrative audit logs (no passwords/secrets stored)
CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(255) NOT NULL,
  `actor_id` VARCHAR(255) DEFAULT NULL,
  `actor_name` VARCHAR(255) DEFAULT NULL,
  `actor_role` VARCHAR(50) DEFAULT NULL,
  `action` VARCHAR(80) NOT NULL,
  `entity_type` VARCHAR(80) NOT NULL,
  `entity_id` VARCHAR(255) DEFAULT NULL,
  `summary` TEXT NOT NULL,
  `metadata` JSON DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_entity` (`entity_type`, `entity_id`),
  KEY `idx_audit_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. School holidays / non-working days
CREATE TABLE IF NOT EXISTS `holidays` (
  `id` VARCHAR(255) NOT NULL,
  `date` DATE NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `type` VARCHAR(50) DEFAULT 'Holiday',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_holiday_date` (`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Performance indexes
CREATE INDEX `idx_invoices_student_status` ON `invoices` (`student_id`, `status`);
CREATE INDEX `idx_invoices_due_date` ON `invoices` (`due_date`);
CREATE INDEX `idx_students_parent_phone` ON `students` (`parent_phone`);
CREATE INDEX `idx_students_program` ON `students` (`program`);
CREATE INDEX `idx_attendance_logs_student_date` ON `attendance_logs` (`student_id`, `date`);
CREATE INDEX `idx_leave_requests_status` ON `leave_requests` (`status`);

-- 8. OPTIONAL: Inspect duplicates BEFORE adding UNIQUE constraint on attendance_logs!
-- SELECT date, student_id, session, COUNT(*) AS cnt, GROUP_CONCAT(id) AS ids
-- FROM `attendance_logs`
-- GROUP BY date, student_id, session
-- HAVING cnt > 1;
--
-- Once duplicate rows are manually reviewed & archived (do NOT delete blindly):
-- ALTER TABLE `attendance_logs`
--   ADD UNIQUE KEY `uniq_attendance_student_date_session` (`student_id`, `date`, `session`);

-- 9. OPTIONAL: Remove default 100.00 on students.attendance so unmarked students store NULL
ALTER TABLE `students`
  MODIFY COLUMN `attendance` DECIMAL(5,2) DEFAULT NULL;
