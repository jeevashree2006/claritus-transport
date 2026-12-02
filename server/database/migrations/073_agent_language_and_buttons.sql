-- 073_agent_language_and_buttons.sql
-- AI agent module: WhatsApp chat in the transporter's language, with buttons under the messages.
--  1. agent_transporter_prefs: the language each transporter chose (Tamil or English), asked once.
--  2. agent_messages.lang / .interactive: the language of each message and the buttons or list sent with it,
--     so a tap can be matched to the message it answers.
--  3. agent_contacts.step: where a conversation is (language, rate, vehicle, driver, time, confirm, ...).
-- Only the AI agent's own tables change. Migration numbers 070-079 are reserved for this module.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

CREATE TABLE IF NOT EXISTS agent_transporter_prefs (
  transporter_id  INT UNSIGNED  NOT NULL,
  language        ENUM('ta','en') NULL,          -- NULL = asked, not answered yet
  asked_at        DATETIME      NULL,
  chosen_at       DATETIME      NULL,
  PRIMARY KEY (transporter_id),
  CONSTRAINT fk_agent_pref_trans FOREIGN KEY (transporter_id) REFERENCES transporters (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE agent_messages
  ADD COLUMN lang        CHAR(2) NULL AFTER kind,          -- ta | en (NULL = bilingual or older message)
  ADD COLUMN interactive JSON    NULL AFTER template_params; -- { buttons: [{id,title}] } or { list: { button, rows: [{id,title,description}] } }

ALTER TABLE agent_contacts
  ADD COLUMN step VARCHAR(20) NULL AFTER status;           -- next thing the agent is waiting for in this conversation
