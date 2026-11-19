-- specs/068 P2 (FR-004) : index vectoriel des faits de mémoire.
-- Isolation (tenant_id, principal_id) portée DANS la table — les faits
-- `voice_memory_facts` sont par principal, `rag_chunks` ne l'est pas :
-- table dédiée, jamais de partage inter-principaux.
-- `fact_id` = voice_memory_facts.id (PK → upsert idempotent par fait).
-- Les faits `untrusted` peuvent être indexés mais ne sont JAMAIS
-- retournés par le rappel (filtre trust dans recallFacts).
create table if not exists voice_memory_embeddings (
  fact_id           uuid primary key
                    references voice_memory_facts(id) on delete cascade,
  tenant_id         uuid not null,
  principal_id      uuid not null,
  text              varchar(500) not null,
  embedding         vector(768),
  embedding_model   varchar(100) not null,
  embedding_dimension integer not null,
  updated_at        timestamptz not null default now()
);
create index if not exists idx_vme_owner
  on voice_memory_embeddings (tenant_id, principal_id);
create index if not exists idx_vme_embedding_hnsw
  on voice_memory_embeddings using hnsw (embedding vector_cosine_ops);
create index if not exists idx_vme_fact_owner
  on voice_memory_embeddings (tenant_id, principal_id, fact_id);
