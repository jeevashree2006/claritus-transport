-- 072_agent_whatsapp_pod_and_final_approval.sql
-- AI agent module:
--  1. Delivery documents can also arrive on WhatsApp (the transporter sends the POD photo/PDF):
--     agent_documents gets the source, the transporter who sent it, the caption and the WhatsApp media id.
--  2. Final approval before payment: the admin approves the settlement with the transporter's details
--     (from the Transporters page) and the verified POD; a snapshot of what was approved is stored.
-- Only the AI agent's own tables change. Migration numbers 070-079 are reserved for this module.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

ALTER TABLE agent_documents
  MODIFY COLUMN uploaded_by INT UNSIGNED NULL,                     -- NULL when the transporter sent it on WhatsApp
  ADD COLUMN source        ENUM('upload','whatsapp') NOT NULL DEFAULT 'upload' AFTER kind,
  ADD COLUMN transporter_id INT UNSIGNED NULL AFTER source,         -- who sent it on WhatsApp
  ADD COLUMN caption       VARCHAR(500)  NULL AFTER transporter_id,  -- text sent with the file
  ADD COLUMN wa_media_id   VARCHAR(128)  NULL AFTER caption,
  ADD UNIQUE KEY uq_agent_doc_media (wa_media_id),
  ADD CONSTRAINT fk_agent_doc_trans FOREIGN KEY (transporter_id) REFERENCES transporters (id);

-- One final approval per requirement, given at the Payment step before the payment is recorded.
CREATE TABLE IF NOT EXISTS agent_final_approvals (
  requirement_id       INT UNSIGNED   NOT NULL,
  transporter_id       INT UNSIGNED   NOT NULL,
  document_id          INT UNSIGNED   NULL,             -- the verified POD
  pod_number           VARCHAR(40)    NULL,
  approved_rate        DECIMAL(12,2)  NOT NULL,
  deduction            DECIMAL(12,2)  NOT NULL DEFAULT 0,
  payable              DECIMAL(12,2)  NOT NULL,
  transporter_snapshot JSON           NOT NULL,         -- name, contact, address, bank details as approved
  note                 VARCHAR(300)   NULL,
  approved_by          INT UNSIGNED   NOT NULL,
  approved_at          TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (requirement_id),
  CONSTRAINT fk_agent_final_req   FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE,
  CONSTRAINT fk_agent_final_trans FOREIGN KEY (transporter_id) REFERENCES transporters (id),
  CONSTRAINT fk_agent_final_doc   FOREIGN KEY (document_id)    REFERENCES agent_documents (id) ON DELETE SET NULL,
  CONSTRAINT fk_agent_final_user  FOREIGN KEY (approved_by)    REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
