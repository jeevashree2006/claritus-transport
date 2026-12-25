-- 089_agent_calls.sql
-- Automated reminder calls (FRD FR-TR-130 to FR-TR-193): when a transporter doesn't answer a load enquiry on
-- WhatsApp, the system phones them. New tables only; no existing table or row is changed.
--  1. agent_call_permissions: who has agreed to be called, and who is in the pilot. No row = never called.
--  2. agent_calls: every call, with its language, result and duration (no audio is recorded).
--  3. agent_call_loads: the enquiries a call covers. The unique key stops the same attempt being placed twice.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

CREATE TABLE IF NOT EXISTS agent_call_permissions (
  transporter_id  INT UNSIGNED  NOT NULL,
  allowed         TINYINT(1)    NOT NULL DEFAULT 0,
  pilot           TINYINT(1)    NOT NULL DEFAULT 0,
  note            VARCHAR(300)  NULL,             -- how they agreed, or why calls stopped
  changed_by      INT UNSIGNED  NULL,             -- NULL = the transporter pressed the "stop" key
  changed_at      DATETIME      NOT NULL,
  PRIMARY KEY (transporter_id),
  CONSTRAINT fk_agent_call_perm_trans FOREIGN KEY (transporter_id) REFERENCES transporters (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_call_perm_user  FOREIGN KEY (changed_by)     REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_calls (
  id                INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  transporter_id    INT UNSIGNED  NOT NULL,
  phone             VARCHAR(20)   NOT NULL,
  status            ENUM('queued','placed','answered','not_answered','busy','failed','cancelled') NOT NULL DEFAULT 'queued',
  language          ENUM('ta','en','te') NULL,    -- NULL until it is known
  language_asked    TINYINT UNSIGNED NOT NULL DEFAULT 0, -- how many times "press 1, 2 or 3" was played
  message_text      TEXT          NULL,           -- what was spoken
  key_pressed       VARCHAR(10)   NULL,           -- every key pressed, in order
  note              VARCHAR(300)  NULL,           -- why it was cancelled or failed, missing spoken names
  provider          VARCHAR(20)   NOT NULL,
  provider_call_id  VARCHAR(128)  NULL,
  test_mode         TINYINT(1)    NOT NULL DEFAULT 1,
  duration_seconds  INT UNSIGNED  NULL,
  placed_at         DATETIME      NULL,
  answered_at       DATETIME      NULL,
  ended_at          DATETIME      NULL,
  followed_up_at    DATETIME      NULL,           -- the WhatsApp enquiry after an answered call was dealt with
  created_at        TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_agent_call_provider (provider, provider_call_id),
  KEY idx_agent_call_status (status, created_at),
  KEY idx_agent_call_trans (transporter_id, status),
  CONSTRAINT fk_agent_call_trans FOREIGN KEY (transporter_id) REFERENCES transporters (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_call_loads (
  call_id         INT UNSIGNED     NOT NULL,
  contact_id      INT UNSIGNED     NOT NULL,
  requirement_id  INT UNSIGNED     NOT NULL,
  attempt         TINYINT UNSIGNED NOT NULL,
  dropped         TINYINT(1)       NOT NULL DEFAULT 0, -- no longer needed when the call was about to be placed
  PRIMARY KEY (call_id, contact_id),
  UNIQUE KEY uq_agent_call_attempt (contact_id, attempt),
  KEY idx_agent_call_load_req (requirement_id),
  CONSTRAINT fk_agent_call_load_call    FOREIGN KEY (call_id)        REFERENCES agent_calls (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_call_load_contact FOREIGN KEY (contact_id)     REFERENCES agent_contacts (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_call_load_req     FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
