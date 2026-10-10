// scripts/db-migrate.mjs — create/upgrade the KelyOS vNext schema on the real
// PostgreSQL (Neon) configured via DATABASE_URL in the environment.
//
//   npm run db:migrate
//   (equivalent to: node --env-file-if-exists=.env scripts/db-migrate.mjs)
//
// Contract:
//   • Reads configuration STRICTLY from the environment (DATABASE_URL + the
//     optional PGSSLMODE / pool knobs). It NEVER hardcodes or copies a secret.
//   • Applies the idempotent migration chain by opening the data plane
//     (packages/data connectDataPlane is the single schema authority — this
//     script duplicates no SQL). Re-running is safe.
//   • Prints ONLY a redacted, log-safe view (host/port/database/user). The raw
//     DATABASE_URL / password is never emitted.
//   • Fail-closed: no DATABASE_URL => instructive BLOCKED message + exit 1.
//     Never fabricates a success.

import { postgres } from "../packages/data/dist/index.js";

function line(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function main() {
  if (!postgres.isDatabaseConfigured(process.env)) {
    line({
      status: "BLOCKED",
      reason: "DATABASE_NOT_CONFIGURED",
      hint:
        "Copy .env.example to .env, paste your Neon DATABASE_URL, then run: " +
        "npm run db:migrate  (or: node --env-file-if-exists=.env scripts/db-migrate.mjs)",
    });
    process.exitCode = 1;
    return;
  }

  let config;
  try {
    config = postgres.readDatabaseConfig(process.env);
  } catch (err) {
    line({ status: "BLOCKED", reason: `INVALID_CONFIG: ${err.code ?? err.message ?? String(err)}` });
    process.exitCode = 1;
    return;
  }

  // Redacted target only — never the credential-bearing URL.
  const target = postgres.describeDatabaseTarget(config);

  let plane;
  try {
    plane = await postgres.connectDataPlane({ env: process.env });
  } catch (err) {
    line({
      status: "BLOCKED",
      reason: `POSTGRES_UNREACHABLE: ${err.code ?? err.message ?? String(err)}`,
      target,
      tls_note:
        "Neon requires TLS. Ensure PGSSLMODE=require in .env " +
        "(add PGSSL_INSECURE=1 for dev, or PGSSL_CA + PGSSLMODE=verify-full for strict).",
    });
    process.exitCode = 1;
    return;
  }

  try {
    const counts = await plane.store.counts();
    line({
      status: "PASS",
      action: "migrations_applied",
      target,
      applied: plane.applied,
      alreadyApplied: plane.alreadyApplied,
      tableCounts: counts,
      note: "Schema is created/upgraded idempotently. Runtime Pg stores now persist to this DB when DATABASE_URL is present.",
    });
    process.exitCode = 0;
  } finally {
    await plane.shutdown();
  }
}

main().catch((err) => {
  line({ status: "BLOCKED", reason: `MIGRATE_ERROR: ${err?.code ?? err?.message ?? String(err)}` });
  process.exitCode = 1;
});
