-- database/migrations/0008_knowledge_chunks.sql
-- FOUNDATION-63: Knowledge chunk table with pgvector embeddings.
--
-- Runs in its OWN transaction AFTER 0007_knowledge has created and committed
-- the `vector` extension, so the vector(768) column type is guaranteed to
-- exist here. The embedding dimension (768) matches nomic-embed-text, but the
-- actual dimension is VERIFIED at runtime against the provider before any
-- vector is written (never trusted blindly).
--
-- STATUS: applied + proven only with a live authorized DATABASE_URL. Otherwise
-- the durable vector plane stays GATED-BLOCKED.

BEGIN;

-- Knowledge chunks: deterministic text segments with optional real embeddings.
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  chunk_id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES knowledge_documents(record_id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  metadata JSONB,
  -- embedding is NULL when no real provider was available at ingestion time.
  embedding vector(768),
  embedding_model TEXT,
  embedding_dims INT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','STALE','ARCHIVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_kc_tenant ON knowledge_chunks (tenant_id);
CREATE INDEX IF NOT EXISTS idx_kc_document ON knowledge_chunks (document_id);
CREATE INDEX IF NOT EXISTS idx_kc_source ON knowledge_chunks (source_id);
CREATE INDEX IF NOT EXISTS idx_kc_content_hash ON knowledge_chunks (content_hash);

-- HNSW cosine index for approximate nearest-neighbour semantic retrieval.
-- Safe here because the extension was created + committed in 0007.
CREATE INDEX IF NOT EXISTS idx_kc_embedding_hnsw ON knowledge_chunks
  USING hnsw (embedding vector_cosine_ops);

-- Row-level security: chunks are invisible across tenants.
ALTER TABLE knowledge_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON knowledge_chunks;
CREATE POLICY tenant_isolation ON knowledge_chunks
  USING (tenant_id = current_setting('app.tenant_id', true));

INSERT INTO schema_migrations(version) VALUES ('0008_knowledge_chunks')
ON CONFLICT (version) DO NOTHING;

COMMIT;
