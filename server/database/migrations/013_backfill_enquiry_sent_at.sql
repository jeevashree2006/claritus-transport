-- 013_backfill_enquiry_sent_at.sql
-- Fills in requirement_enquiry_recipients.sent_at where it is missing. On the shared database the
-- column had become optional, so enquiries saved since then had no send time and the Success rate
-- page could not work out reply times. Uses the time the enquiry was recorded in the requirement
-- history, or the requirement's creation time when there is no history entry.
-- The code now always saves sent_at. The column itself is not changed.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

UPDATE requirement_enquiry_recipients er
  JOIN requirements r ON r.id = er.requirement_id
  LEFT JOIN (
    SELECT requirement_id, MIN(created_at) AS sent_at
      FROM requirement_history
     WHERE action = 'enquiry_sent'
     GROUP BY requirement_id
  ) h ON h.requirement_id = er.requirement_id
   SET er.sent_at = COALESCE(h.sent_at, r.created_at)
 WHERE er.sent_at IS NULL;
