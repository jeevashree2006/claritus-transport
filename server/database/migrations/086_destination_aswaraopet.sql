-- 086_destination_aswaraopet.sql
-- Aswaraopet (Telangana) as its own destination, next to "Hyderabad / Andhra / Telangana".
INSERT IGNORE INTO locations (name, state, latitude, longitude, role) VALUES
  ('Aswaraopet', 'Telangana', 17.250000, 80.716700, 'destination');
