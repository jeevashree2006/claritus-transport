-- 080_requirement_trip_charges.sql
-- Trip follow-up: the admin's tonnage check and the deductions that decide the advance and the final payment.
--  * actual_tonnes     - tonnes really loaded (the admin checks it; may be more or less than booked)
--  * tarpaulin_tonnes  - tarpaulin weight taken off the loaded tonnes
--  * loading_charge    - loading charge by vehicle type (taken off the payable)
--  * held_balance      - part of the payable kept back until delivery (paid with the final payment)
-- The advance itself is a row in requirement_payments with payment_type = 'advance'.
-- NEVER edit this file after it has been applied. Add a new numbered file instead.

CREATE TABLE IF NOT EXISTS requirement_trip_charges (
  requirement_id    INT UNSIGNED   NOT NULL,
  planned_tonnes    DECIMAL(10,2)  NOT NULL,
  actual_tonnes     DECIMAL(10,2)  NOT NULL,
  tarpaulin_tonnes  DECIMAL(6,2)   NOT NULL DEFAULT 0,
  loading_charge    DECIMAL(12,2)  NOT NULL DEFAULT 0,
  held_balance      DECIMAL(12,2)  NOT NULL DEFAULT 0,
  note              VARCHAR(300)   NULL,
  verified_by       INT UNSIGNED   NOT NULL,
  verified_at       TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (requirement_id),
  CONSTRAINT fk_trip_charges_req  FOREIGN KEY (requirement_id) REFERENCES requirements (id) ON DELETE CASCADE,
  CONSTRAINT fk_trip_charges_user FOREIGN KEY (verified_by)    REFERENCES users (id),
  CONSTRAINT chk_trip_charges_tonnes CHECK (actual_tonnes > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
