-- 088_daily_reports.sql
-- The daily requirements report (PDF) sent on WhatsApp to the MD: one row per day and number, so a restart
-- or a second server never sends the same day's report twice, and a failed one can be tried again.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

CREATE TABLE IF NOT EXISTS daily_reports (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT,
  report_date       DATE         NOT NULL,
  phone             VARCHAR(20)  NOT NULL,
  status            ENUM('sending','retry','sent','delivered','read','failed') NOT NULL DEFAULT 'sending',
  attempts          TINYINT UNSIGNED NOT NULL DEFAULT 1,
  requirement_count INT UNSIGNED NOT NULL DEFAULT 0,
  wa_message_id     VARCHAR(128) NULL,
  last_error        VARCHAR(300) NULL,
  status_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_daily_reports_day_phone (report_date, phone),
  KEY idx_daily_reports_wa (wa_message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
