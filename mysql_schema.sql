-- ============================================================
-- EDUNEXUS MYSQL DATABASE SCHEMA
-- Remote MySQL Database: u546576758_joisschools @ lyfee.in
-- Compatible with MySQL 5.7+ / MySQL 8.0+ / phpMyAdmin / MariaDB
-- ============================================================

SET FOREIGN_KEY_CHECKS = 0;

-- 1. Students Table
CREATE TABLE IF NOT EXISTS `students` (
  `id` VARCHAR(255) NOT NULL,
  `first_name` VARCHAR(255) NOT NULL,
  `middle_name` VARCHAR(255) DEFAULT NULL,
  `last_name` VARCHAR(255) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `dob` DATE DEFAULT NULL,
  `blood_group` VARCHAR(50) DEFAULT NULL,
  `mother_name` VARCHAR(255) DEFAULT NULL,
  `mother_email` VARCHAR(255) DEFAULT NULL,
  `father_name` VARCHAR(255) DEFAULT NULL,
  `father_email` VARCHAR(255) DEFAULT NULL,
  `program` VARCHAR(255) DEFAULT NULL,
  `date_of_joining` DATE DEFAULT NULL,
  `offer` VARCHAR(100) DEFAULT 'Regular',
  `emergency_contact` JSON DEFAULT NULL,
  `attendance` DECIMAL(5,2) DEFAULT 100.00,
  `fees_status` VARCHAR(50) DEFAULT 'Pending',
  `bus_route` VARCHAR(255) DEFAULT 'Self Pickup',
  `image` LONGTEXT DEFAULT NULL,
  `parent_id` VARCHAR(255) DEFAULT NULL,
  `parent_phone` VARCHAR(50) NOT NULL,
  `parent_email` VARCHAR(255) DEFAULT NULL,
  `address` TEXT DEFAULT NULL,
  `gender` VARCHAR(50) DEFAULT NULL,
  `password` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Staff Table
CREATE TABLE IF NOT EXISTS `staff` (
  `id` VARCHAR(255) NOT NULL,
  `first_name` VARCHAR(255) NOT NULL,
  `middle_name` VARCHAR(255) DEFAULT NULL,
  `last_name` VARCHAR(255) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `phone` VARCHAR(50) NOT NULL,
  `aadhaar_number` VARCHAR(100) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `date_of_joining` DATE DEFAULT NULL,
  `class_assigned` VARCHAR(255) DEFAULT NULL,
  `marital_status` VARCHAR(50) DEFAULT NULL,
  `gender` VARCHAR(50) DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Active',
  `role` VARCHAR(100) NOT NULL,
  `image` LONGTEXT DEFAULT NULL,
  `signature` LONGTEXT DEFAULT NULL,
  `emergency_contact` JSON DEFAULT NULL,
  `salary_details` JSON DEFAULT NULL,
  `password` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ALTER statements for existing tables:
-- RUN THESE IF YOUR TABLES ALREADY EXIST:
-- ALTER TABLE `staff` ADD COLUMN `gender` VARCHAR(50) DEFAULT NULL;
-- ALTER TABLE `students` ADD COLUMN `gender` VARCHAR(50) DEFAULT NULL;

-- 3. Invoices Table
CREATE TABLE IF NOT EXISTS `invoices` (
  `id` VARCHAR(255) NOT NULL,
  `student_id` VARCHAR(255) DEFAULT NULL,
  `student_name` VARCHAR(255) NOT NULL,
  `amount` DECIMAL(10,2) NOT NULL,
  `breakdown` JSON DEFAULT NULL,
  `due_date` DATE DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Pending',
  `type` VARCHAR(100) NOT NULL,
  `payment_method` VARCHAR(100) DEFAULT NULL,
  `paid_at` DATETIME DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_invoices_student` FOREIGN KEY (`student_id`) REFERENCES `students` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Leave Requests Table
CREATE TABLE IF NOT EXISTS `leave_requests` (
  `id` VARCHAR(255) NOT NULL,
  `student_id` VARCHAR(255) DEFAULT NULL,
  `student_name` VARCHAR(255) DEFAULT NULL,
  `staff_id` VARCHAR(255) DEFAULT NULL,
  `staff_name` VARCHAR(255) DEFAULT NULL,
  `parent_id` VARCHAR(255) DEFAULT NULL,
  `start_date` DATE DEFAULT NULL,
  `end_date` DATE DEFAULT NULL,
  `reason` TEXT DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Pending',
  `request_date` DATE DEFAULT NULL,
  `type` VARCHAR(50) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Notices Table
CREATE TABLE IF NOT EXISTS `notices` (
  `id` VARCHAR(255) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `content` TEXT DEFAULT NULL,
  `priority` VARCHAR(50) DEFAULT 'Low',
  `target_group` VARCHAR(100) DEFAULT 'All',
  `sender` VARCHAR(255) DEFAULT NULL,
  `date` DATE DEFAULT NULL,
  `attachments` JSON DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Chats Table
CREATE TABLE IF NOT EXISTS `chats` (
  `id` VARCHAR(255) NOT NULL,
  `sender_id` VARCHAR(255) DEFAULT NULL,
  `receiver_id` VARCHAR(255) DEFAULT NULL,
  `sender_name` VARCHAR(255) DEFAULT NULL,
  `sender_role` VARCHAR(100) DEFAULT NULL,
  `text` TEXT DEFAULT NULL,
  `timestamp` VARCHAR(255) DEFAULT NULL,
  `is_read` TINYINT(1) DEFAULT 0,
  `type` VARCHAR(50) DEFAULT NULL,
  `role` VARCHAR(50) DEFAULT NULL,
  `attachments` JSON DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Certificates Table
CREATE TABLE IF NOT EXISTS `certificates` (
  `id` VARCHAR(255) NOT NULL,
  `type` VARCHAR(100) NOT NULL,
  `student_name` VARCHAR(255) NOT NULL,
  `student_id` VARCHAR(255) NOT NULL,
  `request_date` DATE DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Pending',
  `reason` TEXT DEFAULT NULL,
  `issue_date` DATE DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Attendance Records Table
CREATE TABLE IF NOT EXISTS `attendance_records` (
  `id` VARCHAR(255) NOT NULL,
  `date` DATE NOT NULL,
  `present` INT DEFAULT 0,
  `absent` INT DEFAULT 0,
  `late` INT DEFAULT 0,
  `status` VARCHAR(50) DEFAULT 'Pending',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Attendance Logs Table
CREATE TABLE IF NOT EXISTS `attendance_logs` (
  `id` VARCHAR(255) NOT NULL,
  `date` DATE NOT NULL,
  `student_id` VARCHAR(255) NOT NULL,
  `status` VARCHAR(50) NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Announcements Table
CREATE TABLE IF NOT EXISTS `announcements` (
  `id` VARCHAR(255) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `message` TEXT DEFAULT NULL,
  `created_by` VARCHAR(255) DEFAULT NULL,
  `role` VARCHAR(100) DEFAULT NULL,
  `class_id` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `attachments` JSON DEFAULT NULL,
  `is_pinned` TINYINT(1) DEFAULT 0,
  `read_by` JSON DEFAULT NULL,
  `likes` JSON DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Homework Table
CREATE TABLE IF NOT EXISTS `homework` (
  `id` VARCHAR(255) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `description` TEXT DEFAULT NULL,
  `program` VARCHAR(255) DEFAULT NULL,
  `student_id` VARCHAR(255) DEFAULT NULL,
  `due_date` DATE DEFAULT NULL,
  `assigned_by` VARCHAR(255) DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Ongoing',
  `attachments` JSON DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Timetable / Weekly Calendar Table
CREATE TABLE IF NOT EXISTS `timetable` (
  `id` VARCHAR(255) NOT NULL,
  `day_of_week` VARCHAR(30) DEFAULT 'Monday',
  `time` VARCHAR(100) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `desc` TEXT DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Upcoming',
  `program` VARCHAR(100) DEFAULT 'All',
  `room` VARCHAR(100) DEFAULT NULL,
  `teacher_name` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Optional migrations for existing timetable tables:
-- ALTER TABLE `timetable` ADD COLUMN `day_of_week` VARCHAR(30) DEFAULT 'Monday';
-- ALTER TABLE `timetable` ADD COLUMN `room` VARCHAR(100) DEFAULT NULL;
-- ALTER TABLE `timetable` ADD COLUMN `teacher_name` VARCHAR(255) DEFAULT NULL;

-- 13. Assessment Results Table
CREATE TABLE IF NOT EXISTS `results` (
  `id` VARCHAR(255) NOT NULL,
  `student_id` VARCHAR(255) NOT NULL,
  `student_name` VARCHAR(255) NOT NULL,
  `program` VARCHAR(100) NOT NULL,
  `term` VARCHAR(50) NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `score` DECIMAL(6,2) DEFAULT 0,
  `max_score` DECIMAL(6,2) DEFAULT 100,
  `grade` VARCHAR(20) DEFAULT NULL,
  `remarks` TEXT DEFAULT NULL,
  `recorded_at` VARCHAR(100) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. Bus Routes Table
CREATE TABLE IF NOT EXISTS `buses` (
  `id` VARCHAR(255) NOT NULL,
  `route` VARCHAR(255) NOT NULL,
  `driver` VARCHAR(255) NOT NULL,
  `driver_phone` VARCHAR(50) DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'Moving',
  `speed` INT DEFAULT 0,
  `next_stop` VARCHAR(255) DEFAULT NULL,
  `progress` INT DEFAULT 0,
  `stops` JSON DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. Cameras Table
CREATE TABLE IF NOT EXISTS `cameras` (
  `id` VARCHAR(255) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `location` VARCHAR(255) DEFAULT NULL,
  `stream_url` TEXT NOT NULL,
  `status` VARCHAR(50) DEFAULT 'Online',
  `type` VARCHAR(50) DEFAULT 'Indoor',
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. Role Feature Permissions Table
CREATE TABLE IF NOT EXISTS `role_permissions` (
  `role` VARCHAR(100) NOT NULL,
  `views` JSON NOT NULL,
  `updated_by` VARCHAR(255) DEFAULT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`role`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 17. Notification Events Table
CREATE TABLE IF NOT EXISTS `notification_events` (
  `id` VARCHAR(255) NOT NULL,
  `fingerprint` VARCHAR(255) NOT NULL,
  `payload` JSON NOT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 18. Web Push Subscriptions Table
CREATE TABLE IF NOT EXISTS `push_subscriptions` (
  `id` VARCHAR(255) NOT NULL,
  `endpoint` TEXT NOT NULL,
  `endpoint_hash` VARCHAR(64) NOT NULL,
  `user_id` VARCHAR(255) NOT NULL,
  `parent_id` VARCHAR(255) DEFAULT NULL,
  `role` VARCHAR(100) NOT NULL,
  `phone` VARCHAR(50) DEFAULT NULL,
  `class_assigned` VARCHAR(255) DEFAULT NULL,
  `program` VARCHAR(255) DEFAULT NULL,
  `p256dh` TEXT NOT NULL,
  `auth` TEXT NOT NULL,
  `user_agent` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_endpoint_hash` (`endpoint_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 19. Web Push VAPID Config Table
CREATE TABLE IF NOT EXISTS `push_config` (
  `id` VARCHAR(64) NOT NULL,
  `public_key` TEXT NOT NULL,
  `private_key` TEXT NOT NULL,
  `subject` VARCHAR(255) NOT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 20. In-App Notification Read Tracking Table
CREATE TABLE IF NOT EXISTS `notification_reads` (
  `id` VARCHAR(255) NOT NULL,
  `user_id` VARCHAR(255) NOT NULL,
  `fingerprint` VARCHAR(255) NOT NULL,
  `read_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_user_fp` (`user_id`, `fingerprint`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 21. System Auth/App Metadata Table
CREATE TABLE IF NOT EXISTS `app_meta` (
  `meta_key` VARCHAR(100) NOT NULL,
  `meta_value` VARCHAR(255) NOT NULL,
  `updated_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`meta_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;