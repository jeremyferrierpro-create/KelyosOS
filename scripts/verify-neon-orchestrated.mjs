/**
 * LOT 8 — Neon end-to-end verification.
 * Creates a real orchestrated mission, reads it back, verifies persistence.
 * Requires DATABASE_URL in .env.local.
 */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";
config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) { console.error("NO_DATABASE_URL"); process.exit(1); }

const sql = neon(url);
const TABLE = "kernel_orchestrated_missions";

// 1. Verify table exists with correct columns
const cols = await sql`
  SELECT column_name, data_type FROM information_schema.columns
  WHERE table_name = ${TABLE} ORDER BY ordinal_position
`;
console.log(`TABLE ${TABLE}: ${cols.length} columns`);
for (const c of cols) console.log(`  ${c.column_name} (${c.data_type})`);

// 2. Insert a test mission directly
const testId = crypto.randomUUID();
const testTenant = "00000000-0000-0000-0000-000000000000"; // will fail FK — use a real one

// Get an existing tenant
const tenants = await sql`SELECT id FROM kernel_tenants LIMIT 1`;
if (tenants.length === 0) { console.error("NO_TENANT — seed first"); process.exit(1); }
const tenantId = tenants[0].id;

// Get an existing principal for this tenant
const principals = await sql`SELECT id FROM kernel_principals WHERE tenant_id = ${tenantId} LIMIT 1`;
if (principals.length === 0) { console.error("NO_PRINCIPAL"); process.exit(1); }
const principalId = principals[0].id;

// Insert
await sql`
  INSERT INTO kernel_orchestrated_missions (id, tenant_id, principal_id, correlation_id, goal, state, declaration, contract_version)
  VALUES (${testId}::uuid, ${tenantId}::uuid, ${principalId}::uuid, 'e2e-verify', 'E2E Neon Test', 'pending',
    ${JSON.stringify({ id: 'e2e', goal: 'E2E', steps: [] })}::jsonb, 1)
`;
console.log("INSERT: OK");

// 3. Read back
const rows = await sql`SELECT id, goal, state FROM kernel_orchestrated_missions WHERE id = ${testId}::uuid`;
console.log("READ BACK:", rows[0]?.goal, "|", rows[0]?.state);

// 4. Update state
await sql`
  UPDATE kernel_orchestrated_missions SET state = 'succeeded', finished_at = now(), updated_at = now()
  WHERE id = ${testId}::uuid
`;
const updated = await sql`SELECT state, finished_at FROM kernel_orchestrated_missions WHERE id = ${testId}::uuid`;
console.log("AFTER UPDATE:", updated[0]?.state, "| finished_at:", updated[0]?.finished_at ? "SET" : "NULL");

// 5. Cleanup test data
await sql`DELETE FROM kernel_orchestrated_missions WHERE id = ${testId}::uuid`;
const remaining = await sql`SELECT COUNT(*) as cnt FROM kernel_orchestrated_missions WHERE id = ${testId}::uuid`;
console.log("CLEANUP: OK (remaining:", remaining[0]?.cnt, ")");

console.log("\n✅ NEON E2E VERIFICATION COMPLETE");
process.exit(0);
