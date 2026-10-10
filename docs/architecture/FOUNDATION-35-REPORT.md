# FOUNDATION-35 — E2E ENVIRONMENT ISOLATION & FULL-SUITE ACTIVATION CLEANUP

## 1. OBJECTIF
Isolate the PostgreSQL environment from the older governed-business e2e suites and
make EXPLICIT which suites need a real DB, which need Ollama, which need a specific
model, and which are infrastructure-independent — WITHOUT touching business/security
invariants, WITHOUT weakening any assertion, and WITHOUT turning a red test green by
mocking / deleting / disabling / masking. One targeted correction, one proof, then STOP.

FOUNDATION-34 is the certified context: `STATUS = ACTIVATED / DURABLE-CERTIFIED`,
`VERDICT = A-DURABLE-CERTIFIED`. F34 disclosed that injecting `DATABASE_URL` GLOBALLY
turned ~9 older e2e tests red. This phase resolves that finding.

## 2. AUDIT INITIAL (§5 — before any modification)
Root mechanism (measured, not assumed): `services/api/src/server.ts` `resolveBackend`
auto-selects the real PostgreSQL plane whenever `postgres.isDatabaseConfigured(env)`
is true, and `isDatabaseConfigured` defaults to `process.env`. Every affected e2e suite
calls `startService(0)` with NO env override, so an ambient `DATABASE_URL` silently
flips them onto the SHARED live Neon database — even though none of them is a
PostgreSQL durability proof (those are F29/F30/F34, which use `connectDataPlane`
directly). `StartOptions.env` is ALREADY documented as the test override capacity
("Override the environment used to detect DATABASE_URL (tests)").

Control measurement: the same e2e files WITHOUT `DATABASE_URL` are green (F05/F08/F09 =
25/25). Therefore the failures are ENVIRONMENT-CAUSED FALSE NEGATIVES, not defects.

## 3. MATRICE DES DÉPENDANCES (§5)
Fresh-store / fixed-tenant determinism = infra-independent; the real provider (Ollama)
is DB-independent; the genuine PostgreSQL proof belongs to INTEGRATION-POSTGRES.

| Suite | PostgreSQL | Ollama | Modèle précis | État partagé | Ordre | Nature | Statut avant F35 (DB globale) |
|-------|-----------:|-------:|--------------:|-------------:|------:|--------|-------------------------------|
| F02   | NON        | non    | non           | OUI (counts/approvals==0, tenant fixe) | partiel | DÉTERMINISTE BUSINESS | rouge (faux négatifs) |
| F03   | NON        | non    | non           | OUI          | partiel | DÉTERMINISTE SLICE | latently vulnérable |
| F05   | NON        | non    | non           | OUI (idempotence) | oui | DÉTERMINISTE BUSINESS | rouge |
| F06   | NON        | non    | non           | OUI          | oui | DÉTERMINISTE TOOL-PLANE | rouge |
| F07   | NON        | oui(demand read) | non  | OUI          | oui | DÉTERMINISTE NO-LLM-FIRST | rouge |
| F08   | NON        | oui(honesty) | OUI (historique) | non     | non | INFERENCE-HONESTY | rouge |
| F09   | NON        | OUI    | OUI (historique) | non          | non | OLLAMA-INTEGRATION | rouge |
| F10   | NON        | non    | non           | OUI (replay/counts) | oui | DÉTERMINISTE ORCH | rouge |
| F11   | NON (accepte memory OU postgres par design) | oui (GATE E/F) | oui (GATE F) | OUI (run counts) | oui | E2E-GOVERNED backend-agnostic | rouge |

Genuine PostgreSQL suites (INTEGRATION-POSTGRES): F29 / F30 / database suite F12 —
explicit `connectDataPlane` probe + BLOCK when absent. Unchanged.

## 4. PROBLÈMES RÉELLEMENT TROUVÉS
- P1 (primary): implicit PostgreSQL flip of infra-independent e2e suites via ambient
  `DATABASE_URL` -> shared-DB false negatives: polluted global counts (F02
  `counts().approvals === 0`), unseeded fixed tenants -> FK 23503 (F02/F10/F11 writes),
  run-idempotence/order coupling on a shared pooler (F10/F11 replay), inference-honesty
  path perturbed (F08/F09).
- P2 (§7 model): F08/F09/F11 reference the historical model name
  `lfm2.5-2.6b-q4_k_m` as their "certified chat model" rather than the F28-certified
  `qwen3:1.7b`. Analysis: it is a VALID certified-but-not-installed reference in the
  registry, so the honest `!certifiedInstalled` -> 503 BLOCKED branch runs correctly and
  the tests NEVER fabricate a PASS. It is a case-C cosmetic staleness, NOT failure-
  causing.

## 5. CORRECTIONS (minimum, §3/§17 — one targeted correction)
- C1: introduced `tests/helpers/e2e-env.mjs::deterministicEnv()` — returns a copy of the
  environment with the `DATABASE_URL` KEY removed (all other vars kept), REUSING the
  existing `StartOptions.env` capacity. No new execution architecture (§9/§14).
- C2: pinned the infra-independent e2e suites to their designed fresh in-memory backend:
  `startService(0, { env: deterministicEnv() })` for F02/F03/F05/F06(both svcs)/F07/F08/
  F09/F10/F11. They now resolve `backend = memory` regardless of ambient env.
- P2 (model): LEFT INTACT deliberately. Rewriting the model name would add an Ollama+
  real-inference coupling to suites that currently (correctly) exercise the fail-closed
  BLOCKED path, exceeding "une correction ciblée" and adding fragility. Recorded as a
  documented limitation (§17) so it can be handled in a dedicated, authorized change.

NO assertion weakened; NO test deleted/disabled; NO skip promoted to pass; NO real PG
replaced by in-memory to SIMULATE a proof (these suites never claimed a PG proof); NO
Ollama replaced by a mock; NO second datastore/authority; OS2 untouched.

## 6. FICHIERS MODIFIÉS
- tests/helpers/e2e-env.mjs (NEW, test-only)
- tests/unit/foundation-35-isolation.test.mjs (NEW, §11 separation proof)
- tests/e2e/foundation-02/03/05/06/07/08/09/10/11.test.mjs (boot pinned to deterministicEnv)

## 7. FICHIERS NON MODIFIÉS
- All production code (services/api, packages/*) UNCHANGED — the flip fix lives entirely
  in the test boot call via an EXISTING option. No contract, Governor, DataStorePort,
  PgDataStore or migration change.
- F29 / F30 / F12 (INTEGRATION-POSTGRES durability proofs) UNCHANGED (§13 intact).
- F15 / e2e-01 / e2e-02 already construct `new DataStore()` explicitly (correctly
  infra-independent) — no change needed.
- OS2/.env — NEVER touched.

## 8. TESTS AJOUTÉS (§11) — foundation-35-isolation.test.mjs (7, all PASS, no network)
- F35-01 PostgreSQL-requiring path detects absent DATABASE_URL (fail-closed).
- F35-02 independent suite stays independent of an ambient DATABASE_URL.
- F35-03 service really boots on memory despite ambient DATABASE_URL.
- F35-04 certified model qwen3:1.7b still recognised (F28 unchanged).
- F35-05 no secret / connection string exposed (password redacted; env drops the key).
- F35-06 helper does not mutate the ambient environment.
- F35-07 fresh per-suite store semantics preserved (two boots own independent stores).

## 9. TESTS EXÉCUTÉS + COMPARAISON BEFORE/AFTER (§12)
tsc -b --force: EXIT 0.
DEFAULT MODE (no global DATABASE_URL — regression configuration):
- BEFORE (F34 baseline): tests 1106 / suites 507 / pass 1061 / fail 0 / skipped 45 / todo 0
- AFTER  (F35):          tests 1113 / suites 507 / pass 1068 / fail 0 / skipped 45 / todo 0
- Delta: +7 tests, +7 pass (the F35 separation tests). Zero regression; skips unchanged.
GLOBAL ACTIVATION (DATABASE_URL injected across the whole suite — the F34-failing case):
- BEFORE (F34): pass 1097 / fail 9.
- AFTER  (F35): tests 1113 / pass 1113 / fail 0 / skipped 0  — FULLY GREEN under real PG.
Architecture guards: 31 / 31 / 0 (intact, both modes).

## 10. F34 NON-RÉGRESSION (§13)
With `DATABASE_URL` active, F29-RT 6/6 PASS and F30-RT 22/22 PASS on real Neon:
WRITE -> COMMIT -> FRESH CONNECTION -> READ-BACK -> ExecutionProof VERIFY OK -> real-RLS
TENANT ISOLATION -> IDEMPOTENCY -> FAIL-CLOSED, no secret persisted. The durable proof is
NOT rewritten; only the non-PG e2e suites were isolated from the ambient DB.

## 11. ARCHITECTURE GUARDS
31/31/0. Single `DataStorePort`/`PgDataStore` authority preserved; no new datastore,
authority, provider or parallel runtime (§4/§14).

## 12. SECRETS (§8)
`DATABASE_URL` never written, printed, copied or committed. Only its KEY PRESENCE is
manipulated by `deterministicEnv`. Tests use an obviously-synthetic placeholder
(SYNTHETIC_SENTINEL / synthetic.invalid), never a real credential, never OS2.
connection-string literal scan on F35 artifacts = 0 (verified).

## 13. PostgreSQL / Ollama / modèle certifié
- PostgreSQL real proof: owned by INTEGRATION-POSTGRES (F29/F30/F34). Unchanged.
- Ollama real provider: DB-independent; F08/F09/F11 keep the real provider wiring;
  BLOCKED != PASS discipline retained when the model is absent.
- Certified model: qwen3:1.7b (F28) remains certified and is asserted by F35-04.

## 14. LIMITATIONS
- L1: the stale `lfm2.5-2.6b-q4_k_m` "certified chat model" references in F08/F09/F11
  are IDENTIFIED (case C) but intentionally NOT rewritten in F35 (would add Ollama/
  real-inference coupling and is not failure-causing). Deferred to a dedicated,
  authorized model-hygiene change. No honesty impact: those paths fail-closed.
- L2: default e2e coverage no longer exercises the HTTP layer against a LIVE PostgreSQL.
  This is the INTENDED isolation (§6/§9): real-PG durability is certified at the store +
  governed-engine level (F29/F30). An opt-in full E2E-GOVERNED-on-PostgreSQL profile is a
  future concern, not part of this single targeted correction.

## 15. CLASSIFICATION (§16)
- PROVEN ......... root cause (resolveBackend/process.env flip), control green-without-DB,
                   guards 31/31, OS2 unchanged, tsc EXIT 0.
- RUNTIME-PROVEN . e2e suites 92/92 green WITH ambient DATABASE_URL; full suite 1113/1113
                   green under global activation; F29 6/6 + F30 22/22 durable still PASS.
- CONTRACT-PROVEN  F35-01..07 separation contract (detect-absent, independence, no-secret,
                   fail-closed, fresh-store isolation).
- BLOCKED ........ none.
- NOT_PROVEN ..... live-DB HTTP e2e (intentionally out of scope; see L2).
- KNOWN/COSMETIC . stale certified-model name (L1), left intact deliberately.

## 16. VERDICT (§17)
Central F35 question — can we cleanly isolate the PostgreSQL environment from the older
e2e suites and make explicit each suite's real infrastructure needs, without changing
business/security invariants? YES, demonstrated with a single targeted, non-weakening
correction and proven by regression in BOTH modes:
- default mode: zero regression (1068 pass, 45 skipped, +7 new tests);
- global PostgreSQL activation: FULL suite green (1113/1113), previously 9 failing;
- F34 durable certification intact; qwen3:1.7b certified; no secret exposed; no authority
  duplicated; no assertion weakened; no infrastructure simulated.

FOUNDATION-35 = COMPLETE
VERDICT = A
STOP = TRUE

## 17. STOP (§18)
FOUNDATION-36 NOT started. No UI, no CRM, no ERP, no new business feature, no model
download, no Figma integration. One phase, one targeted correction, one proof, then STOP.
