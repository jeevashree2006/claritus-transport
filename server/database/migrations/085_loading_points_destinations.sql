-- 085_loading_points_destinations.sql
-- Where the enquiry goes is decided by the route, not by history:
--  * locations.role      'loading'     = where the load is picked up (the From list on the requirement form)
--                        'destination' = where it is unloaded (the To list)
--                        'other'       = places from earlier requirements, kept but hidden from both lists
--  * locations.region    the transporter region that works from a loading point (transporters.region)
--  * transporter_destinations   which destinations each transporter serves
-- A requirement from a loading point to a destination is sent only to active transporters of that
-- region who serve that destination.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

ALTER TABLE locations
  ADD COLUMN role   ENUM('other','loading','destination') NOT NULL DEFAULT 'other' AFTER state,
  ADD COLUMN region VARCHAR(40) NULL AFTER role,
  ADD KEY idx_locations_role (role);

CREATE TABLE IF NOT EXISTS transporter_destinations (
  transporter_id INT UNSIGNED NOT NULL,
  location_id    INT UNSIGNED NOT NULL,
  PRIMARY KEY (transporter_id, location_id),
  KEY idx_transporter_destinations_location (location_id),
  CONSTRAINT fk_transporter_dest_transporter FOREIGN KEY (transporter_id) REFERENCES transporters (id) ON DELETE CASCADE,
  CONSTRAINT fk_transporter_dest_location    FOREIGN KEY (location_id)    REFERENCES locations (id)    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO locations (name, state, latitude, longitude, role, region) VALUES
  ('Kundrathur (KDR)',   'Tamil Nadu', 12.998000, 80.125000, 'loading', 'KDR/MVM'),
  ('Madhavaram (MVM)',   'Tamil Nadu', 13.148700, 80.230600, 'loading', 'KDR/MVM'),
  ('Coimbatore (CBE)',   'Tamil Nadu', 11.016800, 76.955800, 'loading', 'CBE'),
  ('Pondicherry (PDY)',  'Puducherry', 11.941600, 79.808300, 'loading', 'PDY'),
  ('Thanjavur (TNJ)',    'Tamil Nadu', 10.787000, 79.137800, 'loading', 'TNJ'),
  ('Bangalore (BLR)',    'Karnataka',  12.971600, 77.594600, 'loading', 'BLR-1/2/3'),
  ('Hyderabad (HYD)',    'Telangana',  17.385000, 78.486700, 'loading', 'HYD');

INSERT IGNORE INTO locations (name, state, latitude, longitude, role) VALUES
  ('Salem',            'Tamil Nadu', 11.664300, 78.146000, 'destination'),
  ('Sathyamangalam',   'Tamil Nadu', 11.505300, 77.238100, 'destination'),
  ('Sivakasi',         'Tamil Nadu',  9.453300, 77.797900, 'destination'),
  ('Mettupalayam',     'Tamil Nadu', 11.299000, 76.936600, 'destination'),
  ('Madathukulam',     'Tamil Nadu', 10.483300, 77.200000, 'destination'),
  ('Pochampalli',      'Tamil Nadu', 12.350000, 78.366700, 'destination'),
  ('Hyderabad / Andhra / Telangana', 'Telangana', 17.385000, 78.486700, 'destination');

UPDATE locations SET role = 'destination' WHERE name IN ('Chennai', 'Hosur', 'Bengaluru');
