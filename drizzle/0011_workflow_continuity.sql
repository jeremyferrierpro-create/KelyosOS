-- 0011_workflow_continuity — Feature 004 (PHASE MOTEUR 07, workflow-persistent)
-- ADDITIVE et idempotente : filiation des missions orchestrées (reprise contrôlée).
-- `parent_mission_id` : mission enfant issue d'une acceptation de continuation.
-- `conversation_id`   : fil de conversation (assigné au parent à la première reprise).
-- Aucune donnée existante modifiée (colonnes nullables) ; aucun drop.
ALTER TABLE "kernel_orchestrated_missions" ADD COLUMN IF NOT EXISTS "parent_mission_id" uuid;
--> statement-breakpoint
ALTER TABLE "kernel_orchestrated_missions" ADD COLUMN IF NOT EXISTS "conversation_id" uuid;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kernel_orchestrated_missions"
    ADD CONSTRAINT "kernel_orch_missions_parent_fk"
    FOREIGN KEY ("parent_mission_id") REFERENCES "public"."kernel_orchestrated_missions"("id")
    ON DELETE SET NULL ON UPDATE no action;
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_orch_missions_parent" ON "kernel_orchestrated_missions" ("parent_mission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_orch_missions_conversation" ON "kernel_orchestrated_missions" ("conversation_id");
