-- 081_trip_charges_tarpaulin_percent.sql
-- Tarpaulin is 2% of the freight, not a tonnage: the column now holds a percentage.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.
ALTER TABLE requirement_trip_charges
  CHANGE COLUMN tarpaulin_tonnes tarpaulin_percent DECIMAL(6,2) NOT NULL DEFAULT 0;
