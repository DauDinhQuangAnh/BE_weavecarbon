-- Wave C: Smart Excel/CSV Import Jobs & Staged OCR Document Intake Drafts

CREATE TABLE IF NOT EXISTS ocr_intake_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by UUID NULL,
  document_type VARCHAR(32) NOT NULL
    CHECK (document_type IN ('electricity_invoice', 'fuel_invoice', 'packing_list')),
  filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  extracted_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence_score NUMERIC(4, 2) NOT NULL DEFAULT 0.85,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'promoted', 'discarded')),
  reviewed_by_name VARCHAR(160) NULL,
  promoted_target_table VARCHAR(64) NULL,
  promoted_record_id UUID NULL,
  promoted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ocr_intake_drafts_company
  ON ocr_intake_drafts (company_id, status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ocr_intake_drafts_dedupe
  ON ocr_intake_drafts (company_id, file_sha256)
  WHERE status <> 'discarded';

CREATE TABLE IF NOT EXISTS smart_import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by UUID NULL,
  domain VARCHAR(48) NOT NULL
    CHECK (domain IN ('electricity_invoices', 'fuel_invoices', 'corporate_ghg_activity', 'suppliers', 'shipments')),
  filename VARCHAR(255) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'validated'
    CHECK (status IN ('validated', 'committed', 'failed')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  parsed_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  row_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  idempotency_key VARCHAR(120) NULL,
  committed_count INTEGER NOT NULL DEFAULT 0,
  committed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_smart_import_jobs_company
  ON smart_import_jobs (company_id, created_at DESC);
