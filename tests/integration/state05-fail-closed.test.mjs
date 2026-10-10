// STATE-05 — fail-closed durability + TLS configuration proof (Phase 8 / Phase 7).
//
// Proves the runtime distinguishes "no database configured" from "durability is
// required" and FAILS CLOSED rather than silently degrading to memory (I11), and
// that PostgreSQL TLS is env-driven and SECURE BY DEFAULT (verification is never
// implicitly disabled). These run WITHOUT a live database: the fail-closed path is
// exactly the point (a real boot refusal), so no result is faked.
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { startService, selectPersistencePlan } from "../../services/api/dist/server.js";
import { postgres } from "../../packages/data/dist/index.js";

describe("STATE-05 Phase 8 — persistence selection is explicit and fail-closed", () => {
  it("selects memory ONLY when durability is not required and no DB is configured", () => {
    assert.deepEqual(selectPersistencePlan({}), { kind: "memory" });
  });

  it("selects postgres when a DATABASE_URL is configured (even without durable flag)", () => {
    assert.deepEqual(selectPersistencePlan({ DATABASE_URL: "postgres://u@h/db" }), { kind: "postgres" });
  });

  it("FAILS CLOSED when durability is required and no DB is configured (I11)", () => {
    assert.deepEqual(selectPersistencePlan({}, { durable: true }), { kind: "fail-closed", reason: "DATABASE_NOT_CONFIGURED" });
    // an explicit production NODE_ENV also requires durability
    assert.equal(selectPersistencePlan({ NODE_ENV: "production" }).kind, "fail-closed");
    // KELYOS_DURABLE=1 likewise
    assert.equal(selectPersistencePlan({ KELYOS_DURABLE: "1" }).kind, "fail-closed");
  });

  it("an injected store always wins (test harness path)", () => {
    assert.deepEqual(selectPersistencePlan({}, { store: {} }), { kind: "injected" });
  });

  it("startService rejects in durable mode with no database — never a memory fallback", async () => {
    await assert.rejects(
      () => startService(0, { durable: true, env: {} }),
      (e) => e && e.code === "DATABASE_NOT_CONFIGURED",
      "durable + absent DATABASE_URL must throw, not boot memory",
    );
  });

  it("startService rejects when a configured database is unreachable — no silent memory (I11)", async () => {
    await assert.rejects(
      () => startService(0, { env: { DATABASE_URL: "postgres://u@127.0.0.1:1/kelyos", PGPOOL_CONNECT_TIMEOUT_MS: "1200" } }),
      (e) => e instanceof Error,
      "a configured-but-down DB must fail the boot, not degrade to memory",
    );
  });
});

describe("STATE-05 Phase 7 — PostgreSQL TLS is env-driven and secure by default", () => {
  it("no PGSSLMODE => no explicit TLS (unchanged default)", () => {
    assert.equal(postgres.readTlsConfig({}), undefined);
    assert.equal(postgres.readTlsConfig({ PGSSLMODE: "disable" }), undefined);
  });

  it("require => TLS with certificate verification ON by default", () => {
    const tls = postgres.readTlsConfig({ PGSSLMODE: "require" });
    assert.equal(tls.mode, "require");
    assert.equal(tls.rejectUnauthorized, true, "verification is not implicitly disabled");
  });

  it("verification is only relaxed under an explicit dev opt-in flag", () => {
    const insecure = postgres.readTlsConfig({ PGSSLMODE: "require", PGSSL_INSECURE: "1" });
    assert.equal(insecure.rejectUnauthorized, false, "documented development-only relaxation");
  });

  it("verify-full always keeps verification ON, even if the insecure flag is set", () => {
    const vf = postgres.readTlsConfig({ PGSSLMODE: "verify-full", PGSSL_INSECURE: "1" });
    assert.equal(vf.mode, "verify-full");
    assert.equal(vf.rejectUnauthorized, true, "verify-full is never downgraded");
  });

  it("an unknown PGSSLMODE fails closed (INVALID_CONFIG)", () => {
    assert.throws(() => postgres.readTlsConfig({ PGSSLMODE: "bogus" }), (e) => e.code === "INVALID_CONFIG");
  });

  it("readDatabaseConfig surfaces the TLS material", () => {
    const cfg = postgres.readDatabaseConfig({ DATABASE_URL: "postgres://u@h/db", PGSSLMODE: "require", PGSSL_CA: "-----BEGIN CERTIFICATE-----" });
    assert.equal(cfg.ssl.mode, "require");
    assert.equal(cfg.ssl.ca, "-----BEGIN CERTIFICATE-----");
  });
});
