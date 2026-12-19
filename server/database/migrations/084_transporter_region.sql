-- 084_transporter_region.sql
-- Transporters: the region they work from (KDR/MVM, CBE, PDY, TNJ, BLR, HYD ...).
-- Optional, free text; searchable and filterable.
ALTER TABLE transporters
  ADD COLUMN region VARCHAR(40) NULL AFTER city,
  ADD KEY idx_transporters_region (region);
