# FOUNDATION-29 — DURABLE EXECUTION & PROOF PERSISTENCE INTEGRATION

**Mode:** STRICT / FORENSIC / EVIDENCE-FIRST
**Hierarchy of truth:** real code > real tests > real guards > *measured* infrastructure > reports > hypotheses.
**Verdict:** **B — PARTIAL (CONTRACT-PROVEN integration; real-PostgreSQL durability = BLOCKED).** The §7 read-back + integrity-verification node is proven against the single `DataStorePort` and every fail-closed cause is exercised; the SAME code is wired to prove durability over a live PostgreSQL, but **no reachable, authorized PostgreSQL exists in this environment**, so the main §12 real-infrastructure proof stays honestly **BLOCKED**. Per §32, a green in-memory verification is never promoted to verdict A.
**The single question F29 answers:** *"After a real governed local inference, can the traceability elements (Run, Observation, ExecutionProof, Events) be persisted then re-read deterministically and coherently from the EXISTING PostgreSQL persistence?"* → **The integration + verification node exist and are contract-proven; the real-PostgreSQL re-read is BLOCKED for lack of an authorized server.**
**STOP:** `true` — **FOUNDATION-30 = NOT STARTED.**

---

## 1. État initial (baseline)

Re-measured BEFORE any F29 edit, against the real tree: `tsc -b --force` **EXIT 0**; scoped suite (`node --test tests/{unit,integration,e2e,database}/*.test.mjs`) **1043 tests / 484 suites / 1026 pass / 0 fail / 17 skipped**; architecture guards **30/30/0**. Legacy `OS2/.env` SHA256 `C7EEAF90…5CF5C`. NOTE: bare `node --test` from root must NEVER be used — it descends into the legacy `OS2/OS2/` `.test.js` files and fails; the scoped globs are the only correct harness.

## 2. Audit (forensic, before modification)

Read the whole persistence substrate end-to-end: `packages/data/src/{port.ts,store.ts,runs.ts,events.ts,context.ts,index.ts}` and `postgres/{pool,pg-store,repositories,config,index}.ts`; `services/api/src/{inference-engine.ts,development-loop.ts,server.ts}`; `packages/contracts/src/index.ts` (`ExecutionProof`); migrations `0001/0002/0005/0006`; the DATABASE-REAL suite; the F27/F28 runtime suites; architecture guards up to `14ad`. **Finding:** the substrate is COMPLETE and the governed path ALREADY persists.

## 3. Objectif (single, §3)

Let the F27/F28 governed inference path durably persist its execution state and proof, reusing EXCLUSIVELY the persistence mechanisms already in KelyOS vNext, then prove WRITE → COMMIT → FRESH READ → VERIFY. Nothing more was attempted.

## 4. Autorités de persistance existantes (identified, §6)

`DataStorePort` (packages/data/src/port.ts) is the SINGLE persistence contract with two interchangeable backends: in-memory `DataStore` (mirrors every DDL invariant) and real `PgDataStore` (RLS + per-call tenant transactions). `RunRegistry`, `EventStore`, `ApprovalStore`, `ToolExecutor` are backend-agnostic managers over the port. `PostgresPool.transaction/withTenant` sets `app.tenant_id` (`is_local`). `connectDataPlane` opens pool + health + idempotent migrations. **One authority each — reused, never duplicated.**

## 5. État de la persistance du chemin gouverné (real vs mock)

`runControlledInference` (F08) ALREADY persists, through the injected `DataStorePort`: the **Run** (`create/queue/start/complete|fail`), the append-only **events** (`ai.inference.*` + `run.*` lifecycle), and the derived **ExecutionProof** (`buildInferProof` = `store.getRun` + `store.listEvents`). `server.ts` `resolveBackend` wires the real `PgDataStore` when `postgres.isDatabaseConfigured(env)`. The persisted run id is the deterministic `inferRunId(tenantId, key)`, and the returned `InferenceResult.runId` IS that persisted id.

## 6. PostgreSQL réel — disponibilité mesurée (§31)

`node scripts/probe-postgres.mjs` → `{"status":"BLOCKED","reason":"DATABASE_NOT_CONFIGURED: no DATABASE_URL in the environment"}`. `127.0.0.1:5432` not reachable. The only `DATABASE_URL` present is a **legacy Neon cloud credential inside the read-only `OS2/OS2/.env`** — out-of-bounds per §16/§28 (using it would touch legacy secrets + a cloud dependency, both forbidden). Decision: real PostgreSQL = **BLOCKED**, kept BLOCKED, never faked as PASS.

## 7. Écart réel identifié (the genuine gap)

Two gaps, no more: (a) **no durable READ-BACK + INTEGRITY-VERIFICATION node** exists — the §7 chain ended at "persist", nothing re-read the trace and asserted coherence; (b) the governed path had **never been exercised end-to-end over a real `PgDataStore` with a fresh-connection read-back** (F27/F28 runtime suites use the in-memory store). (b) can only be closed against a live server → BLOCKED here. (a) is a first-class, in-bounds deliverable.

## 8. Contrat d'intégration minimal (defined before coding)

Add exactly ONE node: a **strictly read-only** verifier `verifyDurableExecution(store, ctx, runId)` that takes the SAME injected `DataStorePort`, reads back via `getRun`/`listEvents` ONLY, rebuilds the reused `ExecutionProof` shape, and asserts six coherence checks. It performs NO writes, constructs NO authority, opens NO pool, runs NO SQL/network/env/clock, and re-declares NO contract. Persistence stays a conservation mechanism, never a decision authority (§14).

## 9. Solution retenue

`services/api/src/execution-persistence.ts` (230 lines) — the single integration adapter for gap (a). Rejected alternatives: a proof-table / new `ProofStore` (§4 forbidden), an ORM/repo framework (§4 forbidden), a schema refactor (no schema gap exists — 0002/0005/0006 already carry the `ai.inference.*`/`orchestration.observation` event types and `runs.result`/`idempotency_key`). None needed.

## 10. Ce qui a été réutilisé (not recreated)

`DataStorePort` (the one port), `RunRow`/`RunEventRow`/`TenantContext`/`DataError` types, `isTerminal` + `isKnownEventType`/`RUN_EVENT_TYPES` vocabulary, and the `ExecutionProof` contract — every one reused from its existing single authority. **Zero new authority, zero new contract, zero new table.**

## 11. Ce qui a été ajouté (minimum change, §24)

- 1 source file (`execution-persistence.ts`) exposing `verifyDurableExecution` + a closed `DURABLE_VERIFY_CODES` set (`OK, RUN_NOT_FOUND, TENANT_DENY, TENANT_MISSING, READ_BACK_MISMATCH, PROOF_INCOHERENT, STORE_UNAVAILABLE`) + `DurableProofChecks` / `DurableExecutionVerification`.
- 2 test files, 1 architecture guard (`14ae`). No existing behaviour, schema or authority was modified.

## 12. Preuve principale exigée (write → commit → fresh read → verify)

Designed and wired exactly as required: the runtime suite drives the governed path through a live `PgDataStore`, then reopens a **brand-new independent data-plane connection** (`postgres.connectDataPlane`) and calls `verifyDurableExecution` on it — the strongest durability assertion (§12). **This code is written but executes only when an authorized PostgreSQL is present; in this environment it SKIPS as BLOCKED.** An in-memory object is NOT proof of persistence; the unit suite proves the CONTRACT, not the infrastructure.

## 13. Implémentation (the read-back + verification node)

`verifyDurableExecution` reads back the run + events (each port call is its own tenant-scoped transaction on the real backend), rebuilds `buildProof` identically to `buildInferProof`, then computes checks: `tenantMatches`, `tracePresent`, `eventSeqContiguous` (per-run sequence starts at 1, +1), `eventTypesKnown` (canonical vocabulary), `finalizedCoherent` (`finalized === isTerminal(status)`), `noSecretLeak` (§16 defensive scan of persisted payloads for `prompt`/`database_url`/`password`/`sk-`/`://`). Fail-closed cause mapping: `TENANT_DENY` / `RUN_NOT_FOUND` / `TENANT_MISSING` (from `TENANT_MISSING`/`TRACE_MISSING`) surface the true reason; a leaky-backend tenant mismatch → `READ_BACK_MISMATCH`; event/proof incoherence → `PROOF_INCOHERENT`; any other store error → `STORE_UNAVAILABLE` (never a fabricated OK, never a memory fallback).

## 14. Cohérence avec l'architecture existante

Pure delegation over the injected port; no Ollama/gateway/governor touched; `ExecutionProof` reused (a derived view — there is no proof table, so read-back must rebuild it, exactly as the write path does). Server composition unchanged. Guard 14r still finds exactly ONE `runControlledInference`/`runOrchestration`.

## 15. Sécurité (§16)

The verifier is read-only and secret-free by construction. It never logs/returns connection material; its §16 check asserts no `postgresql://`/`sk-`/raw-prompt ever reached the durable trace (the governed path already omits the prompt from both the persisted event payloads and the idempotency hash). No `DATABASE_URL`/password appears anywhere in this report or in any test output — only `AVAILABLE/UNAVAILABLE/BLOCKED`. The runtime `BLOCKED` string is asserted (F29-RT classification) to contain no connection string.

## 16. Déterminisme / fraîcheur

Read-back mutates nothing (asserted: event count unchanged across two verifies → F29-06). Two verifies return an identical proof. No clock/random used (guard `14ae` forbids `Math.random|randomUUID|new Date|Date.now|performance.now`), so the verifier can never drift or fabricate a timestamp. On the real backend "freshness" is guaranteed structurally: `getRun`/`listEvents` open their own transactions; the runtime suite additionally reads on a reopened connection.

## 17. Gestion des erreurs (fail-closed causes)

Each failure returns a structured code, never a silent null: missing run → `RUN_NOT_FOUND`; cross-tenant → `TENANT_DENY` (RLS authority refuses); missing ctx → `TENANT_MISSING`; tenant-leaky read-back → `READ_BACK_MISMATCH`; non-contiguous seq / unknown event type → `PROOF_INCOHERENT` (with the failed check names in `detail`); infra error → `STORE_UNAVAILABLE`. Exercised by F29-07..F29-12b.

## 18. Ce qui n'a PAS été simulé

PostgreSQL was NOT simulated or mocked and never labelled "PostgreSQL-PROVEN". The runtime suite skips honestly; no in-memory/stub result was promoted to a durability proof (§22). The provider used in the runtime suite is a deterministic SEAM — the variable under test is PostgreSQL durability, not the model (F28 already certified the real `qwen3:1.7b`).

## 19. Tests unitaires (contract behaviour)

`tests/unit/foundation-29.test.mjs` — **F29-01..F29-24** (16 tests / 16 pass / 0 fail): happy read-back + proof reuse/identity, determinism/read-only, no-secret-leak, blocked-run still finalized, idempotent replay one-run, and every fail-closed cause (RUN_NOT_FOUND, TENANT_DENY, TENANT_MISSING, READ_BACK_MISMATCH, PROOF_INCOHERENT, STORE_UNAVAILABLE), plus the closed code-surface and the honesty assertion that the result carries no fabricated durability/backend flag.

## 20. Tests d'intégration (runtime)

`tests/integration/foundation-29-runtime.test.mjs` — **F29-RT-01..05** over a live `PgDataStore`: governed run → verify on a FRESH connection; physical `SELECT` confirmation of the run row + contiguous per-run `run_seq`; §16 no-secret assertion against real persisted payloads; real-RLS cross-tenant refusal; idempotent replay → one physical run. All 5 **SKIP** honestly (DATABASE_NOT_CONFIGURED → BLOCKED); the classification test PASSES in either branch. Suite result: 1 pass / 5 skipped / 0 fail.

## 21. Guard d'architecture ajouté (§20 — only a genuinely new invariant)

**14ae**: the new `execution-persistence.ts` is a NEW source surface in `services/api/src` that the existing inference/loop guards (14o/14r/14ad) do not scan. 14ae asserts it is strictly READ-ONLY on the ONE authority (`getRun`/`listEvents` present; NO write method called), constructs NO authority/pool, runs NO SQL/network/env/fs/clock/random/exec, REUSES `ExecutionProof` + `isKnownEventType`, re-declares NO persistence row/contract, and EXPOSES ONLY the read-back surface. Comment-stripping is used (the F28 pitfall — token scans must strip comments). Architecture suite **30 → 31**; no guard weakened.

## 22. Garants existants préservés

14a/14h/14n/14o/14p/14q/14r/14s/14ad remain green unchanged. The new file trips none of them (no Ollama token, no `from "pg"`, no second `runControlledInference`, not on any fixed file-list scan).

## 23. Régression complète (§25)

`tsc -b --force` **EXIT 0**. Final scoped suite **1066 tests / 502 suites / 1044 pass / 0 fail / 22 skipped**. Delta vs baseline: **+23 tests** (16 unit + 6 runtime + 1 guard), **+18 pass**, **+5 skipped** (the honest BLOCKED runtime skips), fail unchanged at **0**. F28 `qwen3:1.7b` certification (F28-01..13 + F28-RT) still green — nothing removed, disabled or weakened.

## 24. Limitations

- Real-PostgreSQL durability is **BLOCKED**, not proven, in this environment; verdict capped at B until an authorized server is provided and the identical runtime code turns 5 skips into 5 passes.
- The verifier proves coherence of the read-back trace, not cryptographic tamper-evidence of the database itself.
- The runtime suite uses a SEAM provider (durability is the variable); a real-model + real-PG combined proof would require both Ollama (F28, available) and an authorized PostgreSQL (unavailable).

## 25. Ce qui reste à prouver (BLOCKED / NOT_PROVEN / UNKNOWN)

```
Read-back + integrity verification node exists           = PROVEN (contract level, in-memory port)
ExecutionProof reused, no second authority/contract      = PROVEN (guard 14ae + code audit)
Fail-closed causes (deny/notfound/missing/incoherent…)   = PROVEN (F29-07..12b)
No secret/prompt persisted (§16)                         = PROVEN (unit) / RUNTIME-GATED (real SELECT skip)
Governed path writes run+events+proof via DataStorePort  = PROVEN (code) / wired for real PG in server.ts
Fresh-connection read-back over REAL PostgreSQL          = BLOCKED (no authorized/reachable server)
Physical run row + contiguous per-run run_seq on PG      = BLOCKED (runtime skip)
Real-RLS cross-tenant durable refusal on PG              = BLOCKED (runtime skip)
Idempotent replay → one physical run on PG               = BLOCKED (runtime skip)
Vision / Voice / STT / TTS / Figma / CRM / prod runtime   = NOT_PROVEN
```

## 26. Classification d'honnêteté

CONTRACT-PROVEN (the integration + verification behaviour) + BLOCKED (the §12 real-infrastructure proof). Explicitly **NOT** RUNTIME-PROVEN and **NOT** verdict A (§32). No mock/in-memory result is presented as PostgreSQL.

## 27. Vérification des critères d'acceptation

AC1 (only existing authorities reused): PASS (guard 14ae). AC2 (run+events+proof persisted by the governed path): PASS by code/contract. AC3 (fresh read-back + integrity verify over real PG): BLOCKED — code written and honest-skipped. AC4 (§16 no secrets durable): PASS unit / gated runtime. AC5 (no new schema/authority/contract): PASS. AC6 (regression clean, F28 preserved): PASS.

## 28. Hierarchy-of-truth confirmation

Every claim above is backed by real code (audited), a real passing test, a real green guard, or a measured infrastructure probe. The BLOCKED/NOT_PROVEN entries cite the actual probe output; nothing rests on the report prose alone.

## 29. Risques résiduels

Only one: a reviewer could mistake the 16 green unit verifies for a real-durability proof. Mitigated in-module (§22 honesty comment), in the report, in the JSON `blocked` field, and by the runtime suite being the designated (skipped) real-infrastructure gate.

## 30. Recommandation

Provide an authorized, reachable PostgreSQL via `DATABASE_URL` and re-run `npm run probe:db` + the scoped suite; the SAME `foundation-29-runtime.test.mjs` then converts the 5 BLOCKED skips into 5 real PASS assertions, which is the precondition to re-consider a higher verdict. No further code change is needed for that upgrade.

## 31. STOP

```
FOUNDATION-29 = COMPLETE (contract-proven integration; real-PostgreSQL durability BLOCKED)
VERDICT       = B / PARTIAL  (never A — §32)
STOP          = TRUE
FOUNDATION-30 = NOT STARTED
```

Une autorité de persistance. Un nœud de relecture-vérification. Une preuve de contrat, et une preuve PostgreSQL laissée honnêtement BLOCKED. Puis STOP.
