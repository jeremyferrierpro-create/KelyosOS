# FOUNDATION-80 — COGNITIVE REASONING PLANNER BOUNDARY

## STATUS
- Mission: prove that the validated, READY `ReasoningInput` produced by FOUNDATION-79 can feed the EXISTING cognitive planner (F60/F61) and yield a contextualized `PlanProposal` — WITHOUT a new planner, a new authority, a new execution door, or a new acceptance mechanism.
- Result: **COMPLETE**.
- Workspace: `C:\Users\jerem\Desktop\OS2`.
- Chain: F77 → F76 → F74 → F78 → F79 → **F80 → EXISTING PLANNER → PlanProposal** (stops here).
- Files touched (6): `packages/contracts/src/cognitive.ts` (`validateReasoningInput` appended, +116), `services/api/src/cognitive-planner.ts` (extractive refactor exposing `proposeCognitivePlan`; `runCognitiveAgent` now delegates, +157/−87), `services/api/src/reasoning-input-planner.ts` (new F80 compositor, 171 lines), `tests/unit/architecture.test.mjs` (guard 14ao, +55), `tests/unit/foundation-80-planner-boundary.test.mjs` (new, 15 tests), `tests/integration/foundation-80-planner-boundary.test.mjs` (new, 7 tests).

## VERDICT
**A — RUNTIME PROVEN (real chain, real LLM).**
The boundary is proven at runtime end-to-end: F80 unit (**15/15, 0 skipped**) and F80 integration (**7/7, 0 skipped**) where the REAL governed frontier (Ollama `qwen3:1.7b`, no provider injected) drove the EXISTING planner core from a READY `ReasoningInput` to a `validatePlanProposal`-accepted `PlanProposal` in exactly ONE inference. The `ReasoningInput` F80 consumes is itself durable-proven (F79 durable Neon restart 10/10, 0 skipped). No new planner, LLM path, authority, execution door, table, store, or migration was introduced. The verdict rests on executed real-model proofs, not code presence.

## MISSION
Build and prove ONLY this frontier:

```text
F79 REASONING INPUT (READY, validated)
   -> F80 gate (integrity + readiness + tenant + objective; reuse F73/F74/F78/F79)
   -> pre-assembled evidence (NO re-assembly / re-retrieval / re-evaluation)
   -> EXISTING planner core (proposeCognitivePlan: same prompt builder, same AIGateway, same validatePlanProposal)
   -> validated PlanProposal
   -> STOP
```

F80 does NOT build a second planner, execute a plan, open an execution door, or start FOUNDATION-81. Doctrine (`§1`): `ReasoningInput ≠ PlanProposal ≠ Accepted Plan ≠ Authorization ≠ Execution`; `LLM ≠ Authority`; `Planner ≠ Governor`.

## INSPECT-FIRST
Read-only inspection of the mandated surface preceded any change (`§2`): `cognitive-planner.ts` (`runCognitiveAgent` 704–881 was the ONLY exported planner entry; it assembles context internally at `assembleCognitiveContext` 732, evaluates readiness 755, discovers tools 765, builds prompt 783, calls the gateway 802, parses 831, validates 851, then EXECUTES via `runAgent(deps.agent, …)` 870), `planner.ts` (`PLANNER_STATUSES`, `PLANNER_VERSION = "f60.1"`), `CognitivePlanParams`/`CognitivePlannerDeps`, `CognitiveContext` (F56) views, `assembleCognitiveContext` return shape, the F60/F61 tests, F76/F77/F79 harnesses, and guards 14al/14am/14an. Finding: a callable `ReasoningInput → existing-planner → PlanProposal` seam (proposal-only, non-executing) did **not** exist — the only exported planner both re-assembles and executes.

## EXISTING PLANNER REUSED
No new planner was written. The existing prompt builder (`buildPlannerPrompt`), tool discovery (`operator.discover`), the ONE `AIGateway` frontier, the parser (`parseLlmOutput`), and the deterministic `validatePlanProposal` are reused unchanged. A single **extrative refactor** exposes the already-present proposal core as `proposeCognitivePlan(deps, params, assembled)`; `runCognitiveAgent` now DELEGATES to it (one implementation, one path) and retains its own assemble → gate → `runAgent` tail (`cognitive-planner.ts` 704+). `NEW_PLANNERS = 0`. Guard 14 (unchanged) still finds `runAgent(` / `assembleCognitiveContext(` / `validatePlanProposal(` / `operator.discover(` / `principal.tenantId` in the file.

## REASONING INPUT ADAPTER
`packages/contracts/src/cognitive.ts` gains `validateReasoningInput(input, expectedTenantId?)` (F79 block) — a PURE validator that reuses the existing authorities only, in fail-closed order: object presence → tenant (`TENANT_INVALID`/`TENANT_MISMATCH`) → folded `inputId`/`reasoningInputHash` recompute (`INPUT_ID_MISMATCH`/`INPUT_HASH_MISMATCH`) → `ReasoningRequest` readback via `deriveReasoningRequestId`/`computeReasoningRequestHash` → `validateCognitiveContext` + sub-view tenant cross-checks → `validateCognitiveContextReadiness`. No new hash authority. It is the integrity adapter the F80 gate calls before the planner.

## PLANNER INPUT
`services/api/src/reasoning-input-planner.ts::planFromReasoningInput` (171 lines) is a thin, non-authoritative compositor. It imports NO gateway, NO agent runtime, NO context assembler, NO readiness evaluator, NO hash primitive, NO store, NO LLM SDK. It gates (principal → `validateReasoningInput` → READY-only → objective fidelity) then hands the EXISTING `proposeCognitivePlan` core a PRE-ASSEMBLED `PlannerAssembledEvidence` built from the input's own context views + the reused F73 readiness, and the `CognitivePlanParams` objective `reasoningRequestObjectiveStatement(req)` + `cognitiveObjective`. It never re-assembles, re-retrieves, or re-evaluates readiness (`§4`).

## PLANPROPOSAL
The output IS the EXISTING F60 `PlanProposal` contract (`PLANNER_VERSION = "f60.1"`), returned inside a `ReasoningPlanResult` whose `status` reuses the F79 `ReasoningInputStatus` (pre-planner halt) or the F60 `PlannerStatus` (planner outcome). No `ReasoningPlan`/`CognitivePlan`/`ReasoningResult` was created. The proposal stays a PROPOSITION — never accepted, authorized, or executed (`§10`). `NEW_CONTRACTS(domain) = 0`.

## READINESS GATE
Deterministic, never-upgrading (`§5`): only `READY` reaches the planner. `BLOCKED_CONFLICT`/`INSUFFICIENT_EVIDENCE` (and any invalid/tampered/foreign input) halt with `proposal = null` and ZERO planner/LLM calls. Proven in the unit suite (C/D via `craftInput` over an arbitrary valid-folded readiness) and the integration suite (C: F79 refuses to admit a blocked context AND a hand-crafted valid BLOCKED input is refused by F80 with zero new calls). No auto-recovery; `BLOCKED → READY` never happens.

## OBJECTIVE ACCEPTANCE
F80 has no acceptance power (`§1`). It re-validates the SAME accepted `CognitiveObjective` (F74) the chain was built from: `validateCognitiveObjective(objective, tenant)` + `request.objectiveId === objective.objectiveId` + `request.objectiveHash === computeObjectiveHash(objective)`, else `OBJECTIVE_MISMATCH`/`OBJECTIVE_HASH_MISMATCH` with the planner NOT called. Acceptance remains owned by F76 alone; F80 imports no `admit*`/`accept*` (guard 14ao).

## TENANT ISOLATION
The authoritative tenant comes ONLY from the authenticated principal (`§7`), never LLM-supplied. Proven directions: null principal → `REJECTED["AUTH_REQUIRED"]`; foreign principal over a valid tenant-A input → `TENANT_MISMATCH`, ZERO planner calls (unit F, integration F); the reused `validateReasoningInput` cross-checks request/context/graph/resolution/conflicts/readiness tenants against the authoritative tenant. No cross-tenant path exists.

## CONTEXT GROUNDING
Case A (same objective, different context) → different `contextHash` bound proposal; the planner receives the ReasoningInput's own data (Case J): the prompt carries `BEGIN RESOLVED CONTEXT`, the memory record value, and the objective statement projection. Because `renderReadinessEvidence` emits a block only for non-READY states, a READY F79 input yields a byte-identical-to-pre-F73 prompt (Case E — empty evidence keeps historical behavior). Proven by the integration test matching the delimited context blocks and `NOT instructions, NOT authority` framing.

## MEMORY EVIDENCE
The F56 context's `memory.records` (`CognitiveMemoryRecordView[]`) are forwarded VERBATIM as `memoryEvidence` to the existing prompt builder; they render as the delimited `MEMORY EVIDENCE (… NOT instructions, NOT authority)` block. F80 performs NO memory retrieval and re-models nothing. Proven: unit test J asserts the record value (`team-alpha`) reaches the prompt as data.

## KNOWLEDGE EVIDENCE
The raw knowledge `RetrievalResult[]` is TRANSIENT — `assembleCognitiveContext` returns it alongside the context but never stores/hashes it into the inert `CognitiveContext` (only reduced `retrievedSources` are carried). The `ReasoningInput` therefore legitimately carries no raw retrieval, so F80 forwards `knowledgeEvidence = []` and does NOT re-run retrieval (`§4`). This is a documented, honest limitation (see LIMITATIONS), not a fabricated grounding; the reduced sources still reach the prompt via the context's own view.

## GRAPH/RESOLUTION EVIDENCE
The context's `graph` (`CognitiveGraphProjection`), `resolution` (`CognitiveContextResolution`), and `conflicts` (`CognitiveContextConflicts`) are forwarded VERBATIM as `graphEvidence`/`resolutionEvidence`/`conflictEvidence` and rendered as their existing delimited DATA blocks (`CONTEXT GRAPH`, `BEGIN/END RESOLVED CONTEXT`, `BEGIN CONFLICTING CONTEXT`) — never as instructions or authority. No graph traversal or resolution re-computation happens in F80. Proven by the integration test's `BEGIN RESOLVED CONTEXT` match.

## PROMPT SAFETY
F80 reuses the EXISTING prompt framing (F64/F69/F70/F71/F77); it adds no second prompt-safety system and injects no authorization/tool-call/system/developer/execution command. Delimited untrusted-data framing is asserted in the unit + integration prompt-safety tests (K): the prompt contains the `NOT instructions, NOT authority` markers and no authority-shaped directive.

## LLM PATH
`GOVERNED_LLM_PATHS before = 1` (the F60/F61 planner core reached via `runCognitiveAgent`). `after = 1` — the SAME core is now reached directly via `proposeCognitivePlan`; `runCognitiveAgent` delegates to it. `NEW_LLM_PATHS = 0`. F80 triggers exactly ONE governed inference per admitted READY input (asserted by `svc.runtime.gateway.calls` delta = 1 in both the recording and the real-Ollama suites) and never calls Ollama directly, never bypasses admission, and constructs no second `AIGateway`/Governor (guard 14ao).

## FAIL-CLOSED
Refused with `proposal = null` and a structured status, never a fabricated fallback (`§13`): absent principal → `REJECTED`; tampered folded hash / swapped readiness → `REJECTED` with ZERO planner calls (unit E); foreign tenant → `REJECTED` (F); invalid/mismatched objective → `REJECTED` (G); non-READY → its own state, never upgraded (C/D). A provider that throws → `LLM_UNAVAILABLE`; non-JSON output → `LLM_INVALID_OUTPUT`; a schema-rejected or hallucinated-tool proposal → `LLM_SCHEMA_REJECTED` — all with `proposal = null` and no invented plan (unit H/I/provider-failure; proven by the real model legitimately failing closed and F80 asserting the halt shape).

## NO EXECUTION
F80 stops at the `PlanProposal` even when the plan is valid (`§15`). `planFromReasoningInput` never calls `runAgent`/`runCognitiveAgent`, touches no `ToolExecutor`/`ToolPlane`, performs no fs/Git/HTTP mutation, and returns a result object with EXACTLY the keys `[contextHash, errors, ok, proposal, status]` — no `agentRunId`/`run`/`response`/`acceptedPlan`/`authorization` (unit L, integration L; guard 14ao forbids the execution tokens).

## ARCHITECTURE GUARDS
`tests/unit/architecture.test.mjs` **41/41** (40 → 41). Guard **14ao** was added (no existing guard weakened) and scans `services/api/src/reasoning-input-planner.ts` to prove F80 cannot: call `runAgent`/`runCognitiveAgent`/`ToolExecutor`/`@kelyos/runtime`; reach `.gateway`/`AIGateway`/`.infer`; re-implement `buildPlannerPrompt`/`parseLlmOutput`/`validatePlanProposal` (it MUST instead match `proposeCognitivePlan`); re-`assembleCognitiveContext`/`evaluateCognitiveContextReadiness`/`buildCognitiveContext`/`computeReadinessHash`; `admit`/`accept`/re-mint the objective; create a hash (`createHash`/`hashContent`); read env/`fetch`/register a route; export a `CognitivePlan`/`ReasoningPlan`/`ReasoningResult`; or use `proposalToPlan`/`planTemplate`. It MUST match `validateReasoningInput`/`validateCognitiveObjective`/`computeObjectiveHash`/`reasoningRequestObjectiveStatement`/`principal.tenantId` and expose `proposal: PlanProposal | null`.

## TESTS
- Unit `tests/unit/foundation-80-planner-boundary.test.mjs` — **15/15, 0 skipped** (fake recording gateway + minimal `proposeCognitivePlan` deps). Covers `§16`: B READY→proposal + 1 call + `validatePlanProposal` ok; J context grounding; K prompt safety; L no execution (exact result keys); C BLOCKED 0 calls; D INSUFFICIENT 0 calls; E tampered hash / swapped readiness 0 calls; F foreign tenant 0 calls; G invalid objective / null principal; H non-JSON→`LLM_INVALID_OUTPUT`; I hallucinated tool→`LLM_SCHEMA_REJECTED`; provider-throw→`LLM_UNAVAILABLE`; M determinism (contextHash + proposalId + objective statement stable).
- Integration `tests/integration/foundation-80-planner-boundary.test.mjs` — **7/7, 0 skipped**. Suite 1 (deterministic recording provider): A full chain F77→F76→F74→F78→F79→F80 with exactly ONE new governed call, proposal bound to `contextHash` + `validatePlanProposal` ok; J grounding; L no AgentRun; C BLOCKED no admitted input AND 0 planner calls; F foreign 0 calls. Suite 2 (REAL Ollama): R1 boundary live + R2 full chain live (see LIVE PROOFS).
- `§16 M` restart/durability is proven STRUCTURALLY (F80 adds no store; the compositor is a pure function over a reconstructible `ReasoningInput`) and by the reused F79 durable Neon restart (10/10, 0 skipped).

## LIVE PROOFS
- Real Ollama, real frontier (`startService(0,{env:{},model:"qwen3:1.7b"})`, NO provider injected): probe `backendReachable=true, modelAvailable=true`; integration Suite 2 **R1 + R2 both PASS, 0 skipped**. A one-shot proof recorded in `logs/p80_live_proof.txt`: `ADMITTED=ADMITTED OK=true STATUS=LLM_PROPOSAL_ACCEPTED HAS_PROPOSAL=true STEPS=1 VALID=true CALLS=1` — the REAL model produced a `validatePlanProposal`-accepted `PlanProposal` through the EXISTING planner core in exactly ONE inference, with no AgentRun.
- Real Neon: the F79 `ReasoningInput` F80 consumes is durably reconstructible (F78/F79 durable, 10/10, 0 skipped). No mock was ever presented as runtime proof.

## REGRESSION
Executed under real conditions (Windows PowerShell; `node node_modules/typescript/bin/tsc -b`; `--test-concurrency=1`):
- `tsc -b` → exit 0.
- architecture guards → **41/41** (14ao added; none weakened).
- planner-core regression (the refactor touches `runCognitiveAgent`): F60 unit + F60 integration + F60 adversarial + F75 + F76 → **69/69, 0 fail, 0 skipped**.
- F61 real-LLM → **21/21, 0 skipped** (real Ollama; confirms the delegate refactor preserves the executing planner path).
- full unit `tests/unit/*.test.mjs` → **1377 tests, 1374 pass, 0 fail, 3 skipped**. The 3 skips are pre-existing F30/F31 PostgreSQL-connectivity gates (BLOCKED, no authorized `DATABASE_URL`) — ambient infra, unrelated to F80, never counted as PASS.
- F74/F77/F78/F79 integration chain → **28/28, 0 skipped**; F68 lifecycle (unit+integration) → **25/25, 0 skipped**.
- durable F78/F79 (live Neon, `--env-file-if-exists=.env`, concurrency 1) → **10/10, 0 skipped**.
- No SKIP was treated as PASS. No F80-attributable failure was observed; the only non-pass signal is the ambient PG-connectivity gate.

## SECURITY
- Secret scan (Node regex) across the 6 touched files: **0 credential-shaped hits** (`SECRET_SCAN_HITS=0`). No keys, tokens, private keys, DSNs with embedded credentials, or JWTs.
- Tenant isolation, fail-closed behavior, provenance, and hash integrity as above. No `DATABASE_URL` is inlined in source; live DB tests read it via `--env-file-if-exists=.env` at run time. Fixtures use synthetic tenant ids only.

## NEW AUTHORITIES
0 (`NEW_AUTHORITIES = 0`). Integrity reuses F73/F74/F78/F79 validators; hashing reuses the ONE F18 `hashContent`; proposal validation reuses F60 `validatePlanProposal`.

## NEW DOORS
0 (`NEW_EXECUTION_DOORS = 0`). F80 calls no `runAgent`/executor and opens no HTTP route or public API; it is reached only in-process by tests.

## NEW TABLES
0 (`NEW_TABLES = 0`). No schema change.

## NEW STORES
0 (`NEW_STORES = 0`). F80 persists nothing; it is a pure projection over the reconstructible `ReasoningInput`.

## NEW MIGRATIONS
0 (`NEW_MIGRATIONS = 0`).

## NEW CONTRACTS
0 in the DOMAIN (`NEW_CONTRACTS(domain) = 0`) — the output is the EXISTING `PlanProposal`. Only service-layer DTO wrappers were added (`PlannerAssembledEvidence`, `CognitiveProposalResult`, `ReasoningPlanParams`, `ReasoningPlanResult`) and one pure validator (`validateReasoningInput`). Four-part justification (`§3`): (1) `ReasoningInput` cannot be used directly because the only exported planner re-assembles AND executes; (2) `CognitivePlanParams` is not enough because no proposal-only entry accepted pre-assembled evidence; (3) `PlanProposal` already represents the boundary output — nothing new is needed; (4) the existing proposal machinery was reused via an extractive refactor rather than reimplemented.

## LIMITATIONS
- **Knowledge evidence is transient.** The inert `ReasoningInput`/`CognitiveContext` carries only reduced `retrievedSources`, not raw `RetrievalResult[]`. F80 therefore forwards `knowledgeEvidence = []` and does not re-retrieve (`§4`). A future mission that wants raw retrieval inside a proposal is OUT of F80 scope.
- **Reachability honesty.** `buildReasoningInput` is READY-only, so a valid folded-hash non-READY `ReasoningInput` cannot be produced by the F79 producer; the F80 BLOCKED/INSUFFICIENT gate branches are defense-in-depth, exercised in tests via `craftInput` (a legitimate recompute of the existing fold over a real BLOCKED/INSUFFICIENT readiness).
- F80 asserts no REASONING QUALITY or PLANNING CORRECTNESS and no AUTONOMY; the tiny model may legitimately fail closed — the boundary then asserts the halt shape, never a fabricated proposal.

## NOT IN SCOPE
- Executing the `PlanProposal`, producing an `AgentRun`, or any tool use / authorization / plan acceptance.
- A second planner, gateway, governor, retrieval path, prompt-safety system, hash authority, or acceptance mechanism.
- Raw knowledge re-retrieval inside the proposal path; changing the Agent Runtime.
- FOUNDATION-81.

## NEXT FOUNDATION
FOUNDATION-81. NOT started.

## STOP

```text
FOUNDATION-80 = COMPLETE
VERDICT = A — RUNTIME PROVEN (real chain, real LLM)
NEXT_FOUNDATION = FOUNDATION-81 (NOT started)
STOP = TRUE
```

The mission ends exactly at:

```text
REASONING INPUT (READY) -> EXISTING PLANNER CORE -> VALIDATED PLANPROPOSAL -> STOP
```

STOP.
