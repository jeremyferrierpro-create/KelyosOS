# FOUNDATION-79 — COGNITIVE REASONING INPUT ASSEMBLY & READINESS GATE

## STATUS
- Mission: establish the deterministic, non-authoritative boundary between an accepted F78 `ReasoningRequest` and the complete, validated, readiness-safe input the EXISTING cognitive planner (F60/F61) consumes.
- Result: **COMPLETE**.
- Workspace: `C:\Users\jerem\Desktop\OS2`.
- Extends: F56 · F69 · F70 · F71 · F72 · F73 · F74 · F75 · F76 · F77 · F78.
- Files touched (6): `packages/contracts/src/cognitive.ts` (F79 block appended, +249), `services/api/src/reasoning-input.ts` (new compositor, +80), `tests/unit/architecture.test.mjs` (guard 14an, +43), `tests/unit/foundation-79-reasoning-input.test.mjs` (new, +344), `tests/integration/foundation-79-reasoning-input.test.mjs` (new, +181), `tests/database/foundation-79-durable-reasoning-input.test.mjs` (new, +179).

## VERDICT
**A — RUNTIME + DURABILITY PROVEN.**
The boundary is proven at runtime (contract unit + full-chain integration with real Ollama live) and over durable Neon (physical shutdown/reopen reconstructs a byte-identical `ReasoningInput`). No new authority, execution door, LLM call, table, store, or migration was introduced. The verdict rests on executed proofs, not on code presence.

## MISSION
Build and prove ONLY this frontier:

```text
F74 ACCEPTED COGNITIVE OBJECTIVE
             ↓
F78 REASONING REQUEST   +   F56 COGNITIVE CONTEXT (memory/knowledge/graph/resolution/conflicts + contextHash)
             +   F73 READINESS   +   F62/F64/F68 KNOWLEDGE   +   F57/F69 MEMORY   +   F70 GRAPH
             ↓
F79 REASONING INPUT  (readiness-gated: READY only)
             ↓
EXISTING PLANNER BOUNDARY
```

F79 does NOT build an autonomous reasoning engine, a loop, a new RAG/graph/planner, or any execution.

## ARCHITECTURE
F79 is a pure assembler + deterministic gate that sits between F78 and the planner:
- `packages/contracts/src/cognitive.ts` — the `ReasoningInput` contract + `buildReasoningInput` (the sole authority for the boundary: validation, integrity, gating, hashing). It reuses F18 `hashContent`, F74 `validateCognitiveObjective`/`computeObjectiveHash`, F78 `computeReasoningRequestHash`/`deriveReasoningRequestId`, F56 `validateCognitiveContext`, F73 `validateCognitiveContextReadiness`. No second authority.
- `services/api/src/reasoning-input.ts` — a thin, zero-LLM compositor: `assembleReasoningInput` (derives readiness via the EXISTING F73 `evaluateCognitiveContextReadiness` when not supplied) and `plannerInputFromReasoningInput` (maps an admitted input to the planner's existing `CognitivePlanParams` subset). No gateway/governor/agent-runtime import; no HTTP route.
- Doctrine (`§2`): `CognitiveObjective ≠ ReasoningRequest ≠ ReasoningInput ≠ PlanProposal ≠ Plan ≠ AgentRun ≠ Authorization ≠ Execution`.

## CONTRACTS
- **NEW CONTRACT JUSTIFIED** — `ReasoningInput` (this mission, per `§4`).
- Decision proof: no existing single contract occupies the seat "accepted request + validated context + readiness behind a READY gate" without fusing responsibilities:
  - `CognitiveContext` (F56) bundles context + evidence + `contextHash`, but references no `ReasoningRequest` and applies no READY gate — it is a context projection, not a planner-input assembly.
  - `ReasoningRequest` (F78) is the WHAT-to-solve projection only; it carries no context/evidence/readiness.
  - `PlanProposal` (F60) is the LLM OUTPUT; fusing `ReasoningInput` into it violates `§2/§15`.
  - `Goal`/`Plan` (F10) are execution-coupled (forbidden).
- Existing contracts REUSED unchanged: `CognitiveObjective` (F74), `ReasoningRequest` (F78), `CognitiveContext` (F56), `CognitiveContextReadiness` (F73), `CognitiveGraphProjection`/`CognitiveContextResolution`/`CognitiveContextConflicts` (F70/F71/F72, carried inside the context), `CognitiveMemoryView`/`CognitiveKnowledgeView` (F57/F64).

## REUSE
`§5` mandates reuse of every existing authority. F79 reuses:
- hash — the ONE F18 `hashContent` (via `computeReasoningInputHash`); no `createHash`/`crypto`.
- objective — `validateCognitiveObjective` + `computeObjectiveHash` (F74).
- request — `computeReasoningRequestHash` + `deriveReasoningRequestId` (F78) for tamper-evident readback.
- context — `validateCognitiveContext` (F56) for `contextHash` + tenant + secret integrity (no re-derivation of context semantics).
- readiness — `validateCognitiveContextReadiness` (F73) for `readinessHash`; the compositor derives readiness via `evaluateCognitiveContextReadiness` (F73).
- vocabulary — `CONTEXT_READINESS_STATES` (no parallel state set).
- provenance — the F75 `CognitiveObjectiveProvenance` reached through the reused `ReasoningRequest`.
NEW_AUTHORITIES = 0 · NEW_HASH_AUTHORITIES = 0.

## REASONING REQUEST
F79 does NOT re-mint the request. It consumes the accepted F78 `ReasoningRequest` VERBATIM and re-derives its own fingerprint from the request's fields to prove it was not edited after projection:
- `deriveReasoningRequestId(reqCore)` must equal `request.requestId` else `REQUEST_ID_MISMATCH`.
- `computeReasoningRequestHash(reqCore)` must equal `request.requestHash` else `REQUEST_HASH_MISMATCH`.
- `request.tenantId` must equal the authoritative tenant else `REQUEST_TENANT_MISMATCH`.

## REASONING INPUT
The minimal, inert shape (exactly six fields):

```text
ReasoningInput {
  inputId            // reasoning_input_<hashContent(inputCore)>  (deterministic)
  tenantId           // authoritative; cross-checked across request/context/readiness
  reasoningRequest   // reused F78 object VERBATIM (carries objectiveHash + requestHash)
  cognitiveContext   // reused F56 object VERBATIM (carries contextHash + all evidence views)
  readiness          // reused F73 object VERBATIM (carries readinessHash; the READY gate)
  reasoningInputHash // composed from EXISTING sub-hashes only; representation integrity
}
```

No tools / permissions / authorization / execution / agent / autonomy / risk / credentials / actions / plan-steps field exists. `REASONING_INPUT_VERSION = "f79.1"`.

## CONTEXT INTEGRITY
Context integrity is delegated entirely to `validateCognitiveContext` (F56), which recomputes `contextHash` over the canonical core (catching `CONTEXT_HASH_MISMATCH`), binds the tenant, and rejects secrets. F79 recomputes NO context semantics and invents NO new context hash. It adds only defensive cross-tenant guards on the already-hashed sub-views (`graph`/`resolution`/`conflicts`), reading their existing `tenantId` fields — never their content hashes — for the `§10` named cases.

## OBJECTIVE INTEGRITY
`§7` is enforced fail-closed:
1. `ReasoningRequest` validity (see REASONING REQUEST).
2. The objective must be an ACCEPTED shape — a raw candidate/proposal/LLM draft (any `proposal`/`draft`/`candidateHash`/`proposalHash`/`proposalId`/`acquisitionHash` marker) is refused with `OBJECTIVE_NOT_ACCEPTED`, so F79 cannot bypass the F76 acceptance gate.
3. `validateCognitiveObjective(objective, tenantId)` — valid structure, tenant-bound, tamper-evident id.
4. `request.objectiveHash === computeObjectiveHash(objective)` else `OBJECTIVE_HASH_MISMATCH`.
5. The request's F74 fields (`taskType`/`subject`/`slots`/`scopeIsExhaustive`) match the objective verbatim else `REQUEST_FIELDS_MISMATCH`; `request.objectiveId === objective.objectiveId` else `REQUEST_OBJECTIVE_MISMATCH`.
6. Provenance is preserved through the reused request (trace-only, never permission).

## READINESS GATE
The gate is deterministic and holds for all three F73 states:

```text
READY                 → ADMITTED  (a ReasoningInput is produced)
BLOCKED_CONFLICT      → status BLOCKED_CONFLICT,   input = null
INSUFFICIENT_EVIDENCE → status INSUFFICIENT_EVIDENCE, input = null
```

- Readiness integrity is checked via `validateCognitiveContextReadiness` (recomputes `readinessHash`) BEFORE the gate.
- The gate NEVER upgrades a blocked/insufficient state to READY and never asks an LLM to decide readiness. A forged `READY` over a real conflict fails the `readinessHash` re-check.
- A F74-aware readiness bound to a different `objectiveId` is refused with `READINESS_OBJECTIVE_MISMATCH`.

## EVIDENCE
F79 transports knowledge / memory / graph / resolution / conflict evidence ONLY as the F56 `CognitiveContext` already carries them — it never extracts, re-models, or reinterprets evidence, and never re-derives the context. All evidence stays DATA, not instructions, not authority: the boundary exposes no prompt builder and injects nothing into any model. The prompt-level untrusted-data framing remains owned by the planner (F64/F69/F77), untouched by F79.

## TENANT ISOLATION
The authoritative tenant governs and every component is cross-checked against it (never LLM-supplied): `request.tenantId`, `context.tenantId`, `readiness.tenantId`, and the sub-view tenants. Proven directions (unit + integration + durable):
- correct tenant → admitted;
- authoritative tenant absent → `TENANT_INVALID` (fail-closed);
- request/context/readiness under a foreign authoritative tenant → `REQUEST_TENANT_MISMATCH` / `CONTEXT_TENANT_MISMATCH`;
- fully foreign (tenant-B) stack under tenant-A authority → `REJECTED` (no admissible input);
- foreign evidence/graph/memory/resolution never fuses across tenants. No cross-tenant fusion exists.

## HASH INTEGRITY
`reasoningInputHash = hashContent({ version, tenantId, requestHash, contextHash, readinessHash, readinessState })` — composed ONLY of existing fingerprints, so it certifies representation integrity without becoming a business authority. Proven:
- same objective + context + evidence + readiness → same `reasoningInputHash` + `inputId`;
- a change to any significant element flips it (an evidence change changes `contextHash`; a readiness change changes `readinessHash`/state; a tenant change changes `tenantId`; an objective change changes `requestHash`);
- the hash reconstructs from the stored fields (no hidden clock/randomness).

## RESTART
Proven over real Neon (`tests/database/foundation-79-durable-reasoning-input.test.mjs`, 5/5, 0 skipped): durable PG rows (conversation turns + memories) re-derive the accepted objective + a deterministic context → F79 `ReasoningInput`; after a physical `plane.shutdown()` + reopen, the SAME durable data reproduce the IDENTICAL `objectiveId`, `contextHash`, `reasoningInputHash`, and `inputId`. NO new store was created for the test — it reuses the existing PostgreSQL/Neon plane.

## PLANNER BOUNDARY
F79 transmits to the EXISTING planner without changing its semantics (`§15`): `plannerInputFromReasoningInput` maps an admitted input to the planner's already-consumed `CognitivePlanParams` subset — `{ objective: reasoningRequestObjectiveStatement(request), cognitiveObjective }` — exactly the shape F78 produced, now gated to READY-only. The planner still assembles its own context, evaluates its own readiness, and produces its OWN `PlanProposal`. **F60/F61 were NOT modified**; no planner change was necessary, so no `§15` stop-and-document was triggered. `ReasoningInput` is never a `PlanProposal` (guard 14an + unit key/type checks).

## FAIL-CLOSED
Refused with a null input and a structured code, never silently repaired, for: absent/invalid/tampered `ReasoningRequest`; non-accepted objective; invalid `objectiveHash`; tenant mismatch (request/context/readiness/sub-views); `contextHash` mismatch; `readinessHash` mismatch; `BLOCKED_CONFLICT`; `INSUFFICIENT_EVIDENCE`; foreign evidence/graph/memory/resolution; and any structurally invalid input. No default value ever converts a blocked state into a valid one.

## SECURITY
- Tenant isolation + fail-closed + provenance + hash integrity as above.
- `sanitizeForLog`: F79 adds no logging; the reused `CognitiveContext` keeps the F56 secret-redaction denylist, and `validateCognitiveContext` rejects any secret-bearing context.
- No credentials in fixtures (synthetic tenant ids + a recording mock provider only); no `DATABASE_URL` inline in test source (supplied via `--env-file-if-exists=.env` at run time).
- Secret scan (ripgrep) across all 6 touched files: **0 credential-shaped hits**. The only regex matches are the pre-existing `SECRET_MARKERS` redaction denylist string literals (lines 350–361 of `cognitive.ts`), which are denylist patterns, not secrets.

## TESTS
- Unit `tests/unit/foundation-79-reasoning-input.test.mjs` — **17/17, 0 skipped**. Covers `§17` A–N: A admitted + minimal shape; B non-accepted refused; C forged objective / request-field tamper; D tenant mismatch + absent tenant; E context hash mismatch; F foreign context; G foreign evidence stack; I BLOCKED never admitted; J INSUFFICIENT never admitted; K/L deterministic + reconstructible hash; M significant change flips hash; N absent inputs refused + planner composition unchanged.
- Integration `tests/integration/foundation-79-reasoning-input.test.mjs` — **4/4, 0 skipped**. Full F77(LLM)→F76→F74→F78→F79→planner-boundary chain; asserts 0 F79-attributable LLM calls, BLOCKED never admitted, cross-tenant refused, deterministic reconstruction.
- Durable `tests/database/foundation-79-durable-reasoning-input.test.mjs` — **5/5, 0 skipped** (live Neon; see RESTART).

## LIVE PROOFS
- Real Ollama live in the integration chain: F77 probe `backendReachable=true, modelAvailable=true`; F79 contributed ZERO model calls (recording provider count unchanged).
- Real Neon live for the durable chain: cold connect + physical shutdown/reopen reconstructed the identical `ReasoningInput` hash/id. No pg-mem, no simulated restart, no BLOCKED-as-PASS.

## REGRESSION
Executed under real conditions (Windows PowerShell; `node node_modules/typescript/bin/tsc -b`; `--test-concurrency=1` for the Ollama/Neon-heavy suites):
- `tsc -b` → exit 0.
- architecture guards → **40/40** (14an added; no existing guard weakened).
- F73–F79 unit + guards → **173/173, 0 fail, 0 skipped**.
- full unit `tests/unit/*.test.mjs` → **1361 tests, 1358 pass, 0 fail, 3 pre-existing skips**.
- F68→F79 integration chain (concurrency 1, no env-file) → **93/93, 0 skipped** (real Ollama live).
- durable F70→F79 chain (live Neon, concurrency 1, `--env-file-if-exists=.env`) → **50/50, 0 skipped**.
- full integration `tests/integration/*.test.mjs` (memory runtime, NO env-file, concurrency 1) → **540 tests, 513 pass, 0 fail, 27 pre-existing skips**.
- Note (honest): the `foundation-60-planner` real-Ollama timing case that flaked during FOUNDATION-78's full-integration run did NOT fail this run (Ollama state favourable). It remains a pre-existing, environment-coupled sensitivity unrelated to F79 (guard 14an proves F79 touches neither planner nor gateway). The memory-runtime integration tests were run WITHOUT `--env-file` by design; only `tests/database/*` use the live `.env`. No SKIP or environmental error was counted as PASS.

## GUARDS
`tests/unit/architecture.test.mjs` **14am** was preserved and **14an** added (39→40). 14an scans the stripped source of `services/api/src/reasoning-input.ts` and asserts F79 cannot:
- reach any model frontier (`.gateway`/`AIGateway`/`provider`/`.infer`/Ollama) or any model endpoint literal;
- open an execution door (`runAgent`/`runCognitiveAgent`/`runOrchestration`/`ToolExecutor`/`ToolPlane`/`@kelyos/runtime`) or perform business/fs mutation;
- bypass F76 (no `admitObjectiveCandidate`/`acceptedObjectiveForScope`/`acceptObjectiveProposal`/`acquireCognitiveObjective`);
- create a second hash (`createHash`/`crypto`/`hashContent`/`sha256`) or re-implement the readiness fingerprint (`computeReadinessHash`/`readinessCore`);
- re-assemble the context or re-mint/re-scope the objective (`buildCognitiveContext`/`buildCognitiveObjective`/`scopeConflictsToObjective`);
- MUST delegate to `evaluateCognitiveContextReadiness` (reuse), `buildReasoningInput` (gate), and `reasoningRequestObjectiveStatement` (planner boundary);
- read env/DB, do network IO, or register an HTTP route;
- and it verifies `ReasoningInput` is never a `type` alias and carries no plan/proposal field (Objective ≠ Task ≠ Input ≠ Plan). No guard was weakened.

## NEW AUTHORITIES
0. The boundary reuses the F18/F74/F78/F56/F73 authorities exclusively.

## NEW EXECUTION DOORS
0. F79 calls no agent runtime, executor, or governed dispatch; it opens no HTTP route and exposes no public API.

## NEW LLM CALLS
0 (`NEW_LLM_CALLS = 0`). Proven by the recording-provider integration test (F79-attributable calls = 0) and guard 14an (no model frontier reachable).

## NEW TABLES
0 (`NEW_TABLES = 0`). No schema change; the durable proof reads only pre-existing F69/F74/F75/F76 tables.

## NEW STORES
0 (`NEW_STORES = 0`). F79 persists nothing; the `ReasoningInput` is an in-memory, reconstructible projection.

## NEW MIGRATIONS
0 (`NEW_MIGRATIONS = 0`).

## LIMITATIONS
- Classification: the boundary is **RUNTIME-PROVEN** (unit + integration) and **DURABLE-PROVEN** (live Neon restart). Planner consumption of the produced params is **CONTRACT-PROVEN + RUNTIME-PROVEN** at the boundary (the exact `CognitivePlanParams` subset F78 already established); F79 does not re-run the planner's own LLM step in these tests.
- The context in the integration/durable tests is assembled through the existing F56/F71 deterministic builders over real (or synthetic) tenant evidence, not through a live DB-coupled `assembleCognitiveContext` HTTP path — the durable proof re-derives context CANDIDATES from real PG memory rows; the full live assembly-with-retrieval path stays owned by the planner/F56 and is out of F79 scope.
- F79 does NOT prove REASONING QUALITY or PLANNING CORRECTNESS, and asserts no AUTONOMY. The readiness gate is structural + hash-integrity only, not a semantic truth verdict.

## NOT IN SCOPE
- An autonomous reasoning engine or reasoning loop; any execution or tool use.
- A new memory system, a new RAG/retrieval engine, a new graph, a new planner, or a new authority.
- Deciding on behalf of the Governor; turning a LLM conclusion into truth.
- Complete semantic verification of reasoning; the actual planner LLM invocation (F60/F61).
- FOUNDATION-80.

## NEXT FOUNDATION
FOUNDATION-80. NOT started.

## STOP

```text
FOUNDATION-79 = COMPLETE
VERDICT = A — RUNTIME + DURABILITY PROVEN
NEXT_FOUNDATION = FOUNDATION-80 (NOT started)
STOP = TRUE
```

The mission ends exactly at:

```text
ACCEPTED OBJECTIVE → REASONING REQUEST → VALIDATED CONTEXT + EVIDENCE + READINESS
→ REASONING INPUT → EXISTING PLANNER BOUNDARY
```

STOP.
