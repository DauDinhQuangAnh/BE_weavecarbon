-- Keep native units and the source references that the original invoice/import tables lack.
ALTER TABLE electricity_invoices ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS provider text;
ALTER TABLE fuel_invoices ADD COLUMN IF NOT EXISTS facility_name text,
  ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS source_quantity numeric,
  ADD COLUMN IF NOT EXISTS source_unit text,
  ADD COLUMN IF NOT EXISTS source_factor numeric,
  ADD COLUMN IF NOT EXISTS source_fuel text;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS material_supplied text;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS departure_date date;
-- NULL means a legacy job with no proof of writes. Never replay those automatically.
ALTER TABLE smart_import_jobs ADD COLUMN IF NOT EXISTS written_ids uuid[];
ALTER TABLE ai_report_schedules ADD COLUMN IF NOT EXISTS last_error text;
