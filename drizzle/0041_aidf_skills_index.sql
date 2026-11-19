-- specs/064 FR-007..011 : index des skills AIDF interrogeable.
-- GLOBAL (bibliothèque du projet Kelyos, pas du tenant) — les skills
-- BLOCKED/OUTDATED/INCOMPATIBLE sont indexés mais JAMAIS servis.
create table if not exists aidf_skills_index (
  id           text primary key,               -- ex. "aidf-backend-implementation"
  name         text not null,
  description  text not null default '',
  status       text not null default 'AVAILABLE',
  source       text not null default 'registry', -- registry|qoder|framework
  source_path  text not null default '',
  content      text not null default '',       -- extrait SKILL.md borné
  phases       text[] not null default '{}',
  indexed_at   timestamptz not null default now()
);
create index if not exists aidf_skills_index_search
  on aidf_skills_index using gin (to_tsvector('french', name || ' ' || description || ' ' || content));
