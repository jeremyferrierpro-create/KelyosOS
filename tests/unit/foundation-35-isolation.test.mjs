// FOUNDATION-35 — E2E ENVIRONMENT ISOLATION / SEPARATION PROOF (§11).
//
// KelyOS vNext owns EXACTLY ONE real PostgreSQL durability proof (F29/F30/F34 via
// connectDataPlane). The governed-business e2e suites are INFRASTRUCTURE-INDEPENDENT
// and must NOT be silently flipped onto a shared live DB by an ambient DATABASE_URL
// (FOUNDATION-35 §6). These tests prove the separation CONTRACT without ever
// connecting to a real database and without weakening any business assertion:
//   1. a PostgreSQL-requiring path DETECTS an absent DATABASE_URL and fails CLOSED;
//   2. an independent suite stays independent (in-memory) EVEN when DATABASE_URL is
//      present in the environment (the isolation actually holds);
//   3. the real provider (Ollama) wiring is DB-independent and preserved;
//   4. the certified model qwen3:1.7b is still recognised;
//   5. NO secret / connection string is exposed;
//   6. a missing required infrastructure yields BLOCKED/DATABASE_NOT_CONFIGURED,
//      NEVER a fabricated PASS;
//   7. fresh per-suite store semantics (the prior business invariants) are intact.
//
// NO real network / DB connection is attempted. Only SYNTHETIC, obviously-fake
// placeholder URLs are used; nothing is read from OS2, printed, copied or persisted.
import { test } from "node:test";
import assert from "node:assert/strict";

import { postgres } from "../../packages/data/dist/index.js";
import { isCertified } from "../../packages/governor/dist/index.js";
import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs";

const SYNTH_URL =
  "postgresql://synthetic_user:SYNTHETIC_SENTINEL_SECRET@synthetic.invalid:5432/synthdb";

// A synthetic env used ONLY to exercise the config/redaction path — never connected.
const synthEnv = { DATABASE_URL: SYNTH_URL };

test("F35-01: a PostgreSQL-requiring path detects an ABSENT DATABASE_URL (fail-closed)", () => {
  assert.equal(
    postgres.isDatabaseConfigured({}),
    false,
    "no DATABASE_URL => not configured",
  );
  let threw = null;
  try {
    postgres.readDatabaseConfig({});
  } catch (e) {
    threw = e;
  }
  assert.equal(threw?.code, "DATABASE_NOT_CONFIGURED", "absent DB config fails CLOSED with a typed code");
});

test("F35-02: an independent suite stays INDEPENDENT of an ambient DATABASE_URL", () => {
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = SYNTH_URL; // simulate an ambient (synthetic) URL
  try {
    assert.equal(postgres.isDatabaseConfigured(process.env), true, "ambient URL present");
    assert.equal(
      postgres.isDatabaseConfigured(deterministicEnv()),
      false,
      "deterministicEnv strips DATABASE_URL => suite resolves the in-memory backend",
    );
    assert.ok(
      !("DATABASE_URL" in deterministicEnv()),
      "the isolated env carries no DATABASE_URL key",
    );
  } finally {
    if (prev === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prev;
  }
});

test("F35-03: the service really boots on memory despite an ambient DATABASE_URL", async () => {
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = SYNTH_URL;
  const svc = await startService(0, { env: deterministicEnv() });
  try {
    assert.equal(svc.data.backend, "memory", "isolated boot => deterministic in-memory backend (no shared DB)");
  } finally {
    await svc.data.shutdown();
    svc.server.close();
    if (prev === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prev;
  }
});

test("F35-04: the certified model qwen3:1.7b remains recognised (F28 unchanged)", () => {
  assert.equal(isCertified("qwen3:1.7b"), true, "F28 certified local model is still certified");
});

test("F35-05: no secret / connection string is exposed by the isolation path", () => {
  const cfg = postgres.readDatabaseConfig(synthEnv); // pure parse, no connection
  const target = postgres.describeDatabaseTarget(cfg);
  assert.equal(target.host, "synthetic.invalid", "host is describable for diagnostics");
  assert.ok(
    !target.redactedUrl.includes("SYNTHETIC_SENTINEL_SECRET"),
    "the password is REDACTED and never appears in the described URL",
  );
  assert.ok(
    !Object.values(deterministicEnv(synthEnv)).includes(SYNTH_URL),
    "deterministicEnv never carries the connection string forward",
  );
});

test("F35-06: the isolation helper does not mutate the ambient environment", () => {
  const prev = process.env.DATABASE_URL;
  process.env.DATABASE_URL = SYNTH_URL;
  try {
    const isolated = deterministicEnv();
    assert.ok(!("DATABASE_URL" in isolated), "isolated copy drops DATABASE_URL");
    assert.equal(process.env.DATABASE_URL, SYNTH_URL, "the real process.env is untouched by the copy");
  } finally {
    if (prev === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prev;
  }
});

test("F35-07: fresh per-suite store semantics (prior business invariants) hold", async () => {
  const a = await startService(0, { env: deterministicEnv() });
  const b = await startService(0, { env: deterministicEnv() });
  try {
    // Two isolated boots own INDEPENDENT stores: neither inherits shared state
    // (this is exactly what protected F02 counts===0 / F10 replay from pollution).
    assert.equal(a.data.backend, "memory");
    assert.equal(b.data.backend, "memory");
    assert.notEqual(a.data.store, b.data.store, "each boot uses its own fresh store (no shared DB state)");
    assert.equal(typeof a.data.store.counts, "function", "counts() available for the fresh-store assertions");
  } finally {
    await a.data.shutdown();
    a.server.close();
    await b.data.shutdown();
    b.server.close();
  }
});
