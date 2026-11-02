-- 0029 — DEMANDES D'APPROBATION DU CHEMIN ORCHESTRÉ (feature 045 / P069 / C-124, défaut D-FK-11).

-- Contexte MESURÉ le 01/11/2026. La garde d'approbation humaine (`riskRequiresApproval →
-- argsHash → awaiting_approval → décision → reprise`, specs/008/#055) n'existe QUE sur le
-- chemin mono-outil `executeMission`. Le dispatcher orchestré (`orchestrator.ts`,
-- `orchestrated-store.ts`) contient **0** occurrence de la garde : un pas `high`
-- (`file.write`) atteint `tool.run` sans pause humaine. Forme **(a) « par pas »** ratifiée
-- par le propriétaire le 01/11 (arbitrage 2).
--
-- POURQUOI UNE TABLE DÉDIÉE : `kernel_mission_approvals.mission_id` porte une FK vers
-- `kernel_missions` (mesuré schema.ts L594-596 et 0014) — y loger une mission ORCHESTRÉE
-- échoue `foreign_key_violation`. La structure est donc additive et miroir du design
-- éprouvé de 0014 : mêmes colonnes de cycle de vie, plus `step_id` (l'unité d'approbation
-- est le PAS, pas la mission), FK vers `kernel_orchestrated_missions`.
--
-- CE QUE CETTE MIGRATION FAIT :
--   * CREATE TABLE additive (`IF NOT EXISTS`) — n'altère AUCUNE table existante (principe VI) ;
--   * `CHECK` fermé sur `status` (pending|approved|denied|expired) ;
--   * index unique PARTIEL (`WHERE status='pending'`) sur (mission, step, tool, args_hash) :
--     idempotence par empreinte de pas — le ré-examen d'un pas en attente ne duplique pas
--     la demande (miroir exact de `uq_approvals_pending_fingerprint` de 0014, élargi du
--     `step_id` que la forme « par pas » impose) ;
--   * FK `mission_id → kernel_orchestrated_missions ON DELETE CASCADE` : la mission emporte
--     ses demandes (preuve de la décision conservée dans le journal et le rapport, comme #008).
--
-- CE QU'ELLE NE FAIT PAS, volontairement :
--   * aucun `CHECK` ajouté sur `kernel_orchestrated_missions.state` : la base ne gouvernait
--     pas les transitions ; `state-machine.ts` reste l'autorité unique (règle SM1) ;
--   * aucune colonne modifiée sur une table existante, aucun backfill, aucune rétention.

CREATE TABLE IF NOT EXISTS "kernel_orchestrated_mission_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mission_id" uuid NOT NULL,
	"step_id" varchar(80) NOT NULL,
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
	CONSTRAINT "kernel_orchestrated_mission_approvals_status_chk" CHECK ("status" IN ('pending','approved','denied','expired')),
	CONSTRAINT "kernel_orchestrated_mission_approvals_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."kernel_tenants"("id") ON DELETE cascade,
	CONSTRAINT "kernel_orchestrated_mission_approvals_mission_fk" FOREIGN KEY ("mission_id") REFERENCES "public"."kernel_orchestrated_missions"("id") ON DELETE cascade,
	CONSTRAINT "kernel_orchestrated_mission_approvals_requested_by_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."kernel_principals"("id") ON DELETE cascade,
	CONSTRAINT "kernel_orchestrated_mission_approvals_decided_by_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."kernel_principals"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_orch_approvals_tenant_mission" ON "kernel_orchestrated_mission_approvals" USING btree ("tenant_id","mission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_orch_approvals_mission_status" ON "kernel_orchestrated_mission_approvals" USING btree ("mission_id","status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_orch_approvals_pending_fingerprint" ON "kernel_orchestrated_mission_approvals" USING btree ("mission_id","step_id","tool","args_hash") WHERE "status" = 'pending';
