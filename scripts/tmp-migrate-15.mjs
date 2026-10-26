import { neon } from '@neondatabase/serverless';
import { config } from 'dotenv';
config({ path: '.env.local' });
const sql = neon(process.env.DATABASE_URL);

const statements = [
  `CREATE TABLE IF NOT EXISTS "kernel_orchestrated_mission_steps" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "mission_id" uuid NOT NULL REFERENCES "kernel_orchestrated_missions"("id") ON DELETE CASCADE,
    "tenant_id" uuid NOT NULL REFERENCES "kernel_tenants"("id") ON DELETE CASCADE,
    "step_id" varchar(80) NOT NULL,
    "tool" varchar(80) NOT NULL,
    "state" varchar(20) NOT NULL DEFAULT 'pending',
    "executor_id" varchar(64),
    "result" jsonb,
    "error" jsonb,
    "started_at" timestamptz,
    "finished_at" timestamptz,
    "created_at" timestamptz NOT NULL DEFAULT now(),
    "updated_at" timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_orch_steps_mission_step" ON "kernel_orchestrated_mission_steps" ("mission_id", "step_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_orch_steps_tenant" ON "kernel_orchestrated_mission_steps" ("tenant_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_orch_steps_state" ON "kernel_orchestrated_mission_steps" ("mission_id", "state")`,
];

for (const stmt of statements) {
  await sql.query(stmt);
}
console.log('LOT 15 migration applied successfully.');
process.exit(0);
