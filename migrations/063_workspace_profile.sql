-- Workspace Mode (product_export | industrial_mrv | hybrid), Industry & Pilot Feature Flags
ALTER TABLE company_guided_goals
  ADD COLUMN IF NOT EXISTS workspace_profile JSONB NOT NULL DEFAULT '{}'::jsonb;
