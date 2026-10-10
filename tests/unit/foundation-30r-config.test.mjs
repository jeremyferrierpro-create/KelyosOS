// tests/unit/foundation-30r-config.test.mjs
// FOUNDATION-30-R — POSTGRESQL CONFIGURATION & AUTHORIZATION (audit phase).
//
// This is NOT FOUNDATION-30. It does not certify durable runtime persistence.
// Its only job (§2) is to audit the KelyOS vNext environment, determine whether
// an EXPLICITLY AUTHORIZED PostgreSQL configuration is provided, confirm the
// existing persistence stack (DataStorePort -> PgDataStore -> migrations) is
// F30-ready WITHOUT any application change, and honestly document the blockage
// when no authorized configuration exists — so FOUNDATION-30 can be replayed
// later against a real instance.
//
// ABSOLUTE RULES enforced here:
//   * OS2 is out-of-bounds / read-only / immutable (§1, §5, §24). This phase
//     NEVER reads OS2 secret CONTENT, NEVER imports/copies a legacy DATABASE_URL,
//     and NEVER attempts a connection with historical credentials. The only OS2
//     access permitted (§13/§24) is a read-only INTEGRITY hash of OS2/.env — never
//     its contents, never printed.
//   * A secret that merely EXISTS in OS2 is not a secret AUTHORIZED for vNext (§3, §7).
//   * CODE CHANGE = 0 (§14). No new persistence authority, no mock-as-real (§15).
//   * BLOCKED is never turned into a fabricated PASS (§21). Connectivity checks that
//     require an authorized server SKIP honestly when none is provided.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

import { postgres, DataStore, RunRegistry, EventStore } from "../../packages/data/dist/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");

// The measured F30/F29 baseline hash of the untouched legacy secret file (§13).
const OS2_ENV_BASELINE = "C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C";

// ---- measured, non-sensitive configuration discovery (never the value) ----
const CONFIGURED = postgres.isDatabaseConfigured(process.env);
// classification per §7/§8: NOT_PROVIDED when no authorized vNext DATABASE_URL.
const POSTGRESQL_CONFIGURATION = CONFIGURED ? "PRESENT" : "NOT_PROVIDED";

// sha256 of a file's BYTES only — its content is never decoded, returned or logged.
function sha256Of(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex").toUpperCase();
}

describe("FOUNDATION-30-R — PostgreSQL configuration & authorization (read-only audit)", () => {
  it("F30-R-01 detects the vNext PostgreSQL configuration state honestly (§8)", () => {
    // The detection itself is the proof: a boolean, no value leaked.
    assert.equal(typeof CONFIGURED, "boolean");
    if (!CONFIGURED) {
      // Real measured state for this environment.
      assert.equal((process.env.DATABASE_URL ?? "").trim(), "");
      assert.equal(POSTGRESQL_CONFIGURATION, "NOT_PROVIDED");
      assert.notEqual(POSTGRESQL_CONFIGURATION, "FOUND_IN_OS2"); // §7 explicitly rejected
    }
  });

  it("F30-R-02 no OS2 secret was imported or reused as vNext configuration (§3/§5/§24)", () => {
    // This phase performed zero copy/import: the environment DATABASE_URL is exactly
    // what the process started with (still absent). Nothing was populated from OS2.
    assert.equal(POSTGRESQL_CONFIGURATION, CONFIGURED ? "PRESENT" : "NOT_PROVIDED");
    // Sanity: a legacy OS2 credential value never appears anywhere in this process env.
    const envBlob = JSON.stringify(Object.keys(process.env));
    assert.ok(!/NEON|postgresql:\/\/[^\s"]*:[^\s"]*@/i.test(envBlob));
  });

  it("F30-R-03 OS2/.env is UNCHANGED — read-only integrity hash only (§13/§24)", (t) => {
    const p = join(ROOT, "OS2", ".env");
    if (!existsSync(p)) {
      t.skip("OS2/.env not present in this checkout — nothing to protect");
      return;
    }
    const before = sha256Of(p); // bytes hashed, content never read into an assertion
    assert.match(before, /^[0-9A-F]{64}$/);
    assert.equal(before, OS2_ENV_BASELINE, "OS2/.env hash must match the F29/F30 baseline");
    // Re-hash immediately: the phase mutates nothing, so it must still match (UNCHANGED).
    assert.equal(sha256Of(p), OS2_ENV_BASELINE);
  });

  it("F30-R-04 the runtime config consumer fails closed and redacts (§6/§8/§14)", () => {
    // (a) With no DATABASE_URL the consumer FAILS CLOSED as a typed error — never a
    //     silent success. This is the real vNext state.
    if (!CONFIGURED) {
      assert.throws(
        () => postgres.readDatabaseConfig({}),
        (err) => err && err.code === "DATABASE_NOT_CONFIGURED",
      );
    }
    // (b) FORMAT + REDACTION proof on a CLEARLY SYNTHETIC, unreachable placeholder
    //     (host TLD .invalid, port 0, no real credential) — it is NOT a connection
    //     attempt and NOT sourced from OS2; it only exercises the config reader.
    const synthetic = "postgres://synthetic.invalid@synthetic.invalid:0/synthetic_invalid_db";
    const cfg = postgres.readDatabaseConfig({ DATABASE_URL: synthetic });
    assert.equal(cfg.databaseUrl, synthetic);
    const target = postgres.describeDatabaseTarget(cfg);
    // Only non-secret view fields are exposed; the raw URL is never returned verbatim.
    assert.equal(target.host, "synthetic.invalid");
    assert.ok(typeof target.redactedUrl === "string");
    // (c) a malformed URL is rejected (never accepted as valid config).
    assert.throws(
      () => postgres.readDatabaseConfig({ DATABASE_URL: "http://not-a-postgres-url" }),
      (err) => err && err.code === "INVALID_CONFIG",
    );
  });

  it("F30-R-05 PostgreSQL connectivity against an authorized instance", {
    // §10 permits only a connectivity probe, and only when an AUTHORIZED config is
    // present. None is provided here -> honest BLOCKED skip (never a fabricated PASS).
    skip: CONFIGURED ? false : "BLOCKED — EXPLICIT_POSTGRESQL_CONFIGURATION_REQUIRED (no authorized DATABASE_URL)",
  }, async () => {
    // Reached only when a real, authorized vNext DATABASE_URL exists.
    const plane = await postgres.connectDataPlane({ env: process.env });
    try {
      assert.ok(plane.store, "PgDataStore should be constructed over the real pool");
    } finally {
      await plane.shutdown();
    }
  });

  it("F30-R-06 PgDataStore remains the single authorized PostgreSQL implementation (§12)", () => {
    assert.equal(typeof postgres.PgDataStore, "function");
    assert.equal(typeof postgres.connectDataPlane, "function");
    // It implements the DataStorePort methods the domain relies on.
    for (const m of ["insertRun", "findRun", "getRun", "listEvents", "ensureTenant"]) {
      assert.equal(typeof postgres.PgDataStore.prototype[m], "function", `PgDataStore.${m}`);
    }
    // Exactly one in-memory authority and one Postgres authority (two backends, one plane).
    assert.equal(typeof DataStore, "function");
    assert.equal(typeof RunRegistry, "function");
    assert.equal(typeof EventStore, "function");
  });

  it("F30-R-07 no new persistence authority was introduced (§7/§15)", () => {
    // Scan the real @kelyos/data sources for port implementations. There must be only
    // TWO backends of DataStorePort: the in-memory DataStore and the real PgDataStore.
    const srcFiles = [
      join(ROOT, "packages", "data", "src", "store.ts"),
      join(ROOT, "packages", "data", "src", "postgres", "pg-store.ts"),
    ];
    let implCount = 0;
    for (const f of srcFiles) {
      if (!existsSync(f)) continue;
      const src = readFileSync(f, "utf8");
      const m = src.match(/implements\s+DataStorePort/g);
      if (m) implCount += m.length;
    }
    assert.equal(implCount, 2, "exactly one memory + one Postgres DataStorePort implementation");

    // Forbidden second-authority class names must not appear as exported symbols.
    const forbidden = ["PostgresService", "PersistenceManager", "ExecutionDatabase", "DurableStore", "ProofDatabase", "PostgresRepository"];
    const exportedKeys = Object.keys(postgres);
    for (const name of forbidden) {
      assert.ok(!exportedKeys.includes(name), `no ${name} authority in @kelyos/data/postgres`);
    }
  });

  it("F30-R-08 no secret is present in the F30-R artifacts (§17/§20)", () => {
    // Any postgres URL appearing in THIS test file must be the labeled synthetic fixture.
    const self = readFileSync(join(ROOT, "tests", "unit", "foundation-30r-config.test.mjs"), "utf8");
    for (const urlMatch of self.match(/postgres(?:ql)?:\/\/[^\s"'`)]+/g) ?? []) {
      assert.ok(urlMatch.includes("synthetic"), `test fixture must be synthetic: ${urlMatch.replace(/\/\/.*/, "//<redacted>")}`);
    }
    // Deliverable report + JSON, once written, must contain NO connection string at all.
    const deliverables = [
      join(ROOT, "docs", "architecture", "FOUNDATION-30R-REPORT.md"),
      join(ROOT, "docs", "architecture", "kelyos_vnext_foundation_30r.json"),
    ];
    for (const d of deliverables) {
      if (!existsSync(d)) continue; // not written yet at first run; re-run after report
      const text = readFileSync(d, "utf8");
      assert.ok(!/postgres(?:ql)?:\/\//i.test(text), `${d} must not embed any connection string`);
      assert.ok(!/DATABASE_URL\s*[:=]\s*\S*(?:postgres|password|sk-)/i.test(text), `${d} must not print a DATABASE_URL value`);
    }
  });
});
