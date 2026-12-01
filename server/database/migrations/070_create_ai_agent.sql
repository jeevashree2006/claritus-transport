-- 070_create_ai_agent.sql
-- AI agent module (server/src/modules/agent): after a requirement is created the agent picks
-- transporters from past trips, sends them the enquiry on WhatsApp, reads their replies (quotes),
-- sends reminders when nobody answers, and after the admin approves a rate it asks the chosen
-- transporter for the vehicle and driver details on WhatsApp.
-- New tables only; no existing table is changed. Migration numbers 070-079 are reserved for this module.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

-- ---------------------------------------------------------------------------
-- One row per requirement the agent has looked at
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_runs (
  requirement_id  INT UNSIGNED  NOT NULL,
  status          ENUM('skipped','enquiry_sent','manual','no_transporter','failed') NOT NULL,
  basis           ENUM('route','frequent','mixed','none') NULL,  -- how the transporters were chosen
  note            VARCHAR(300)  NULL,
  created_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (requirement_id),
  CONSTRAINT fk_agent_run_req FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Requirements that existed before the agent was installed are left to the manual flow.
INSERT IGNORE INTO agent_runs (requirement_id, status, note)
  SELECT id, 'skipped', 'Created before the AI agent was installed' FROM requirements;

-- ---------------------------------------------------------------------------
-- One conversation per requirement, transporter and purpose
--   purpose 'quote'        = enquiry sent, waiting for a rate
--   purpose 'trip_details' = rate approved, waiting for vehicle and driver details
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_contacts (
  id                 INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  requirement_id     INT UNSIGNED   NOT NULL,
  transporter_id     INT UNSIGNED   NOT NULL,
  purpose            ENUM('quote','trip_details') NOT NULL,
  pick_order         TINYINT UNSIGNED NULL,
  reason             VARCHAR(255)   NULL,          -- why the agent picked this transporter
  status             ENUM('waiting','replied','declined','closed') NOT NULL DEFAULT 'waiting',
  reminders_sent     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  last_asked_at      DATETIME       NULL,          -- last enquiry / reminder / follow-up sent
  replied_at         DATETIME       NULL,
  reply_text         TEXT           NULL,          -- everything the transporter wrote, in order
  reply_summary      VARCHAR(300)   NULL,          -- what the agent understood
  quote_amount       DECIMAL(12,2)  NULL,
  vehicle_available  TINYINT(1)     NULL,
  vehicle_no         VARCHAR(15)    NULL,
  driver_name        VARCHAR(120)   NULL,
  driver_mobile      VARCHAR(10)    NULL,
  reporting_at       DATETIME       NULL,
  created_at         TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_agent_contact (requirement_id, transporter_id, purpose),
  KEY idx_agent_contact_trans (transporter_id, status),
  CONSTRAINT fk_agent_contact_req   FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_contact_trans FOREIGN KEY (transporter_id) REFERENCES transporters (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- Every WhatsApp message in and out. Outgoing rows are also the send queue (with retries).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_messages (
  id               INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  contact_id       INT UNSIGNED  NULL,
  requirement_id   INT UNSIGNED  NULL,
  transporter_id   INT UNSIGNED  NULL,
  direction        ENUM('out','in') NOT NULL,
  kind             VARCHAR(20)   NOT NULL,         -- enquiry, reminder, trip_request, follow_up, reply
  phone            VARCHAR(20)   NOT NULL,
  body             TEXT          NOT NULL,
  template_params  JSON          NULL,             -- body variables when sent as an approved template
  status           ENUM('queued','sending','sent','delivered','read','failed','received') NOT NULL,
  attempts         TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at  DATETIME      NULL,
  last_error       VARCHAR(300)  NULL,
  wa_message_id    VARCHAR(128)  NULL,
  test_mode        TINYINT(1)    NOT NULL DEFAULT 0,
  created_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status_at        DATETIME      NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_agent_msg_wa (wa_message_id),
  KEY idx_agent_msg_queue (direction, status, next_attempt_at),
  KEY idx_agent_msg_contact (contact_id),
  KEY idx_agent_msg_req (requirement_id),
  CONSTRAINT fk_agent_msg_contact FOREIGN KEY (contact_id)     REFERENCES agent_contacts (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_msg_req     FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_msg_trans   FOREIGN KEY (transporter_id) REFERENCES transporters (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
