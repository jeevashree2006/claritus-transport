-- 091_destinations_tirunelveli_kerala.sql
-- Two more destinations. "Kerala" is the whole state; its map point (Kochi) only gives an approximate distance.
INSERT IGNORE INTO locations (name, state, latitude, longitude, role) VALUES
  ('Tirunelveli', 'Tamil Nadu',  8.713900, 77.756700, 'destination'),
  ('Kerala',      NULL,          9.931200, 76.267300, 'destination');

UPDATE locations SET role = 'destination' WHERE name IN ('Tirunelveli', 'Kerala');
