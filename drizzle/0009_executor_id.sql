-- LOT 13: Add executor_id for reliable reconciliation
ALTER TABLE "kernel_orchestrated_missions" ADD COLUMN IF NOT EXISTS "executor_id" varchar(64);
