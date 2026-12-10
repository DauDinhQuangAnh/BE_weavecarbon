-- Wave C: Supplier Magic-Link Portal (No-Login Scope 3 Collection with Human-in-the-Loop Approval)

CREATE TABLE IF NOT EXISTS supplier_portal_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by UUID NULL,
  supplier_name VARCHAR(200) NOT NULL,
  supplier_email VARCHAR(200) NULL,
  material_supplied VARCHAR(200) NULL,
  reporting_period VARCHAR(32) NOT NULL DEFAULT '2026',
  token_sha256 CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  used_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_portal_tokens_company
  ON supplier_portal_tokens (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS supplier_portal_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id UUID NOT NULL REFERENCES supplier_portal_tokens(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  supplier_name VARCHAR(200) NOT NULL,
  material_supplied VARCHAR(200) NULL,
  reporting_period VARCHAR(32) NOT NULL,
  submitted_by_name VARCHAR(160) NOT NULL,
  submitted_by_email VARCHAR(180) NULL,
  emission_factor_kgco2e_per_kg NUMERIC(14, 6) NULL,
  total_emissions_tco2e NUMERIC(14, 4) NULL,
  electricity_kwh NUMERIC(14, 2) NULL,
  recycled_content_pct NUMERIC(5, 2) NULL,
  methodology_note TEXT NULL,
  evidence_filename VARCHAR(255) NULL,
  evidence_sha256 CHAR(64) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'rejected')),
  quality_level VARCHAR(8) NOT NULL DEFAULT 'L2',
  reviewed_by UUID NULL,
  reviewed_by_name VARCHAR(160) NULL,
  review_note TEXT NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_supplier_portal_submissions_company
  ON supplier_portal_submissions (company_id, status, created_at DESC);
