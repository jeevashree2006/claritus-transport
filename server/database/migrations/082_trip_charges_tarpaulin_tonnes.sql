-- 082_trip_charges_tarpaulin_tonnes.sql
-- Tarpaulin is 0.2 tonne taken off the loaded tonnes (only the remaining tonnes are paid), so the
-- column holds tonnes again. Rows saved while it held a percentage are converted to the new rule.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.
ALTER TABLE requirement_trip_charges
  CHANGE COLUMN tarpaulin_percent tarpaulin_tonnes DECIMAL(6,2) NOT NULL DEFAULT 0;
UPDATE requirement_trip_charges SET tarpaulin_tonnes = 0.2;
