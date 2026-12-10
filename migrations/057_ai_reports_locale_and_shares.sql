-- Wave A & B: Bilingual AI Reports (locale vi/en) + Controlled Share Links & Immutable Share Audit Log.

ALTER TABLE public.ai_reports
  ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'vi'
    CHECK (locale IN ('vi', 'en'));

DROP INDEX IF EXISTS public.idx_ai_reports_reuse;
CREATE INDEX IF NOT EXISTS idx_ai_reports_reuse_locale
  ON public.ai_reports (company_id, definition_code, locale, snapshot_sha256)
  WHERE status = 'completed';

CREATE TABLE IF NOT EXISTS public.ai_report_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  report_id UUID NOT NULL REFERENCES public.ai_reports(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  recipient_label TEXT NOT NULL CHECK (length(trim(recipient_label)) BETWEEN 1 AND 160),
  recipient_email TEXT CHECK (recipient_email IS NULL OR length(trim(recipient_email)) <= 200),
  audience TEXT NOT NULL DEFAULT 'buyer' CHECK (audience IN ('buyer', 'verifier', 'internal', 'regulator')),
  pin_hash TEXT,
  pin_failed_attempts INTEGER NOT NULL DEFAULT 0,
  pin_locked_until TIMESTAMPTZ,
  allow_pdf BOOLEAN NOT NULL DEFAULT true,
  allow_xlsx BOOLEAN NOT NULL DEFAULT true,
  watermark_text TEXT CHECK (watermark_text IS NULL OR length(watermark_text) <= 200),
  max_downloads INTEGER CHECK (max_downloads IS NULL OR max_downloads > 0),
  download_count INTEGER NOT NULL DEFAULT 0,
  view_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_report_shares_company_report
  ON public.ai_report_shares (company_id, report_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_report_share_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  share_id UUID NOT NULL REFERENCES public.ai_report_shares(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'viewed', 'downloaded_pdf', 'downloaded_xlsx', 'pin_failed', 'revoked')),
  ip_hash TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_report_share_events_share
  ON public.ai_report_share_events (share_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_ai_report_share_event_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ai_report_share_events is immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ai_report_share_events_immutable ON public.ai_report_share_events;
CREATE TRIGGER trg_ai_report_share_events_immutable
  BEFORE UPDATE OR DELETE ON public.ai_report_share_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_ai_report_share_event_mutation();
