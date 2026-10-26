CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "dwwm_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_code" varchar(50),
	"source_path" varchar(512) NOT NULL,
	"chunk_index" integer NOT NULL,
	"chunk_text" text NOT NULL,
	"token_count" integer DEFAULT 0,
	"embedding" vector(1536),
	"embedding_local" vector(512),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dwwm_chunks_source_index" ON "dwwm_chunks" USING btree ("source_path","chunk_index");--> statement-breakpoint
CREATE INDEX "idx_dwwm_chunks_module" ON "dwwm_chunks" USING btree ("module_code");--> statement-breakpoint
CREATE INDEX "idx_dwwm_chunks_embedding_hnsw" ON "dwwm_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "idx_dwwm_chunks_embedding_local_hnsw" ON "dwwm_chunks" USING hnsw ("embedding_local" vector_cosine_ops);