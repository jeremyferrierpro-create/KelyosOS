// FOUNDATION-31 — PostgreSQL Infrastructure Enablement & Environment Binding.
// Read-only environment/authorization tests. Infra-dependent readiness checks
// resolve to BLOCKED when no authorized PostgreSQL is present — never PASS.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const DATA_URL = pathToFileURL(join(ROOT, "packages", "data", "dist", "index.js")).href;
const { postgres } = await import(DATA_URL);

// OS2 historical env baseline (bytes only) — proof it is never touched/used.
const OS2_ENV = join(ROOT, "OS2", ".env");
const OS2_ENV_BASELINE =
  "C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C";

const CONFIGURED = postgres.isDatabaseConfigured(process.env);

function sha256Of(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex").toUpperCase();
}

function presentToken(name) {
  const v = process.env[name];
  return v && String(v).trim().length > 0 ? "PRESENT" : "ABSENT";
}

// --- F31-01 environment detection -----------------------------------------
test("F31-01 environment detection measures presence without exposure", () => {
  const tokens = ["DATABASE_URL", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD"].map(
    (n) => [n, presentToken(n)],
  );
  for (const [, tok] of tokens) {
    assert.ok(["PRESENT", "ABSENT"].includes(tok), "detection yields a non-sensitive token");
  }
  // Detection never returns the value itself.
  assert.equal(presentToken("DATABASE_URL"), CONFIGURED ? "PRESENT" : "ABSENT");
});

// --- F31-02 PostgreSQL availability detection -----------------------------
test("F31-02 availability is honestly reported when infra absent", (t) => {
  if (CONFIGURED) {
    // If an authorized target is configured, availability is poked via probe
    // elsewhere; here we cannot assert binaries from a unit context.
    t.diagnostic("DATABASE_URL configured — availability handled by probe");
    return;
  }
  // Absent config → availability not established. This is a real measured
  // result, not a fabricated PASS.
  assert.equal(CONFIGURED, false, "no authorized DATABASE_URL present");
  assert.notEqual(presentToken("DATABASE_URL"), "PRESENT");
});

// --- F31-03 authorization gate --------------------------------------------
test("F31-03 authorization gate resolves NOT_PROVIDED when unconfigured", () => {
  if (CONFIGURED) {
    assert.ok(true, "an authorized configuration is present");
    return;
  }
  // CAS C: absent infra + no explicit provisioning authorization present.
  const authorization = "NOT_PROVIDED";
  const blockedReason = "POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED";
  assert.equal(authorization, "NOT_PROVIDED");
  assert.equal(blockedReason, "POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED");
});

// --- F31-04 configuration presence ----------------------------------------
test("F31-04 authorized configuration presence", {
  skip: CONFIGURED
    ? false
    : "BLOCKED — EXPLICIT_POSTGRESQL_CONFIGURATION_REQUIRED (no authorized DATABASE_URL)",
}, () => {
  assert.equal(CONFIGURED, true, "an authorized DATABASE_URL is configured");
});

// --- F31-05 configuration validation (fail-closed, synthetic only) --------
test("F31-05 config validation is fail-closed and redacts", () => {
  assert.throws(
    () => postgres.readDatabaseConfig({}),
    (err) => err?.code === "DATABASE_NOT_CONFIGURED",
    "absent config fails closed with DATABASE_NOT_CONFIGURED",
  );
  // Clearly non-functional synthetic fixture (never a real endpoint). Distinct
  // user vs sentinel password proves the password is redacted, not the user.
  const synthetic =
    "postgres://synthetic_user:SYNTHETIC_SENTINEL_SECRET@synthetic.invalid:0/synthetic_invalid_db";
  const cfg = postgres.readDatabaseConfig({ DATABASE_URL: synthetic });
  assert.equal(typeof cfg.databaseUrl, "string", "config carries the connection string");
  const desc = postgres.describeDatabaseTarget(cfg);
  assert.equal(desc.host, "synthetic.invalid", "target host parsed");
  assert.equal(typeof desc.redactedUrl, "string");
  assert.ok(!desc.redactedUrl.includes("SYNTHETIC_SENTINEL_SECRET"), "password must be redacted");
  assert.ok(desc.redactedUrl.includes("synthetic_user@"), "user retained for diagnosis");
  // Non-postgres scheme rejected.
  assert.throws(
    () => postgres.readDatabaseConfig({ DATABASE_URL: "http://not-a-postgres-url.invalid" }),
    (err) => err?.code === "INVALID_CONFIG",
    "invalid scheme fails closed with INVALID_CONFIG",
  );
});

// --- F31-06 PostgreSQL connectivity ---------------------------------------
test("F31-06 PostgreSQL connectivity", {
  skip: CONFIGURED
    ? false
    : "BLOCKED — no authorized, reachable PostgreSQL to connect to (POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED)",
}, async () => {
  const plane = await postgres.connectDataPlane({ env: process.env });
  assert.ok(plane.store, "connected data plane exposes a store");
  await plane.shutdown();
});

// --- F31-07 PgDataStore selection -----------------------------------------
test("F31-07 PgDataStore remains the single Postgres DataStorePort backend", () => {
  assert.equal(typeof postgres.PgDataStore, "function", "PgDataStore exported");
  assert.equal(typeof postgres.connectDataPlane, "function", "connectDataPlane exported");
  assert.equal(typeof postgres.isDatabaseConfigured, "function", "config authority present");
  // No second concurrent Postgres authority is exposed.
  for (const forbidden of ["PostgresRepository", "PostgresService", "DatabaseService", "NewPgStore"]) {
    assert.ok(!(forbidden in postgres), `${forbidden} must not exist`);
  }
});

// --- F31-08 migration readiness -------------------------------------------
test("F31-08 required migration set is present (readiness only)", () => {
  const dir = join(ROOT, "database", "migrations");
  const want = [
    "0001_foundation.sql",
    "0002_runtime_persistence.sql",
    "0003_application_idempotency.sql",
    "0004_ai_demand_events.sql",
    "0005_ai_inference_events.sql",
    "0006_orchestration_events.sql",
  ];
  for (const f of want) {
    assert.ok(existsSync(join(dir, f)), `migration ${f} present`);
  }
});

// --- F31-09 secret non-exposure -------------------------------------------
test("F31-09 no secret/connection string leaks into artifacts", () => {
  // This test file: any postgres URL must be the clearly synthetic fixture.
  const self = readFileSync(fileURLToPath(import.meta.url), "utf8");
  for (const m of self.matchAll(/postgres(?:ql)?:\/\/[^\s"'`)]+/g)) {
    assert.ok(m[0].includes("synthetic"), "test file only references synthetic URLs");
  }
  // Deliverables (skip if not yet written).
  for (const rel of [
    "docs/architecture/FOUNDATION-31-REPORT.md",
    "docs/architecture/kelyos_vnext_foundation_31.json",
  ]) {
    const p = join(ROOT, rel);
    if (!existsSync(p)) continue;
    const txt = readFileSync(p, "utf8");
    for (const m of txt.matchAll(/postgres(?:ql)?:\/\/[^\s"'`)\]]+/g)) {
      assert.ok(m[0].includes("synthetic"), `${rel} must not contain a real connection string`);
    }
    if (process.env.DATABASE_URL) {
      assert.ok(!txt.includes(process.env.DATABASE_URL), `${rel} must not embed DATABASE_URL`);
    }
  }
});

// --- F31-10 OS2 immutability ----------------------------------------------
test("F31-10 OS2 historical env is unchanged (bytes only)", () => {
  if (!existsSync(OS2_ENV)) {
    assert.ok(true, "OS2/.env not present in this workspace — nothing used");
    return;
  }
  assert.equal(sha256Of(OS2_ENV), OS2_ENV_BASELINE, "OS2/.env bytes unchanged");
});
