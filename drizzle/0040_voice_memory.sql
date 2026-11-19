-- specs/064 FR-001..006 : coffre mémoire vocal persistant, isolé par
-- tenant + principal. `sensible` exige une approbation #09 (approval_id).
create table if not exists voice_memory_facts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null,
  principal_id  uuid not null,
  category      text not null check (category in ('fait','preference','projet','contact','contrainte')),
  fact          text not null check (char_length(fact) between 1 and 500),
  sensitive     boolean not null default false,
  approval_id   uuid,
  source        text not null default 'voice',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  expires_at    timestamptz,
  revoked_at    timestamptz
);
create index if not exists voice_memory_facts_owner
  on voice_memory_facts (tenant_id, principal_id) where revoked_at is null;
