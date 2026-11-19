-- specs/068 FR-008 (T012) : compteurs de mémoire PAR (tenant, principal),
-- persistés en base — un compteur en mémoire de process mentirait : sous
-- Turbopack, routes et instrumentation chargent des instances distinctes
-- (constat P1). Upsert atomique, aucune donnée métier, aucune suppression.
create table if not exists voice_memory_stats (
  tenant_id uuid not null,
  principal_id uuid not null,
  auto_extracted integer not null default 0,
  dropped integer not null default 0,
  consolidated integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, principal_id)
);
