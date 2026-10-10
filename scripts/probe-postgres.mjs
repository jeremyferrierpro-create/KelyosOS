// scripts/probe-postgres.mjs — FOUNDATION-04 (§3/§28) reproducible PostgreSQL
// availability probe. It NEVER installs anything and NEVER fabricates a result.
//
//   node scripts/probe-postgres.mjs
//
// Behaviour:
//   • Reads configuration strictly from the environment (DATABASE_URL). No
//     secrets are printed; only a redacted host/port/database/user view.
//   • If DATABASE_URL is absent  => prints BLOCKED (DATABASE_NOT_CONFIGURED).
//   • If present but unreachable => prints BLOCKED with the driver error code.
//   • If reachable               => opens the pool, health-checks, applies the
//     idempotent migration chain, and prints PASS with what was verified.
//
// Exit code 0 only on PASS. Non-zero otherwise so CI can gate G7/G8 honestly.
// G7/G8 are promoted from BLOCKED to PASS only when this probe prints PASS.

import { postgres } from "../packages/data/dist/index.js";

const PROBE = "DATABASE-REAL/§28 probe";

function emit(status, detail) {
  console.log(JSON.stringify({ probe: PROBE, status, ...detail }));
}

async function main() {
  if (!postgres.isDatabaseConfigured(process.env)) {
    emit("BLOCKED", {
      reason: "DATABASE_NOT_CONFIGURED: no DATABASE_URL in the environment",
      next_step: "Provide an authorized, reachable PostgreSQL via DATABASE_URL, then re-run.",
    });
    process.exitCode = 1;
    return;
  }

  let config;
  try {
    config = postgres.readDatabaseConfig(process.env);
  } catch (err) {
    emit("BLOCKED", { reason: `INVALID_CONFIG: ${err.code ?? err.message ?? String(err)}` });
    process.exitCode = 1;
    return;
  }

  const target = postgres.describeDatabaseTarget(config);
  let plane;
  try {
    plane = await postgres.connectDataPlane({ env: process.env });
  } catch (err) {
    emit("BLOCKED", {
      reason: `POSTGRES_UNREACHABLE: ${err.code ?? err.message ?? String(err)}`,
      target,
    });
    process.exitCode = 1;
    return;
  }

  try {
    const counts = await plane.store.counts();
    emit("PASS", {
      target,
      verified: {
        connection: true,
        health_select_1: true,
        migrations_applied: plane.applied,
        migrations_already_applied: plane.alreadyApplied,
        tables_counts: counts,
      },
      note: "G7/G8 may be promoted from BLOCKED to PASS. Full per-claim proofs run under: npm run test:database",
    });
    process.exitCode = 0;
  } finally {
    await plane.shutdown();
  }
}

main().catch((err) => {
  emit("BLOCKED", { reason: `PROBE_ERROR: ${err?.code ?? err?.message ?? String(err)}` });
  process.exitCode = 1;
});
