-- 071_create_agent_documents.sql
-- AI agent module: delivery documents (POD / signed received copy) uploaded on the Delivery step.
-- The AI agent reads each document and checks it against the requirement, booking and approval details;
-- the admin then verifies or rejects it by hand.
-- New table only; no existing table is changed. Migration numbers 070-079 are reserved for this module.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

CREATE TABLE IF NOT EXISTS agent_documents (
  id               INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  requirement_id   INT UNSIGNED  NOT NULL,
  kind             VARCHAR(20)   NOT NULL DEFAULT 'pod',
  file_name        VARCHAR(200)  NOT NULL,
  mime_type        VARCHAR(80)   NOT NULL,
  size_bytes       INT UNSIGNED  NOT NULL,
  content          MEDIUMBLOB    NOT NULL,          -- stored in the database so every developer sees it (max 16 MB)
  uploaded_by      INT UNSIGNED  NOT NULL,
  uploaded_at      TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  -- AI check against the requirement details
  ai_status        ENUM('pending','checking','done','failed','skipped') NOT NULL DEFAULT 'pending',
  ai_verdict       ENUM('match','mismatch','unclear') NULL,
  ai_result        JSON          NULL,              -- extracted fields + one check per detail
  ai_error         VARCHAR(300)  NULL,
  ai_model         VARCHAR(120)  NULL,
  ai_checked_at    DATETIME      NULL,

  -- manual check by the admin
  review_status    ENUM('pending','verified','rejected') NOT NULL DEFAULT 'pending',
  review_note      VARCHAR(300)  NULL,
  reviewed_by      INT UNSIGNED  NULL,
  reviewed_at      DATETIME      NULL,

  PRIMARY KEY (id),
  KEY idx_agent_doc_req (requirement_id, uploaded_at),
  KEY idx_agent_doc_ai (ai_status),
  CONSTRAINT fk_agent_doc_req      FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_doc_uploader FOREIGN KEY (uploaded_by)    REFERENCES users (id),
  CONSTRAINT fk_agent_doc_reviewer FOREIGN KEY (reviewed_by)    REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
