-- The transporter now sends the truck type ("12 wheel") together with the rate, truck number and driver mobile.
ALTER TABLE agent_contacts
  ADD COLUMN vehicle_type VARCHAR(40) NULL AFTER vehicle_no;
