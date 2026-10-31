-- Feature 008 (PHASE MOTEUR 09) — Approbation humaine par palier de risque :
-- table DURABLE des approbations, STRICTEMENT ADDITIVE (ADR-0005). Crée
-- `kernel_mission_approvals` et ses index ; n'altère AUCUNE table existante.
-- `kernel_missions.state` (varchar(20), sans CHECK) accueille `awaiting_approval`
-- sans migration destructrice. L'index unique PARTIEL (WHERE status='pending')
-- est en SQL brut (Drizzle ne le génère pas).
CREATE TABLE "kernel_mission_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mission_id" uuid NOT NULL,
	"correlation_id" varchar(64) NOT NULL,
	"tool" varchar(80) NOT NULL,
	"args_hash" varchar(64) NOT NULL,
	"risk" varchar(10) NOT NULL,
	"status" varchar(12) NOT NULL DEFAULT 'pending',
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "kernel_mission_approvals_status_chk" CHECK ("status" IN ('pending','approved','denied','expired')),
	CONSTRAINT "kernel_mission_approvals_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade,
	CONSTRAINT "kernel_mission_approvals_mission_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."kernel_missions"("id") ON DELETE cascade,
	CONSTRAINT "kernel_mission_approvals_requested_by_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."kernel_principals"("id") ON DELETE cascade,
	CONSTRAINT "kernel_mission_approvals_decided_by_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."kernel_principals"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX "idx_approvals_tenant_mission" ON "kernel_mission_approvals" USING btree ("tenant_id","mission_id");
--> statement-breakpoint
CREATE INDEX "idx_approvals_mission_status" ON "kernel_mission_approvals" USING btree ("mission_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_approvals_pending_fingerprint" ON "kernel_mission_approvals" USING btree ("mission_id","tool","args_hash") WHERE "status" = 'pending';
