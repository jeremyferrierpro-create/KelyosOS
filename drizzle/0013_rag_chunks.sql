-- Feature 007 (PHASE MOTEUR 22) — RAG gouverné : table vectorielle dédiée.
-- STRICTEMENT ADDITIVE (ADR-0004) : crée `rag_chunks` et ses index, n'altère
-- aucune table existante (`dwwm_chunks` et données pédagogiques préservées).
-- L'extension `vector` et l'index HNSW cosine sont en SQL brut (Drizzle ne les
-- génère pas). Dimension verrouillée à 768 (mesure réelle `/api/embed`, T001).
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "rag_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"source" text NOT NULL,
	"chunk_index" integer NOT NULL,
	"text" text NOT NULL,
	"embedding" vector(768),
	"embedding_model" varchar(100) NOT NULL,
	"embedding_dimension" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rag_chunks_tenant_id_kernel_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_rag_chunks_tenant_doc_index" ON "rag_chunks" USING btree ("tenant_id","document_id","chunk_index");
--> statement-breakpoint
CREATE INDEX "idx_rag_chunks_tenant" ON "rag_chunks" USING btree ("tenant_id");
--> statement-breakpoint
CREATE INDEX "idx_rag_chunks_doc" ON "rag_chunks" USING btree ("tenant_id","document_id");
--> statement-breakpoint
CREATE INDEX "idx_rag_chunks_embedding_hnsw" ON "rag_chunks" USING hnsw ("embedding" vector_cosine_ops);
