-- Wave B: Auto-scheduled AI Reports & Proactive Compliance Alerts

CREATE TABLE IF NOT EXISTS ai_report_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by UUID NULL,
  definition_code VARCHAR(16) NOT NULL,
  locale VARCHAR(5) NOT NULL DEFAULT 'vi' CHECK (locale IN ('vi', 'en')),
  params JSONB NOT NULL DEFAULT '{}'::jsonb,
  use_sample BOOLEAN NOT NULL DEFAULT FALSE,
  frequency VARCHAR(16) NOT NULL CHECK (frequency IN ('monthly', 'quarterly')),
  day_of_month SMALLINT NOT NULL DEFAULT 5 CHECK (day_of_month >= 1 AND day_of_month <= 28),
  recipients JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  next_run_at TIMESTAMPTZ NOT NULL,
  last_run_at TIMESTAMPTZ NULL,
  last_report_id UUID NULL REFERENCES ai_reports(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_report_schedules_company
  ON ai_report_schedules (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_report_schedules_due
  ON ai_report_schedules (enabled, next_run_at)
  WHERE enabled = TRUE;

CREATE TABLE IF NOT EXISTS proactive_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  alert_type VARCHAR(64) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'warning' CHECK (severity IN ('info', 'warning', 'critical')),
  title VARCHAR(240) NOT NULL,
  message TEXT NOT NULL,
  action_url VARCHAR(255) NOT NULL DEFAULT '/inbox',
  dedupe_key VARCHAR(200) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_proactive_alerts_company_unread
  ON proactive_alerts (company_id, is_read, created_at DESC);
