// FOUNDATION-35 — e2e ENVIRONMENT ISOLATION helper (test-only, no production code).
//
// KelyOS vNext owns EXACTLY ONE real PostgreSQL durability proof: the governed
// chain certified by FOUNDATION-29/30/34 (via connectDataPlane -> PgDataStore).
// The older governed-business e2e suites (F02/F03/F05..F11) are
// INFRASTRUCTURE-INDEPENDENT: they assert fresh-store semantics (counts start at
// 0, fixed tenants usable without external seeding, per-suite isolation) and are
// NOT PostgreSQL proofs.
//
// FOUNDATION-34 measured that an AMBIENT DATABASE_URL silently flips these suites
// onto a SHARED live database (services/api resolveBackend auto-selects
// PgDataStore when isDatabaseConfigured(process.env)), producing environment-
// caused FALSE NEGATIVES (polluted global counts, unseeded-tenant FK 23503, run-
// order coupling) — never a real durability defect. FOUNDATION-35 §6 requires that
// a suite NOT needing PostgreSQL must not become PostgreSQL-dependent merely
// because DATABASE_URL exists.
//
// This helper makes that independence EXPLICIT by REUSING the single existing,
// already-documented capacity `StartOptions.env` ("Override the environment used
// to detect DATABASE_URL (tests)") — no new execution architecture (§9/§14). It
// returns a copy of the environment with DATABASE_URL removed, so startService
// ALWAYS resolves the deterministic in-memory backend regardless of the ambient
// environment, while leaving every OTHER variable intact (Ollama host, etc.).
//
// SECRET HYGIENE: nothing is read from OS2, printed, copied or persisted. Only the
// presence/absence of the DATABASE_URL KEY is manipulated.
export function deterministicEnv(env = process.env) {
  const { DATABASE_URL, ...rest } = env;
  return rest;
}
