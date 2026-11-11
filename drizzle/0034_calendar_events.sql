-- 0034 — AGENDA NATIF KELYOS (050) : rendez-vous internes, liés CRM/ERP/mail, + miroir Google optionnel.
-- Migration ADDITIVE : une seule table nouvelle, aucune colonne touchée ailleurs.
-- `google_event_id` est un miroir : la vérité reste la ligne locale. Google peut être absent.

CREATE TABLE IF NOT EXISTS calendar_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES kernel_tenants(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ,
  location VARCHAR(200),
  contact_id UUID,
  deal_id UUID,
  document_id UUID,
  mail_account_id UUID,
  google_event_id VARCHAR(256),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT calendar_events_title_chk CHECK (char_length(title) BETWEEN 1 AND 200)
);

CREATE UNIQUE INDEX IF NOT EXISTS calendar_events_tenant_id_unique ON calendar_events(tenant_id, id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_tenant_start ON calendar_events(tenant_id, start_at);
CREATE INDEX IF NOT EXISTS idx_calendar_events_tenant_contact ON calendar_events(tenant_id, contact_id);
CREATE INDEX IF NOT EXISTS idx_calendar_events_tenant_google ON calendar_events(tenant_id, google_event_id);
