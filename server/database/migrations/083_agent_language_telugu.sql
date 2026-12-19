-- 083_agent_language_telugu.sql
-- AI agent: WhatsApp chat can also be in Telugu. The language a transporter chose is now ta, en or te.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.
ALTER TABLE agent_transporter_prefs
  MODIFY COLUMN language ENUM('ta','en','te') NULL;
