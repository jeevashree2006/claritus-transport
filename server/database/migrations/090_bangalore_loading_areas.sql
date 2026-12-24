-- 090_bangalore_loading_areas.sql
-- Bangalore loads are picked up in three areas, so the loading list names the area instead of the city.
-- All three belong to the same transporter region. "Bangalore (BLR)" is kept for earlier requirements.
INSERT IGNORE INTO locations (name, state, latitude, longitude, role, region) VALUES
  ('Electronic City (BLR)', 'Karnataka', 12.845200, 77.660200, 'loading', 'BLR-1/2/3'),
  ('Hoskote (BLR)',         'Karnataka', 13.070700, 77.798200, 'loading', 'BLR-1/2/3'),
  ('Nelamangala (BLR)',     'Karnataka', 13.097700, 77.393800, 'loading', 'BLR-1/2/3');

UPDATE locations SET role = 'other' WHERE name = 'Bangalore (BLR)';
