-- database/migrations/0009_knowledge_lifecycle.sql
-- FOUNDATION-68: Knowledge VERSION LIFECYCLE, supersession and provenance chain.
--
-- HONEST STATUS: applied + proven ONLY with a live, authorized DATABASE_URL.
-- Otherwise the durable lifecycle plane stays GATED-BLOCKED (never simulated).
-- The @kelyos/data runner applies this file inside its own transaction and
-- records a checksum/version, so it must be transaction-safe on PostgreSQL 14+.
--
-- ADDITIVE, NEVER A REWRITE. The version IS a KnowledgeRecord (knowledge_
-- documents row). This migration only:
--   1. Widens the record status vocabulary with INVALID + DELETED so the
--      lifecycle can express withdrawn/removed versions (SUPERSEDED/ARCHIVED
--      already exist). ACTIVE remains the ONLY retrieval-selectable state.
--   2. Adds the deterministic version ordinal (version_number) and the explicit
--      supersession link (supersedes_record_id) to the version chain.
--   3. Indexes (tenant_id, source_id, version_number) for fast current-version
--      lookup.
-- It stores NO binary, NO new content, NO second identity. Content-addressed
-- record_id / chunk_id identities are UNCHANGED, so existing rows and their
-- retrieval behaviour are preserved.
--
-- One-ACTIVE-per-source is enforced in the lifecycle WRITE path (serialize via
-- SELECT ... FOR UPDATE on the source row + flip prior ACTIVE to SUPERSEDED in
-- the same transaction), NOT via a partial unique index: a partial unique on
-- historical rows could fail on a shared, already-populated Neon DB. Idempotency
-- comes from content-addressed record_id ON CONFLICT DO NOTHING.

BEGIN;

-- 1. Widen the record status CHECK to include the lifecycle states.
--    PostgreSQL auto-named the original constraint knowledge_documents_status_check.
ALTER TABLE knowledge_documents DROP CONSTRAINT IF EXISTS knowledge_documents_status_check;
ALTER TABLE knowledge_documents ADD CONSTRAINT knowledge_documents_status_check
  CHECK (status IN ('ACTIVE','SUPERSEDED','ARCHIVED','INVALID','DELETED'));

-- 2. Version ordinal + explicit supersession link (nullable: legacy rows).
ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS version_number INT;
ALTER TABLE knowledge_documents
  ADD COLUMN IF NOT EXISTS supersedes_record_id TEXT;

-- version_number, when present, must be a positive ordinal.
ALTER TABLE knowledge_documents DROP CONSTRAINT IF EXISTS knowledge_documents_version_number_check;
ALTER TABLE knowledge_documents ADD CONSTRAINT knowledge_documents_version_number_check
  CHECK (version_number IS NULL OR version_number >= 1);

-- 3. Fast current-version / version-chain lookup per source.
CREATE INDEX IF NOT EXISTS idx_kd_source_version
  ON knowledge_documents (tenant_id, source_id, version_number);

INSERT INTO schema_migrations(version) VALUES ('0009_knowledge_lifecycle')
ON CONFLICT (version) DO NOTHING;

COMMIT;
