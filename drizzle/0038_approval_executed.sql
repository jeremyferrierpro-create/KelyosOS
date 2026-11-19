-- Spec 060 / T032 — consommation unique des approbations OS.
-- ADDITIVE : une approbation `approved` ne peut exécuter QU'UNE fois —
-- `executed_at` posé par CAS atomique (status='approved' AND executed_at IS NULL).
ALTER TABLE "kernel_mission_approvals" ADD COLUMN "executed_at" timestamp with time zone;
