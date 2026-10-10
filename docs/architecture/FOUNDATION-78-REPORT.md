# FOUNDATION-78 — COGNITIVE OBJECTIVE → REASONING TASK BOUNDARY

## STATUS
`FOUNDATION-78 = COMPLETE`. An explicit, deterministic, NON-AUTHORITATIVE boundary now
connects an ACCEPTED `CognitiveObjective` (F74) to a `ReasoningRequest` consumable by the
EXISTING cognitive planner (F60/F61), with NO new execution authority, NO implicit
autonomy, NO second hash, NO new store, and ZERO new LLM calls. All FOUNDATION-78 unit,
integration, architecture-guard, and LIVE Neon proofs are green. FOUNDATION-79 is NOT
started.

## VERDICT
`A — RUNTIME + DURABILITY PROVEN`.
The Objective → Reasoning Request boundary is proven at the contract level (pure unit), at
the runtime level (in-process integration driving the real F77→F76→F74→F78 chain), and at
the durable level (physical Neon shutdown/reopen reconstructs a byte-identical request from
a durable accepted objective). No `SKIP` was counted as a `PASS`.

## MISSION
Establish the intermediate, deterministic representation between `CognitiveObjective` (F74)
and the planner (F60/F61), describing ONLY *what KelyOS must try to resolve*, never *how it
is authorized to act*, while respecting `COGNITIVE OBJECTIVE ≠ REASONING TASK ≠ PLAN ≠
AUTHORIZATION ≠ EXECUTION` and `LLM/PLANNER/TASK/PLAN ≠ AUTHORITY`. Extend F56/F60/F61 and
the F69–F77 cognitive chain. Do not start F79.

## INSPECTION
Full inspection (mission §1) before design:
- `CognitiveObjective` (F74, `cognitive.ts` 2153) + its fail-closed validator
  `validateCognitiveObjective` (re-derives `objectiveId` via the ONE hash), the single
  fingerprint `computeObjectiveHash`, `buildCognitiveObjective`, `deriveObjectiveId`,
  `normalizeSlots`, `CognitiveObjectiveSlot`, `CognitiveObjectiveProvenance`, and
  `CONTEXT_READINESS_STATES = [READY, BLOCKED_CONFLICT, INSUFFICIENT_EVIDENCE]`.
- F75/F76/F77 contracts (proposal / candidate / acceptance gate / LLM-proposal parser).
- `CognitiveContext` (F56, `cognitive.ts` 270) — the assembled context, not an objective
  projection.
- F60 `PlanProposal` / `PlannerStep` (`planner.ts`) — the LLM plan OUTPUT, not the request.
- F61 runtime `cognitive-planner.ts` — `CognitivePlanParams` already carries
  `objective: string` (free text) + `cognitiveObjective?: CognitiveObjective | null`
  (consumed as deterministic scope DATA only).
- F10 `Goal` / `Plan` / `PlanStep` (`index.ts` 740/746) — `Goal` carries
  `OrchestrationLimits` (maxSteps/maxCycles) and feeds the execution loop.
- Architecture guards (up to 14al) and the F60/F61/F74–F77 tests.

## EXISTING CONTRACTS REUSED
No existing contract could represent the boundary as-is, but every AUTHORITY was reused
rather than duplicated (mission §8/§13/§15):
- `hashContent` (F18) — the single hash authority.
- `validateCognitiveObjective` + `computeObjectiveHash` (F74) — fail-closed validation and
  the objective fingerprint (tenant-bound, hash-bound, reconstructible).
- `CONTEXT_READINESS_STATES` (F73) — the readiness vocabulary (no parallel state invented).
- `CognitiveObjectiveProvenance` (F75) — provenance carried, never re-modelled.
- `CognitivePlanParams` (`objective` + `cognitiveObjective`) — the planner is consumed
  through its EXISTING input shape; the planner, gateway, governor and agent runtime were
  NOT modified (mission §11).

## NEW CONTRACT JUSTIFICATION
`NEW CONTRACT JUSTIFIED — ReasoningRequest` (minimal, inert). Architectural proof:
1. `CognitiveObjective` cannot BE the request: §2 doctrine requires
   `COGNITIVE OBJECTIVE ≠ REASONING TASK`; reusing it would fuse the two.
2. `PlanProposal` (F60) is the LLM plan OUTPUT, not the WHAT-to-solve input.
3. `Goal`/`Plan` (F10) are execution-coupled (`OrchestrationLimits`, steps, dispatch);
   reusing them imports *HOW to act* (forbidden §7) and fuses TASK with PLAN/EXECUTION (§2).
4. `CognitiveContext` (F56) is the assembled context, not an objective projection.
So a new, minimal projection type was required. It carries ONLY the WHAT-to-solve fields
and reuses every authority above — it adds no LLM, no authority, no execution, no store.

## ARCHITECTURE
`packages/contracts/src/cognitive.ts` — the PURE `ReasoningRequest` boundary (no IO, clock,
model, provider). `services/api/src/reasoning-request.ts` — a THIN pure compositor
(`buildReasoningRequest`, `plannerInputFromReasoningRequest`) that reuses the contract and
makes ZERO LLM calls. No HTTP route was added; no module was newly wired into the server.
Mandated pipeline: `F77 proposal → F76 acceptance → F74 objective → F78 reasoning request →
existing planner boundary`.

## OBJECTIVE BOUNDARY
`toReasoningRequest(objective, { tenantId, readiness?, provenance? })` accepts ONLY an
accepted `CognitiveObjective`. Fail-closed (`§5`): rejects an absent / invalid / tampered
(§8 hash-mismatch) / foreign-tenant objective. It explicitly REFUSES a non-accepted input
shape carrying `proposal|draft|candidateHash|proposalHash|proposalId|acquisitionHash` (or a
`status` without an `objectiveId`) → `OBJECTIVE_NOT_ACCEPTED`, so an `ObjectiveCandidate`, an
`ObjectiveProposal`, or raw LLM output cannot bypass the F76 acceptance gate (§4). The only
valid entry is a post-F76 objective.

## REASONING REQUEST
The inert representation (`REASONING_REQUEST_VERSION = f78.1`) carries exactly:
`requestId, tenantId, objectiveId, taskType, subject, slots, scopeIsExhaustive, readiness,
provenance, objectiveHash, requestHash`. It has NO tools / permissions / authorization /
execution / agent / autonomy / risk / credentials / actions fields (§7). `semantic fields`
(`taskType`, `subject`, `slots`, `scopeIsExhaustive`) are consumed VERBATIM from F74 (§13).
`reasoningRequestObjectiveStatement` derives a deterministic WHAT-to-solve string from the
structured fields only (invents nothing, grants nothing).

## F74 INTEGRATION
F74 remains the semantic authority. F78 never redefines `subject`/`taskType`/`slots`/
`scopeIsExhaustive`; the request copies them and re-uses `computeObjectiveHash` for the
objective fingerprint. The `reasoning-request.ts` compositor calls no
`buildCognitiveObjective`/`normalizeCognitiveObjective`/`scopeConflictsToObjective` (asserted
by guard 14am) — the transformation is structural, never a semantic reinterpretation.

## F76 INTEGRATION
F76 remains the acceptance authority. The integration + durable tests derive an accepted
objective through `admitObjectiveCandidate → acceptedObjectiveForScope` and feed ONLY that
result into F78. F78 imports NO accept/admit/gate function (guard 14am) and, per §14, never
calls F77 directly; acceptance is exclusively F76's.

## F77 INTEGRATION
The mandated chain `F77 → F76 → F74 → F78` is proven end-to-end: a governed LLM proposal
(F77, the ONLY segment that reaches the model) → F76 acceptance → F74 objective → F78
`ReasoningRequest`. A recording provider confirms the F78 segment contributes ZERO model
calls; the LLM is used only in the F77 part (§19).

## F73 READINESS
F78 does NOT replace F73. The `readiness` field is a VERBATIM passthrough of the F73 state
against the existing `CONTEXT_READINESS_STATES` vocabulary (an unknown state is rejected —
no parallel vocabulary). `isReasoningPreparable` reports readiness WITHOUT mutating it:
`READY` stays preparable, `BLOCKED_CONFLICT`/`INSUFFICIENT_EVIDENCE` stay not-preparable and
NEVER normalize to READY. F78 never resolves a conflict (§12). Proven by unit U-11/U-12 and
integration/durable blocked-state cases.

## PROVENANCE
`CognitiveObjectiveProvenance` is carried unchanged for traceability (`request → objective →
acceptance → proposal → conversation/source`) and defaults to `null` when none is supplied —
never fabricated. Provenance is informative and never a permission (§15); no parallel
provenance system exists (guard 14am; unit U-10).

## HASH INTEGRITY
One hash authority only: `requestHash = hashContent(reasoningRequestCore)`, `requestId =
reasoning_request_<that hash>`, and `objectiveHash = computeObjectiveHash(objective)` (F74).
No `createHash`/`crypto`/second canonical convention anywhere (guard 14am). The hash is
deterministic, tenant-bound, canonical-derived, reconstructible, and time-independent. Proven
by unit U-2 (same input → same hash), U-13 (reconstructible), and durable E2 (survives a
physical restart).

## TENANT ISOLATION
The tenant is the ACCEPTED objective's tenant — the authoritative source — never a
model/client value (§6). A foreign `expectedTenant` (`OBJECTIVE_TENANT_MISMATCH`) and a
missing authoritative tenant (`TENANT_INVALID`) fail closed. Proven by unit U-3/U-4,
integration §6, and durable E4.

## LLM USAGE
`NEW_LLM_CALLS = 0` (§10). F78 performs no model, gateway, provider, or endpoint call; the
existing planner remains the sole place an LLM reasons. The integration test asserts the
provider call count is unchanged across the whole F78 build + planner-composition path.

## EXECUTION SAFETY
No execution door is opened (§14): the compositor calls no `runAgent`/`runCognitiveAgent`/
`runOrchestration`/`ToolExecutor`/`ToolPlane`/executor, mutates no business data, touches no
filesystem, network, or code-exec. `Task ≠ Authorization`, `Plan ≠ Execution Authorization`:
the request carries no authority field whatsoever (guard 14am; unit U-0; integration §12).

## PERSISTENCE
`NEW_TABLES = 0`, `NEW_STORES = 0`, `NEW_MIGRATIONS = 0` (§16). No `ReasoningRequest` is
persisted; durability comes naturally from the EXISTING durable objective the request
projects (proven by reconstructing an identical request from durable Neon after a restart).
No new persistence was required, so the §16 STOP-branch was never triggered.

## TESTS
- `tests/unit/foundation-78-reasoning-request.test.mjs` — **15 / 15 pass, 0 skipped**
  (mission §18 A–I: valid, determinism, tenant, invalid, missing, scope, provenance,
  readiness, no-execution + reconstructible hash; §4 non-accepted refusal; §8 forged id).
- `tests/integration/foundation-78-reasoning-request.test.mjs` — **5 / 5 pass, 0 skipped**
  (§19: F74 accepted objective → F78 request → planner boundary with 0 F78 LLM calls; §4
  bypass refused; §6 cross-tenant; §8 deterministic reconstruction; §12 blocked preserved).
- Full unit F74–F78 + guards: 131/131. Full suite numbers in REGRESSION.

## LIVE PROOFS
- **Durable Neon** `tests/database/foundation-78-durable-reasoning.test.mjs` — **5 / 5 pass,
  0 skipped** (probe DATABASE_URL then REAL reads): E0 seed / E1 reconstruct accepted
  objective → request / E2 physical `shutdown()` + reopen re-produces the IDENTICAL
  `objectiveId` + `requestHash` + `requestId` / E3 forged `objectiveId` refused / E4 foreign
  tenant refused. Never a Map, never a simulated restart, never BLOCKED-as-PASS.
- **Real LLM (F77 segment of the chain)**: `foundation-77-real-llm.test.mjs` probe reported
  `backendReachable=true, modelAvailable=true` during the F68→F78 chain run; the LLM is used
  ONLY in the F77 part.

## ARCHITECTURE GUARDS
Added guard `14am` (mission §21): asserts the F78 compositor (a) calls no gateway/LLM/model
endpoint, (b) reaches no agent runtime/executor/business mutation/fs, (c) imports no
accept/admit gate (cannot bypass F76), (d) declares no second hash authority, (e) never
re-mints/re-scopes the objective (no semantic reinterpretation), (f) performs no network/env
access and registers no new HTTP route, and (g) flows through the existing barrel. No
existing guard was weakened. Architecture guard suite: **39 / 39 pass**.

## REGRESSION
- `tsc -b` → exit `0`.
- Architecture guards → 39/39.
- F74–F78 unit + guards → 131/131. Full unit suite → **1343 tests, 1340 pass, 0 fail, 3
  pre-existing SKIPS** (F30/F31, unrelated to F78).
- F68 → F78 cognitive-chain integration → **89 / 89 pass, 0 skipped** (real Ollama was
  reachable so the F77 live-LLM proof ran live).
- Durable chain F70 → F78 over live Neon (concurrency 1) → **45 / 45 pass, 0 skipped**.
- Full integration glob (memory runtime, `--test-concurrency=1`) → **508 pass / 1 fail / 27
  pre-existing SKIPS**. The single failure is the pre-existing `foundation-60-planner`
  `P2 (LLM unavailable OR real LLM succeeds)` — a real-Ollama HTTP **timing** case under the
  long serial run; it passes **8/8 in isolation**. It is ambient Ollama-state coupling,
  independent of F78 (F78 touches neither the planner nor the gateway — proven by guard
  14am). No `SKIP` counted as a `PASS`; skips are pre-existing and documented.

## SECURITY
Secret scan over every touched file (`cognitive.ts` F78 block, `reasoning-request.ts`, the
three F78 test files, `architecture.test.mjs`): **0 credential-shaped hits**. No secret or
secret-bearing prompt; the durable tests read `DATABASE_URL` only from `process.env` via
`--env-file` (never inline). No tenant is ever supplied by the LLM (tenant comes from the
accepted objective); the objective/task grants no permission or authorization; no user data
is turned into a system instruction (F78 makes no prompt).

## LIMITATIONS
Classification (mission §24):
- Objective → Reasoning Request boundary: **RUNTIME-PROVEN** and **DURABLE-PROVEN**.
- Determinism / hash integrity / tenant fail-closed / non-accepted refusal / readiness
  preservation: **PROVEN**.
- Planner consumption: **CONTRACT-PROVEN + RUNTIME-PROVEN** — the request composes the
  planner's EXISTING `{ objective, cognitiveObjective }` input; F78 does not exercise a real
  planner inference (the planner already owns it, F61-proven).
- **NOT** claimed as proven: `AUTONOMY`, `REASONING QUALITY`, `PLANNING CORRECTNESS`. F78
  proves ONLY the Objective → Reasoning Request boundary.

## NOT IN SCOPE
No planner/governance/gateway/agent-runtime modification; no new LLM call or provider; no
acceptance/authorization/execution logic; no new table/store/migration; no new public HTTP
route/API; no entity/semantic transformation of the objective; no autonomous loop; no new
business capability. FOUNDATION-79 is not started.

## NEXT FOUNDATION
`NEXT_FOUNDATION = FOUNDATION-79` — **NOT started** (per §28). F78 was not made an
autonomous agent and no autonomous loop was introduced.

## STOP
```
FOUNDATION-78 = COMPLETE
VERDICT = A — RUNTIME + DURABILITY PROVEN
NEXT_FOUNDATION = FOUNDATION-79
STOP = TRUE
```
The single mandated chain is closed:
`ACCEPTED COGNITIVE OBJECTIVE → DETERMINISTIC REASONING REQUEST → EXISTING PLANNER BOUNDARY`.
No authority, no execution door, no new LLM call, no new store was added. STOP.
