-- 087_destination_states.sql
-- The combined Hyderabad / Andhra / Telangana destination covers two states.
UPDATE locations SET state = 'Telangana & Andhra Pradesh' WHERE name = 'Hyderabad / Andhra / Telangana';
