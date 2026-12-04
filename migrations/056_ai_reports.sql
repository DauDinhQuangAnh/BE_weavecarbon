-- Báo cáo AI (Đợt 1): mỗi bản báo cáo lưu tham số, ảnh chụp số liệu bất biến, file XLSX/PDF và kết quả đánh giá AI.
-- Spec: docs/superpowers/specs/2026-12-04-ai-reports-design.md §1.14.

CREATE TABLE IF NOT EXISTS public.ai_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  definition_code TEXT NOT NULL CHECK (definition_code ~ '^BC-[0-9]{2}$'),
  definition_version TEXT NOT NULL,
  question_set_version TEXT NOT NULL,
  params JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object'),
  use_sample BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'computing', 'data_ready', 'assessing', 'completed', 'partial', 'failed')),
  error_code TEXT,
  error_message TEXT,
  title TEXT,
  period_label TEXT,
  subject_label TEXT,
  snapshot JSONB,
  snapshot_sha256 TEXT CHECK (snapshot_sha256 IS NULL OR snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  xlsx BYTEA,
  xlsx_sha256 TEXT CHECK (xlsx_sha256 IS NULL OR xlsx_sha256 ~ '^[a-f0-9]{64}$'),
  pdf BYTEA,
  pdf_sha256 TEXT CHECK (pdf_sha256 IS NULL OR pdf_sha256 ~ '^[a-f0-9]{64}$'),
  ai_provider TEXT,
  ai_model TEXT,
  prompt_sha256 TEXT,
  assessment JSONB,
  guard_result JSONB,
  reviewed_by_name TEXT CHECK (reviewed_by_name IS NULL OR length(reviewed_by_name) BETWEEN 1 AND 120),
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_reports_company_created
  ON public.ai_reports (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_reports_reuse
  ON public.ai_reports (company_id, definition_code, snapshot_sha256)
  WHERE status = 'completed';

COMMENT ON TABLE public.ai_reports IS
  'Báo cáo AI: XLSX số liệu + PDF đánh giá. Số liệu do hệ thống tính, AI chỉ diễn giải; kết quả AI qua Guard trước khi xuất PDF.';
