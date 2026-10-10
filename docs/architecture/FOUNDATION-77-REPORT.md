# FOUNDATION-77 — COGNITIVE OBJECTIVE PROPOSAL RUNTIME

## STATUS
`COMPLETE`. FOUNDATION-77 introduces a strictly governed capability that lets the cognitive
engine turn a raw conversational input into a STRUCTURED `CognitiveObjective` PROPOSAL through
the EXISTING model frontier, WITHOUT the model ever accepting, authorizing, or executing the
objective or bypassing F74/F76. All mandated work (contracts, runtime, architecture guard, unit
A–F, integration A–L, real-LLM live proof, durable live-Neon restart, §16-L regression, secret
scan) is done and green. Nothing of FOUNDATION-78 was started.

## VERDICT
`A — RUNTIME + DURABILITY PROVEN`. The governed LLM-proposal path was executed against the REAL
`qwen3:1.7b` model through the ONE `AIGateway` (live Ollama reachable, 2/2, 0 skipped) AND
reconstructed across a PHYSICAL PostgreSQL restart on live Neon (durable, 5/5, 0 skipped). The
doctrine holds whatever the model answers: at most a PROPOSED candidate, never an accepted
objective, never an execution door. No BLOCKED result was ever reported as a PASS.

## SCOPE
In scope: `CONVERSATION → LLM PROPOSAL → STRICT VALIDATION → F76 ObjectiveCandidate`. Pure
fail-closed parse + entity-grounding contract in `@kelyos/contracts`; a runtime proposal module in
`services/api` that calls the injected `AIGateway` exactly once and returns an INERT candidate.
Out of scope (mission §14/§15/§22): acceptance (F76's alone), authorization, execution, any new
store/table/migration/authority/hash/memory/graph/permission type, any new HTTP route, any new
provider/endpoint/admission authority.

## ARCHITECTURE
A minimal, reuse-heavy LLM-PROPOSAL adapter layered over F75/F76 and reusing the F60/F61 planner
frontier. Truth chain unchanged:
`INPUT → OBJECTIVE PROPOSAL → VALIDATION → OBJECTIVE CANDIDATE → F76 ACCEPTANCE BOUNDARY → F74
COGNITIVE OBJECTIVE → F73 READINESS`. F77 inserts only the `INPUT → OBJECTIVE PROPOSAL →
OBJECTIVE CANDIDATE` segment. It calls NO accept/admit function: the produced candidate is inert
and becomes consumable by F74 ONLY through the pre-existing F76 gate. Reused authorities: the ONE
`AIGateway`, the ONE `ResourceGovernor`, the ONE `hashContent` (F18), the F75
`proposeCognitiveObjective` machinery, and the F76 `finalizeCandidate`/`admitObjectiveCandidate`.

## CONTRACTS
`packages/contracts/src/cognitive.ts` — FOUNDATION-77 additive block (~171 lines, appended, no
earlier line altered). Three concepts kept DISTINCT (§4): `ObjectiveProposal` (the parse result /
inner F75 proposal), `CognitiveObjectiveCandidate` (the F76 candidate — reused type, NOT
duplicated), `CognitiveObjective` (F74 — never minted here). Exports:
`OBJECTIVE_PROPOSAL_LLM_STATUSES = [VALID, INVALID, INSUFFICIENT]` (§5 — deliberately NO
AUTHORIZED/EXECUTED/APPROVED), `OBJECTIVE_PROPOSAL_FORBIDDEN_FIELDS` (authority/identity/hash/
decision keys), `extractObjectiveProposalJson` (fence/prose-tolerant, brace-matched, fail-closed),
`parseLlmObjectiveProposal(raw, {tenantId, provenance, groundingSubjects})`, and
`buildLlmObjectiveCandidate(parsed, {tenantId, provenance})`.

## RUNTIME
`services/api/src/objective-proposal.ts` (~191 lines). `proposeObjectiveFromConversation(deps,
params)` builds a bounded, transient prompt, constructs ONE `AIRequest` (task `chat`, model
`qwen3:1.7b` = CERTIFIED_DEFAULT, priority `operator-plan`, `dataClass INTERNAL`), and performs a
SINGLE `deps.gateway.request(aiRequest, "L2_LOCAL_AI")` inside a try/catch. It imports the
`AIGateway` as a TYPE ONLY and never constructs it (`new AIGateway` / `new ResourceGovernor`
forbidden by guard). It imports NO admit/accept/execute symbol. NO HTTP route was added
(`server.ts` untouched); the runtime is a governed callable module over the existing gateway seam.

## LLM PATH
Exactly ONE governed model call, permitted because F77 IS an LLM-proposal capability (mission
§15). It reuses the existing `AIGateway` + Governor admission + certified model + `sanitizeForLog`
(§7). No second provider/endpoint/admission. The system prompt (§7) states the answer is a
NON-AUTHORIZED PROPOSITION — "Tu n'es AUCUNE autorité", forbids the model from emitting
tenantId/actorId/status/authorized/execute/permission/tool/approval, demands output use ONLY the
`<ENTITÉS_CONNUES>` list, and treats `<CONVERSATION>`/`<ENTITÉS_CONNUES>` as DONNÉES NON FIABLES.

## VALIDATION
The parser is fail-closed (§8). It rejects, without ever silently repairing: non-JSON / unbalanced
brace (`UNPARSEABLE`), missing/empty `taskType`/`subject`/`scopeIsExhaustive`/`slots`, malformed
slot objects, over-length fields, too many slots (`INVALID`), any forbidden authority key
(`FORBIDDEN_FIELD`, whole proposal rejected), a provenance/tenant mismatch (`TENANT_MISMATCH`),
and an absent grounding set or an ungrounded subject/slot (`INSUFFICIENT`, §10). A VALID draft is
wrapped by the SAME F75 `proposeCognitiveObjective`; a free-text inference becomes trustworthy
ONLY by being structured + validated + tenant-safe + hashed + still a PROPOSAL (§9).

## F76 INTEGRATION
Acceptance stays EXCLUSIVELY at F76 (§13). F77 emits a `CognitiveObjectiveCandidate`
(`source=FREE_TEXT`, `status=PROPOSED`, `provenance.source=LLM_PROPOSED`, carrying an inert F75
proposal, `finalizeCandidate` + the ONE `computeCandidateHash`). The candidate is never fed to F74
directly. The chain `admitObjectiveCandidate(candidate, tenant) → acceptedObjectiveForScope(...)`
(F76, unchanged) is the SOLE producer of an F74-consumable objective. Proven in integration A/G
and durable D1; a non-PROPOSED candidate yields `null` from the gate.

## F74 INTEGRATION
`CognitiveObjective` remains the only consumable objective (§19.7). F77 never imports
`buildCognitiveObjective`/`normalizeCognitiveObjective`. F74 receives an objective ONLY as
`acceptedObjectiveForScope(admitObjectiveCandidate(f77Candidate))`. When F77 produces no accepted
objective (INSUFFICIENT/INVALID/LLM_UNAVAILABLE/NO_TENANT), F73 readiness stays BYTE-IDENTICAL to
the pre-F74 default (integration H, durable D3).

## TENANT ISOLATION
Every proposal is tenant-bound (§11). The runtime derives `tenantId` ONLY from the authenticated
`principal.tenantId`; a missing tenant short-circuits to `NO_TENANT` with NO candidate. The parser
rejects a provenance tenant ≠ runtime tenant (`TENANT_MISMATCH`) and never lets the model set the
tenant. Proven: a valid candidate for tenant A is refused by the gate for tenant B (integration A
assert + E), and no cross-tenant proposal reaches acceptance.

## PROVENANCE
Provenance is preserved and distinguishes origin (§12). The candidate's `provenance.source` is
`LLM_PROPOSED` (via the reused F75 provenance normalization); the inner F75 proposal keeps its
canonical `PROPOSAL` origin. Provenance NEVER confers authority — it is inert metadata; the F76
gate ignores it for authorization and validation re-binds the single hash.

## HASH INTEGRITY
The ONE F18 `hashContent` remains the sole hash authority (§4/§15). `buildLlmObjectiveCandidate`
reuses F76 `finalizeCandidate`/`computeCandidateHash` — there is NO second hash and no re-declared
digest. Deterministic and durable-proven: identical inputs → identical `candidateHash`; a physical
PG restart re-produces the identical `candidateHash` + `objectiveId` (unit U-14, integration I,
durable D2); a forged `candidateHash` fails validation AND is refused by the gate (unit U-15,
durable D4).

## FAIL-CLOSED BEHAVIOR
Provider throws → caught → `LLM_UNAVAILABLE` + fail-closed INSUFFICIENT candidate; governed
non-ALLOW / degraded → `LLM_TIMEOUT`/`LLM_UNAVAILABLE`; unparseable/forbidden/mismatch/ungrounded
→ INVALID/INSUFFICIENT. In EVERY failure branch the result is at most a non-PROPOSED candidate and
`acceptedObjectiveForScope(admit(...))` is `null` — no proposal is ever accepted by default
(mission §16 K). Proven by integration K + unit U-3/U-7/U-8/U-12.

## TESTS
- Unit `tests/unit/foundation-77-objective-proposal.test.mjs` — **18/18** (A–F semantics, hashes, provenance, gate non-bypass).
- Integration `tests/integration/foundation-77-objective-proposal.test.mjs` — **11/11**, 0 skipped (mission §16 A/B/C/D/E/F/H/I/J/K + NO_TENANT; G asserted inside A).
- §16 L regression chains run separately (below).

## LIVE PROOFS
- Real-LLM `tests/integration/foundation-77-real-llm.test.mjs` — **2/2**, 0 skipped against the REAL `qwen3:1.7b` via the composition-root `OllamaProvider` (honest SKIP-if-blocked gate confirmed available: `[F77 real-llm probe] backendReachable=true, modelAvailable=true`). Proves the boundary holds against a genuine model answer (R1 proposal stays PROPOSED; R2 an unknown entity is not minted).
- Durable `tests/database/foundation-77-durable-proposal.test.mjs` — **5/5**, 0 skipped on LIVE Neon PostgreSQL (D0 seed / D1 reconstruct / D2 physical shutdown+reopen identical `candidateHash`+`objectiveId` / D3 ungrounded byte-identical / D4 forged hash refused). Never pg-mem, never Map, never simulated restart.

## REGRESSION
- `tsc -b` → **exit 0**.
- Architecture guards → **38/38** (added `14al`).
- Full unit suite `node --test tests/unit/*.test.mjs` → **1327 tests, 1324 pass, 0 fail, 3 skipped** (3 pre-existing F30/F31 live-PostgreSQL connectivity gates, unrelated).
- §16-L cognitive chain `F68→F77` integration → **82/82**, 0 skipped (includes F74→F76, F75→F76, F76, F77).
- §16-L durable chain `F70→F77` database (live Neon) → **40/40**, 0 skipped.
- Full integration suite at `--test-concurrency=1` → **531 tests, 504 pass, 0 FAIL, 27 skipped** (pre-existing live-gated). In a single large PARALLEL batch, 5 non-F77 files (28-runtime, 61-real-llm, 62/63-knowledge, boot) intermittently fail from Ollama/CPU contention; each was confirmed green in isolation (`boot` 2/2 and `foundation-28` 3/3 after unloading the ambient resident `nomic-embed-text` model). NONE of the F77 files fail under any scheduling.

## ARCHITECTURE GUARDS
Added guard `14al` — "FOUNDATION-77 OBJECTIVE PROPOSAL RUNTIME proposes only — no accept, no
execute, no F76 bypass, no second hash". On comment-stripped source it asserts: the injected
`AIGateway` type import + a single `.gateway.request(` and forbids `new AIGateway`/`new
ResourceGovernor`; forbids Agent Runtime / execution (runAgent, runOrchestration, ToolExecutor,
ToolPlane, executeStep, `@kelyos/runtime`); forbids business mutations (createProject/Quote/Invoice,
child_process, fs writes); forbids importing/defining acceptance (admitObjectiveCandidate,
acceptObjectiveProposal, acceptedObjectiveForScope, acquireCognitiveObjective) — i.e. cannot bypass
F76; forbids producing/normalizing a `CognitiveObjective` directly (LLM output ≠ objective); forbids
a second hash (`createHash`/`crypto`/`hashContent`/`sha256`); forbids a raw endpoint/`fetch`/`ollama`/
`11434`; forbids env/`DATABASE_URL`; requires `principal()?.tenantId`; requires the barrel re-export.
No existing guard was weakened (§17) — the new symbol was named to avoid a legitimate collision.

## SECURITY
`sanitizeForLog` and the existing observability path are reused; no secret is logged; the prompt is
TRANSIENT — never persisted, never hashed, never echoed back (F09 rule). User/memory/graph/knowledge
content is framed strictly as untrusted DATA (§16 J). Conversation + grounding blocks are length-
bounded. Secret scan over all touched F77 files → **0 credential-shaped hits** (the only textual
match, `cognitive.ts:355`, is the pre-existing F71 `SECRET_MARKERS` denylist literal `"password="`
used to DETECT leaks).

## NEW AUTHORITIES
`NEW_AUTHORITIES = 0`. F77 owns no policy, no admission, no truth, no execution authority; the
Governor/registry/F76 gate remain the sole authorities. One governed LLM PATH is used (permitted,
not a new authority — it is the existing frontier).

## NEW EXECUTION DOORS
`NEW_EXECUTION_DOORS = 0`. No HTTP route, tool, executor, AgentRun, Work, MCP action, GitHub, or
filesystem path is introduced. `server.ts` untouched. Guard 14al enforces the prohibition.

## NEW TABLES
`NEW_TABLES = 0`. No DDL, no schema change, no `database/migrations` file added.

## NEW STORES
`NEW_STORES = 0`. F77 persists NOTHING; the proposal is transient; durable tests read only
PRE-EXISTING conversation-turn rows to derive entity grounding.

## NEW MIGRATIONS
`NEW_MIGRATIONS = 0`. No migration was created or run.

## LIMITATIONS
- The runtime is a governed callable module; end-to-end HTTP wiring of the proposal into the
  cognitive turn loop is deliberately deferred (a route is not required by §16 and adding one risks
  an execution door). The capability is proven through the existing gateway seam + F76 gate.
- `FREE_TEXT_OBJECTIVE_INFERENCE` is PROVEN as a SAFE BOUNDARY, not as model comprehension quality:
  a real model that cannot produce a grounded, structured draft yields INSUFFICIENT (never a guess).
- Entity grounding is mandatory: without a durable grounding set the proposal fail-closes to
  INSUFFICIENT; no business identity ("project:Dupont") is ever invented (§10).
- The full integration suite shows intermittent failures ONLY under maximal parallelism due to the
  shared live Ollama/CPU (pre-existing behavior); the deterministic and concurrency=1 runs are green.

## NOT IN SCOPE
Acceptance (F76), authorization, execution, autonomous agent behaviour, probability/confidence,
retrieval/embeddings, any new LLM provider/endpoint/admission, any new store/hash/authority. F77 is
NOT an autonomous agent (mission §22).

## NEXT FOUNDATION
`FOUNDATION-78`. (Not started.)

## STOP
`FOUNDATION-77 = COMPLETE`. `VERDICT = A — RUNTIME + DURABILITY PROVEN`.
`FREE_TEXT_OBJECTIVE_INFERENCE = PROVEN (bounded to the governed proposal → F76 gate; comprehension
always fail-closed)`. All `NEW_TABLES/STORES/MIGRATIONS/AUTHORITIES/EXECUTION_DOORS/HASH_AUTHORITIES/
MEMORY_TYPES/GRAPH_TYPES/PERMISSION_TYPES = 0`; exactly ONE governed LLM path (permitted).
`NEXT_FOUNDATION = FOUNDATION-78`. `STOP = TRUE`.
