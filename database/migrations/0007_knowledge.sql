-- database/migrations/0007_knowledge.sql
-- FOUNDATION-63: Knowledge persistence schema (PostgreSQL).
--
-- HONEST STATUS: this migration is APPLIED and proven ONLY when a live,
-- authorized DATABASE_URL is reachable. When it is absent the whole knowledge
-- durable plane stays GATED-BLOCKED (never simulated). The @kelyos/data
-- migration runner applies each file inside its own transaction and records a
-- checksum, so this file must be transaction-safe on PostgreSQL 14+.
--
-- WHY SPLIT FROM 0008: CREATE EXTENSION (pgvector) and any USE of the resulting
-- `vector` type are kept in SEPARATE migrations. The extension is created and
-- committed here; the chunk table that carries a vector(768) column lives in
-- 0008_knowledge_chunks.sql. This avoids the documented PostgreSQL limitation
-- where an extension's types may not be usable in the very transaction that
-- creates the extension.
--
-- Design justified for KelyOS:
-- - Tenant-scoped: every table carries tenant_id; RLS enforced via app.tenant_id
--   exactly like 0001_foundation.sql (defense in depth with the @kelyos/data
--   tenant gate that also binds tenant_id in every WHERE clause).
-- - Content-addressed: chunk PK is the deterministic chunkId (F62 hashContent).
-- - No binary payloads here: binary files belong to Object Storage; PostgreSQL
--   stores only metadata + extracted text + embeddings (spec §11).
-- - Idempotent: IF NOT EXISTS + ON CONFLICT DO NOTHING patterns throughout.

BEGIN;

-- pgvector extension. Created (and committed) here so 0008 can use vector(768).
-- Neon/PostgreSQL 18 provides this extension; verified at runtime before apply.
CREATE EXTENSION IF NOT EXISTS vector;

-- Knowledge sources: identifiable origins of knowledge content.
CREATE TABLE IF NOT EXISTS knowledge_sources (
  source_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('DOCUMENT','DATABASE','USER_INPUT','SYSTEM','GENERATED','UNKNOWN')),
  version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ks_tenant ON knowledge_sources (tenant_id);

-- Knowledge documents (records): structured units of knowledge content.
CREATE TABLE IF NOT EXISTS knowledge_documents (
  record_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES knowledge_sources(source_id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  content JSONB,
  content_hash TEXT NOT NULL,
  provenance JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUPERSEDED','ARCHIVED')),
  ingestion_status TEXT NOT NULL DEFAULT 'INGESTED'
    CHECK (ingestion_status IN ('INGESTED','EMBEDDING_BLOCKED','DUPLICATE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kd_tenant ON knowledge_documents (tenant_id);
CREATE INDEX IF NOT EXISTS idx_kd_source ON knowledge_documents (source_id);
CREATE INDEX IF NOT EXISTS idx_kd_content_hash ON knowledge_documents (content_hash);

-- Object Storage references: metadata ONLY (bucket + object key), never binary.
-- Maps a durable binary object to its knowledge source identity (spec §11).
CREATE TABLE IF NOT EXISTS knowledge_objects (
  object_ref_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES knowledge_sources(source_id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  object_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, bucket, object_key)
);
CREATE INDEX IF NOT EXISTS idx_ko_tenant ON knowledge_objects (tenant_id);
CREATE INDEX IF NOT EXISTS idx_ko_source ON knowledge_objects (source_id);
CREATE INDEX IF NOT EXISTS idx_ko_content_hash ON knowledge_objects (content_hash);

-- Row-level security: knowledge rows are invisible across tenants.
ALTER TABLE knowledge_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_objects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON knowledge_sources;
CREATE POLICY tenant_isolation ON knowledge_sources
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON knowledge_documents;
CREATE POLICY tenant_isolation ON knowledge_documents
  USING (tenant_id = current_setting('app.tenant_id', true));

DROP POLICY IF EXISTS tenant_isolation ON knowledge_objects;
CREATE POLICY tenant_isolation ON knowledge_objects
  USING (tenant_id = current_setting('app.tenant_id', true));

INSERT INTO schema_migrations(version) VALUES ('0007_knowledge')
ON CONFLICT (version) DO NOTHING;

COMMIT;
