-- ============================================================================
-- JOIS LMS MIGRATION 001 ROLLBACK
-- Safely reverses schema additions without deleting core school tables.
-- ============================================================================

DROP TABLE IF EXISTS `payments`;
DROP TABLE IF EXISTS `attendance_audit_logs`;
DROP TABLE IF EXISTS `audit_logs`;
DROP TABLE IF EXISTS `holidays`;

ALTER TABLE `invoices`
  DROP COLUMN IF EXISTS `discount_amount`,
  DROP COLUMN IF EXISTS `paid_amount`,
  DROP COLUMN IF EXISTS `refunded_amount`,
  DROP COLUMN IF EXISTS `academic_year`,
  DROP COLUMN IF EXISTS `term`,
  DROP COLUMN IF EXISTS `payment_status`,
  DROP COLUMN IF EXISTS `transaction_ref`,
  DROP COLUMN IF EXISTS `notes`;

ALTER TABLE `attendance_logs`
  DROP COLUMN IF EXISTS `session`,
  DROP COLUMN IF EXISTS `updated_by`,
  DROP COLUMN IF EXISTS `reason`,
  DROP COLUMN IF EXISTS `updated_at`;

ALTER TABLE `students`
  MODIFY COLUMN `attendance` DECIMAL(5,2) DEFAULT 100.00;
