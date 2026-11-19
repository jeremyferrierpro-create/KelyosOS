-- specs/064 FR-015 (T011) : journal d'échecs → priorisation des capacités
-- manquantes. Chaque ligne = UN échec d'action observé (refus #09, intent
-- declared/rejected, erreur de route, exécution refusée). Lu par les specs
-- via GET /api/voice/failures — jamais d'auto-modification de code.
create table if not exists capability_failures (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  principal_id  uuid,
  kind          text not null check (kind in (
                  'approval_denied','declared_intent','rejected_intent',
                  'proposal_failed','route_error','execute_failed')),
  ref           text not null check (char_length(ref) between 1 and 120),
  detail        text not null default '' check (char_length(detail) <= 300),
  created_at    timestamptz not null default now()
);
create index if not exists capability_failures_owner
  on capability_failures (tenant_id, kind, ref);
