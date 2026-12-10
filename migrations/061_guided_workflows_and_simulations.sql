-- Wave B & Wave D: Guided Goal Workflows & What-If Carbon Simulator

CREATE TABLE IF NOT EXISTS company_guided_goals (
  company_id UUID PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  active_goal VARCHAR(32) NOT NULL DEFAULT 'mau06'
    CHECK (active_goal IN ('mau06', 'pcf_buyer', 'export_dossier', 'weavenode_mrv')),
  focused_mode BOOLEAN NOT NULL DEFAULT FALSE,
  completed_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS what_if_simulations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by UUID NULL,
  name VARCHAR(160) NOT NULL,
  base_report_id UUID NULL REFERENCES ai_reports(id) ON DELETE SET NULL,
  levers JSONB NOT NULL DEFAULT '{}'::jsonb,
  baseline JSONB NOT NULL DEFAULT '{}'::jsonb,
  projected JSONB NOT NULL DEFAULT '{}'::jsonb,
  saved_scenario_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_what_if_simulations_company
  ON what_if_simulations (company_id, created_at DESC);
