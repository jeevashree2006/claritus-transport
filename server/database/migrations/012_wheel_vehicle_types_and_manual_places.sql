-- 012_wheel_vehicle_types_and_manual_places.sql
-- Requirements module:
--  1. Vehicle types by number of wheels (8, 10, 12, 14, 18 wheel), the way transporters and drivers name trucks.
--     The older foot-length types stay in the table (past requirements point at them) but are hidden
--     from the form (is_active = 0).
--  2. "Other location" on the requirement form: a location not in the list is added to it, so it shows
--     next time. It has no map position, so latitude / longitude may now be empty and the distance
--     for it is entered on the form.
-- Capacities are typical payloads in tonnes; change them here or in the table if yours differ.
-- Migration numbers 010-019 are reserved for the Requirements module.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

ALTER TABLE locations
  MODIFY COLUMN latitude  DECIMAL(9,6) NULL,  -- NULL for a location added from the form (no map position yet)
  MODIFY COLUMN longitude DECIMAL(9,6) NULL,
  ADD COLUMN added_by INT UNSIGNED NULL AFTER is_active,  -- who typed it on the requirement form (NULL = master list)
  ADD CONSTRAINT fk_locations_added_by FOREIGN KEY (added_by) REFERENCES users (id) ON DELETE SET NULL;

INSERT IGNORE INTO vehicle_types (name, capacity_tonnes, sort_order) VALUES
  ('8 wheel',  12.00, 110),
  ('10 wheel', 18.00, 120),
  ('12 wheel', 25.00, 130),
  ('14 wheel', 30.00, 140),
  ('18 wheel', 36.00, 150);

UPDATE vehicle_types SET is_active = 0
 WHERE name NOT IN ('8 wheel', '10 wheel', '12 wheel', '14 wheel', '18 wheel');
