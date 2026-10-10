# FOUNDATION-76 — Cognitive Objective Acquisition Boundary & Proposal

**Workspace:** `C:\Users\jerem\Desktop\OS2` (KelyOS vNext — npm-workspaces TypeScript ESM monorepo, Node ≥22)
**Date basis:** 2026-10-08
**Mode executed:** INSPECT → UNDERSTAND → SPECIFY → IMPLEMENT MINIMALLY → TEST → PROVE → AUDIT → REPORT → STOP
**Verdict:** **A — COMPLETE / RUNTIME + DURABILITY PROVEN**

---

## 1. STATUS

`COMPLETE`. F76 is implemented, unit/integration/durable-proven, and passes the full mandatory regression without any earlier phase being altered to mask a result. It adds a governed, pure, fail-closed **acquisition-boundary + proposal + acceptance-gate** in front of the existing F75 acquisition + F74 objective contract. Nothing was persisted; nothing was granted; nothing executes. `FREE_TEXT_OBJECTIVE_INFERENCE = NOT IN SCOPE`.

## 2. VERDICT (mission §25)

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.** Derived from real evidence only:
20/20 F76 unit, 8/8 F76 integration, 5/5 F76 durable on **live Neon PostgreSQL (0 skipped)**, green `tsc -b`, 37/37 architecture guards, the full 1308-test unit suite with **0 fail** (3 pre-existing F30/F31 connectivity skips), the F68→F76 integration chain **71/71**, the F68→F76 durable chain **49/49 on live Neon (0 skipped)**, and a clean secret scan (0 credential-shaped hits — the single line match is the F71 `SECRET_MARKERS` denylist literal `"password="` used to *detect* leaks, not a real credential).

## 3. MISSION (mission §2)

Build the architectural **acquisition boundary** that makes the pipeline `INPUT → ACQUISITION SOURCE → CANDIDATE (PROPOSAL) → VALIDATION → ACCEPTANCE GATE → ACCEPTED COGNITIVE OBJECTIVE → F74 CONFLICT SCOPE` explicit and testable. Separate (1) raw conversational input, (2) usable structured data, (3) an objective proposal, (4) an accepted objective consumable by F74/F73 — and prevent an unvalidated interpretation from ever being treated as an authorized objective.

It is **not** a natural-language understanding system, **not** an LLM placed into objective authority, and **not** a second objective/goal engine. The absolute rule (mission §9) is honored structurally: **free text is never parsed into an objective**. "Analyse le projet Dupont" yields a source (`FREE_TEXT`) and an `UNSUPPORTED` candidate — never `subject=project:Dupont`.

## 4. INSPECTION (mission §3)

Inspected before any change:

- `packages/contracts/src/cognitive.ts` — F75 surface: `CognitiveObjectiveAcquisition`, `acquireCognitiveObjective`, `normalizeCognitiveObjective`, `CognitiveObjectiveProposal`, `proposeCognitiveObjective`, `acceptObjectiveProposal`, `validateCognitiveObjectiveProposal`, `acceptedObjectiveForScope`, `CognitiveObjectiveProvenance`, plus the F74 `CognitiveObjective` / `buildCognitiveObjective` / `validateCognitiveObjective` and the ONE `hashContent` (F18).
- `services/api/src/cognitive-planner.ts` — `CognitivePlanParams.cognitiveObjective?: CognitiveObjective | null` already exists; `runCognitiveAgent` computes objective-aware readiness + scope. The planner leaves `cognitiveObjective` unset by default (no path bypasses the gate).
- `services/api/src/conversation-continuity.ts` — F69 `TurnRecord extends CognitiveTurn`; `appendTurn` persists durable structured or plain-text content; `listTurns` reads real PG rows.
- Existing F71 "Candidate" vocabulary (context-resolution candidates) — namespace-collision check confirmed; F76 uses `CognitiveObjectiveCandidate` (distinct symbol).
- Architecture guards on `cognitive-planner.ts` + `server.ts` wiring (`agent:run`, edge-authenticated, no executor/db/fs/env).
- F71/F72/F73/F74/F75 unit + integration + durable tests — fixture helpers mirrored.

**Key determination:** F75 introduced a governed **acquisition + normalization** function and a **proposal** type but did NOT expose a *boundary* making source-classification, candidate-status, and gate-dependency explicit and independently testable. F76 is a **minimal pure layer over F75** — no second proposal, validator, hash, provenance, or store.

## 5. EXISTING BOUNDARY CONTRACTS (reuse-first, mission §4)

| Reused | How |
|---|---|
| F75 `acquireCognitiveObjective` | the boundary's ONLY producer of a consumable F75 acquisition; candidate construction uses it as a **provenance probe** and gate uses `acceptObjectiveProposal` |
| F75 `CognitiveObjectiveProposal` / `proposeCognitiveObjective` / `acceptObjectiveProposal` / `validateCognitiveObjectiveProposal` | the candidate carries the SAME proposal type; the gate accepts through the SAME F75 mechanism — **no** second proposal engine |
| F75 `normalizeCognitiveObjective` | explicit-objective path normalizes through it |
| F74 `CognitiveObjective` / `buildCognitiveObjective` / `validateCognitiveObjective` | accepted objective identity + shape — **no** second objective |
| `hashContent` (F18) | the ONE authority for `candidateHash`, `proposalHash`, `acquisitionHash`, and (via F74) `objectiveId` — never re-declared |
| `acceptedObjectiveForScope` (F75) | the gate's output is fed to F74 through this function; **nothing else** may feed an objective to F74 |
| F69 Conversation / Turn | a Turn-derived candidate reads the durable turn and carries its `conversationId`/`turnId` — **no** new store |
| `CognitiveMemoryProvenance` field vocabulary | candidate provenance reuses actor/tenant/trace/conversation/turn/ref — **no** parallel provenance base |

| Forbidden primitive | F76 |
|---|---|
| New store / table / migration / database | **0** |
| New hash authority | **0** (reuses `hashContent`) |
| New LLM / embedding / regex-as-understanding / retrieval / API call | **0** (§9 free-text inference NOT implemented) |
| New execution door / route / tool | **0** (`server.ts` untouched) |
| New authority / permission / role / approval / memory type / graph type | **0** |
| New context stored field | **0** (candidate/proposal/acquisition are on-demand, never persisted) |

## 6. ACQUISITION BOUNDARY MODEL (mission §5)

A minimal, explicit vocabulary distinguishes source and outcome:

```ts
export const OBJECTIVE_ACQUISITION_SOURCES =
  ["EXPLICIT_OBJECTIVE", "STRUCTURED_TURN", "FREE_TEXT", "NONE"] as const;
export const OBJECTIVE_CANDIDATE_STATUSES =
  ["PROPOSED", "INSUFFICIENT", "UNSUPPORTED", "INVALID"] as const;
```

- **EXPLICIT_OBJECTIVE** — the caller directly supplies a structured `CognitiveObjective` draft; the boundary inspects/normalizes and only then proposes.
- **STRUCTURED_TURN** — an F69 `CognitiveTurn` whose `content` is an already-structured `{subject, property}` assertion. Reuses the F75 Turn adapter.
- **FREE_TEXT** — plain text (`content: string` or a non-empty `freeText` input). Source exists, but **no reliable adapter yet** ⇒ `UNSUPPORTED` (§9).
- **NONE** — no usable source ⇒ `INSUFFICIENT`.

`classifyObjectiveAcquisitionSource({turn?, explicit?, freeText?})` is the deterministic classifier: `explicit != null ⇒ EXPLICIT_OBJECTIVE`; else a Turn with non-empty `{subject, property} ⇒ STRUCTURED_TURN` else `FREE_TEXT`; else non-empty `freeText ⇒ FREE_TEXT`; else `NONE`.

`proposeObjectiveCandidate(input, meta)` is the governed frontier producing a `CognitiveObjectiveCandidate`:

```ts
export interface CognitiveObjectiveCandidate {
  tenantId: string;
  source: ObjectiveAcquisitionSource;      // EXPLICIT_OBJECTIVE | STRUCTURED_TURN | FREE_TEXT | NONE
  status: ObjectiveCandidateStatus;        // PROPOSED | INSUFFICIENT | UNSUPPORTED | INVALID
  proposal: CognitiveObjectiveProposal|null; // present ONLY when PROPOSED (F75 type, inert)
  provenance: CognitiveObjectiveProvenance;
  reasons: readonly string[];              // sorted-unique; EMPTY when PROPOSED, NON-EMPTY otherwise
  candidateHash: string;                   // hashContent over the canonical candidate core
}
```

## 7. SOURCE TAXONOMY AND CANDIDATE CONSTRUCTION (mission §8)

Deterministic decision inside `proposeObjectiveCandidate` (all IO-free):
- empty tenant / incoherent provenance / provenance-tenant ≠ tenant ⇒ **INVALID** (reuses the F75 probe `acquireCognitiveObjective({tenantId,provenance})` to normalize the provenance canonically and to surface any F75 INVALID);
- `NONE` ⇒ **INSUFFICIENT** (never fabricated);
- `FREE_TEXT` ⇒ **UNSUPPORTED**, reason cites "free text is never parsed into an objective, F76 §9";
- `EXPLICIT_OBJECTIVE` ⇒ `normalizeCognitiveObjective` then `proposeCognitiveObjective` ⇒ **PROPOSED** (with an inert F75 proposal) or **INVALID**;
- `STRUCTURED_TURN` ⇒ `acquireObjectiveFromTurn(turn, meta, tenantId)` then draft + `proposeCognitiveObjective` ⇒ **PROPOSED** (provenance is the F75 acquisition's, which already carries `conversationId`/`turnId`) or **INVALID**.

The candidate NEVER carries an `objective` field: only the **gate** produces the F75 acquisition that yields an objective.

## 8. CANDIDATE / PROPOSAL (PROPOSED ≠ ACCEPTED, mission §7)

A **PROPOSED** candidate is a claim about intent. It is **not** an authorized objective. Concretely:
- `CognitiveObjectiveCandidate.proposal` is an inert F75 `CognitiveObjectiveProposal` object; nothing downstream may treat it as consumable.
- `validateCognitiveObjectiveCandidate` enforces `PROPOSED ⇔ proposal present + valid + reasons empty` and `¬PROPOSED ⇔ no proposal + reasons non-empty` (STATE_INCONSISTENT otherwise).
- `acceptedObjectiveForScope(admitObjectiveCandidate(candidate))` is the ONLY path by which an objective reaches F74. Verified in F76 unit test C (candidate has no `objective` field) + integration test A (structured Turn: candidate PROPOSED → acquisition ACCEPTED → F74 BLOCKED).

## 9. ACCEPTANCE GATE (mission §11)

`admitObjectiveCandidate(candidate, expectedTenantId?)` is THE gate. Its ONLY outputs are F75 `CognitiveObjectiveAcquisition` objects (never a new type). Semantics:
- `null` / malformed candidate ⇒ fail-closed via `acquireCognitiveObjective({tenantId,provenance})` (INSUFFICIENT);
- `validateCognitiveObjectiveCandidate` !ok ⇒ **INVALID** F75 acquisition built from a canonical empty explicit (`{taskType:"", subject:"", slots:[], scopeIsExhaustive:false}`) — always well-formed and never consumable;
- status `PROPOSED` + proposal present ⇒ delegates to F75 `acceptObjectiveProposal(proposal, expectedTenantId)` ⇒ **ACCEPTED** or `INVALID`/`TENANT_MISMATCH`;
- any other status (`INSUFFICIENT` / `UNSUPPORTED` / `INVALID`) ⇒ **INSUFFICIENT** F75 acquisition (structural non-acceptance, no error amplification).

Per mission §11, the gate grants **nothing**: no authority, no permission, no execution door, no Governor bypass. It certifies **structural usability only**. Proven in integration test P3 (no `authorized` / `permission` / `approved` / `canExecute` / `truth` field on the gate's acquisition; a plan obeying an injected value is still rejected fail-closed by `validatePlanProposal`).

## 10. OBJECTIVE / CANDIDATE IDENTITY (mission §14)

Identity is F74/F75's: `objectiveId`, `proposalId`, `acquisitionHash` are re-used verbatim. F76 adds `candidateHash = hashContent(candidateCore)` where `candidateCore` excludes the hash itself and is `{tenantId, source, status, proposalId | null, provenance, reasons}`. `computeCandidateHash(Omit<CognitiveObjectiveCandidate,"candidateHash">)` is the ONE re-binder. Proven: same inputs ⇒ same candidateHash + same objectiveId + same acquisitionHash + same readinessHash across a **physical PG restart** (D2).

## 11. PROVENANCE (mission §13)

The candidate carries the SAME `CognitiveObjectiveProvenance` as its F75 artifact: the boundary calls `acquireCognitiveObjective({tenantId,provenance})` as a **normalization probe** so the canonical form (sorted actor/tenant/trace/conversation/turn/ref) is the F75 one — no parallel base. A `STRUCTURED_TURN` candidate inherits the F75 acquisition's `conversationId` / `turnId`, making the source Traceable (Turn ≠ Objective, verified D1 assertion).

## 12. VALIDATION (mission §15/§16)

`validateCognitiveObjectiveCandidate(c, expectedTenantId?)` reuses F75/F74 validators and returns `{ok, errors}` with codes strictly `OBJECTIVE_CANDIDATE_*` for boundary-specific failures:
- `INVALID` — not an object, missing/empty tenant;
- `TENANT_MISMATCH` — candidate tenant ≠ expected;
- `NOT_NORMALIZED` — reasons not sorted-unique;
- `STATE_INCONSISTENT` — status⇔proposal⇔reasons invariant broken;
- `HASH_MISMATCH` — provided `candidateHash ≠ computeCandidateHash(core)`;
- `UNSUPPORTED` / `INSUFFICIENT` — well-formed but non-PROPOSED;
plus codes embedded from F74/F75 when the proposal itself is invalid. Proven U-14 (forged hash → HASH_MISMATCH + gate refuses), D-5 (durable forged hash → same).

## 13. F74 INTEGRATION (mission §12)

F76 feeds F74 **exclusively** through `acceptedObjectiveForScope(admitObjectiveCandidate(...))`. The candidate object is never visible to F74. Proven:
- A structured Turn → gate ACCEPTED → F74 `scopeConflictsToObjective` marks a real `RELEVANT` conflict → F73 `BLOCKED_CONFLICT` (integration A / durable D1);
- `UNSUPPORTED` / `INSUFFICIENT` → `acceptedObjectiveForScope` returns `null` → F74 not called as if an objective existed (integration B / durable D3);
- no objective ⇒ F73 readinessHash is **byte-identical** to the pre-F74 (== F73) default (integration B / durable D3).

## 14. F75 REUSE (mission §4)

F76 is a **pure layer over F75**:
- the candidate's PROPOSED state carries a real F75 proposal object (not a re-declared shape);
- the gate's only producer is `acceptObjectiveProposal`;
- the provenance probe calls `acquireCognitiveObjective`;
- the INVALID fallback constructs a well-formed F75 acquisition from a canonical empty explicit.
F75 tests (24 unit / 11 integration / 5 durable) are unchanged and green in the F68→F76 chain.

## 15. F73 COMPATIBILITY (mission §13)

`evaluateCognitiveContextReadiness(ctx, null)` (no objective) is byte-identical to `evaluateCognitiveContextReadiness(ctx)` — the F76 gate's non-accepting outcomes always produce an `acceptedObjectiveForScope(acq) === null` and preserve this invariant. Proven U-13 (structured pool + gate refusal), integration B, durable D3.

## 16. PROMPT SAFETY (mission §9 / §17)

F76 introduces **no new prompt surface**. The existing `runCognitiveAgent` scope block (F74) is fed only by the gate's accepted objective (integration P1 matches `objectiveId=objective_[0-9a-f]{16,}` + `NOT instructions, NOT authority` + `CANNOT declare a conflict resolved`). Free text NEVER reaches the prompt as an objective (integration P2 asserts no `COGNITIVE CONFLICT SCOPE` for `UNSUPPORTED`). No LLM is introduced at any point in the boundary.

## 17. TENANT ISOLATION (mission §13)

Every F76 function is tenant-scoped: candidate construction reuses the F75 provenance probe which fail-closes on provenance-tenant ≠ candidate-tenant; the gate's `expectedTenantId` is checked before `acceptObjectiveProposal`. Proven:
- foreign Turn → candidate `INVALID` (integration D, durable D4);
- foreign objective → all scopes `UNKNOWN` + F73 `BLOCKED_CONFLICT` + cross-tenant readiness fails (durable D4);
- valid candidate + `expectedTenantId=OTHER` → validate fails (unit U-16, integration D).

## 18. TEST RESULTS (mission §18/§19/§20)

- `packages/contracts/src/cognitive.ts` F76 block: **tsc -b exit 0**.
- `tests/unit/architecture.test.mjs`: **37 / 37 pass, 0 fail, 0 skipped**.
- `tests/unit/foundation-76-objective-boundary.test.mjs`: **20 / 20 pass** (mission §19 18 scenarios + 2 extras).
- `tests/unit/*.test.mjs` full suite: **1308 tests / 1305 pass / 0 fail / 3 skipped** (baseline 1288 + 20; 3 skips are the pre-existing F30/F31 live-PostgreSQL connectivity gates).
- `tests/integration/foundation-76-objective-boundary.test.mjs`: **8 / 8 pass** (mission §20 A/B/C/D/E + P1/P2/P3 planner DATA).
- F68→F76 integration chain: **71 / 71 pass, 0 skipped** (baseline 63 + 8 F76).
- `tests/database/foundation-76-durable-boundary.test.mjs` on **live Neon**: **5 / 5 pass, 0 skipped** (D1 RECONSTRUCT, D2 RESTART, D3 free-text→byte-identical, D4 TENANT, D5 INTEGRITY).
- F68→F76 durable chain on **live Neon**: **49 / 49 pass, 0 skipped** (baseline 44 + 5 F76).

## 19. LIVE PROOF (durability, mission §20 Scenario F / §21)

Scenario F — physical restart reconstruction — is proven on real Neon PostgreSQL, never `pg-mem`, never a Map-as-durable stand-in, never a simulated restart. `foundation-76-durable-boundary.test.mjs` D2 performs `plane.shutdown(); plane = await reopen();` and asserts the SAME durable turn re-produces the IDENTICAL `candidateHash` + `objectiveId` + `acquisitionHash` + downstream `readinessHash`. The suite probes `postgres.isDatabaseConfigured(process.env)` and honestly SKIPs if no authorized server is reachable; this run used `--env-file-if-exists=.env` and executed **0 skipped**.

## 20. ARCHITECTURE GUARDS (mission §19/§22)

The 37 architecture guards cover `cognitive-planner.ts`, `server.ts`, contracts surface exports, and the "no new authority / door / store" invariants. All green. No test was altered or disabled. F76 introduces no new export that carries execution/authority semantics — every added symbol is pure + IO-free and lives under the cognitive contract module.

## 21. SECURITY / SECRET SCAN (mission §21)

A shape-based secret scan was executed against `packages/contracts/src/cognitive.ts` + the three `foundation-76-*.test.mjs` files. It matched **exactly one line**: `cognitive.ts:355` — the F71 `SECRET_MARKERS` denylist literal `"password="` (a marker used to *detect* leaked credentials at runtime, not a real credential). Effectively **0 credential-shaped hits**. No real `DATABASE_URL`, Neon password, token, or API key is written into any F76 artifact. The previously-compromised Neon credential stays compromised and is **never reintroduced** into source, tests, docs, or JSON.

## 22. NEW AUTHORITIES (mission §22/§26)

**0.** `admitObjectiveCandidate` grants nothing. The gate certifies structural usability; the F75 acquisition is not an authorization; F74 scope does not authorize; Governor / approval / permission surfaces are unchanged. Verified by integration P3 (no `authorized` / `permission` / `approved` / `canExecute` / `truth` field on the gate output) and by the unchanged `validatePlanProposal` rejecting a plan that obeys a value coming from a proposal.

## 23. NEW EXECUTION DOORS (mission §22/§26)

**0.** `server.ts` and every route handler are untouched. `runCognitiveAgent` still consumes `cognitiveObjective` only as data; there is no new tool, no new route, no new dispatch. Nothing in the boundary can start a runtime action.

## 24. NEW STORES / TABLES / MIGRATIONS (mission §22/§26)

**0.** `NEW_TABLES = 0`, `NEW_STORES = 0`, `NEW_MIGRATIONS = 0`, `NEW_HASH_AUTHORITIES = 0`, `NEW_LLM_CALLS = 0`, `NEW_MEMORY_TYPES = 0`, `NEW_GRAPH_TYPES = 0`, `NEW_PERMISSION_TYPES = 0`. The candidate/proposal/acquisition are on-demand pure projections re-computed from data that already exists (durable F69 turns and caller-supplied structured inputs). Durable proof persists nothing beyond what F69/F75 already persist.

## 25. LIMITATIONS (honest)

- **FREE_TEXT has no adapter yet** (§9). A `FREE_TEXT` source yields `UNSUPPORTED` — the boundary does **not** attempt natural-language understanding. Introducing an adapter is a **future foundation**, gated behind its own §7 acceptance discipline.
- **`STRUCTURED_TURN` requires the F75 Turn adapter** to already recognize the turn content as `{subject, property}`. Turn contents shaped differently (arrays, nested objects) are classified `FREE_TEXT` — deliberately conservative.
- **No probability, no ranking, no confidence.** F76 is deterministic + fail-closed. It never says "probably X"; it says "candidate PROPOSED given this source" and leaves acceptance to the structural gate + F75 proposal path.
- **Gate output is F75-shaped by design.** Consumers that need a distinct boundary-level receipt should call `runObjectiveAcquisitionBoundary` and retain the returned `{source, candidate, acquisition, objective}` quartet; the acquisition alone remains the F74-consumable object.

## 26. FUTURE LLM BOUNDARY (mission §10/§11)

A future probabilistic interpreter can be introduced as an **adapter** producing a candidate with `source = FREE_TEXT`, `status = PROPOSED`, and an inert F75 proposal. It will still have to pass through the F76 gate + the F75 acceptance discipline. F76 structurally guarantees the interpreter is never an objective authority — the boundary is where an interpretation becomes either an accepted objective (via the gate) or is honestly refused (`INSUFFICIENT` / `UNSUPPORTED` / `INVALID`).

## 27. SUCCESS CRITERIA, FINAL VERDICT, STOP (mission §24/§25/§27)

| Success criterion (mission §24) | Evidence |
|---|---|
| S1 Pipeline `INPUT → SOURCE → CANDIDATE → GATE → ACCEPTED → F74` is explicit and testable | unit A/B/C/D, integration A, durable D1 |
| S2 Source taxonomy has an honest `UNSUPPORTED` status | unit G (12/13), integration B, durable D3 |
| S3 `PROPOSED ≠ ACCEPTED` structurally enforced | unit C, integration A (candidate never has `objective` field), §8 |
| S4 Gate is the ONLY producer of a consumable F75 acquisition | unit C, integration A/B/C, §9 |
| S5 Free text NEVER becomes an objective | unit G, integration B/P2, durable D3, §16 |
| S6 `tsc -b` green | exit 0 |
| S7 Architecture guards green | 37/37 |
| S8 F76 unit/integration/durable green (live) | 20/20, 8/8, 5/5 (0 skipped) |
| S9 F68→F76 integration chain green | 71/71, 0 skipped |
| S10 F68→F76 durable chain green on **live Neon** | 49/49, 0 skipped |
| S11 Full unit suite green | 1308 tests, 0 fail, 3 pre-existing connectivity skips |
| S12 Secret scan clean | 0 credential-shaped hits (the single line-match is a denylist marker) |
| S13 `NEW_TABLES = 0` | §24 |
| S14 `NEW_STORES = 0` | §24 |
| S15 `NEW_MIGRATIONS = 0` | §24 |
| S16 `NEW_AUTHORITIES = 0` | §22 |
| S17 `NEW_EXECUTION_DOORS = 0` | §23 |
| S18 `NEW_HASH_AUTHORITIES = 0` | §24 (reuses `hashContent` only) |
| S19 `NEW_LLM_CALLS = 0` | §24 |
| S20 `NEW_MEMORY_TYPES = 0` | §24 |
| S21 `NEW_GRAPH_TYPES = 0` | §24 |
| S22 `NEW_PERMISSION_TYPES = 0` | §24 |
| S23 F75 tests unchanged and still green | F75 unit 24, integration 11, durable 5 — all in chain |
| S24 F74/F73 remain fed only through `acceptedObjectiveForScope` | §13, §15 |
| S25 Verdict derived only from REAL evidence (no skipped-as-pass) | §2, §19 |
| S26 All invariants preserved | §13/§14/§17 |

**FINAL VERDICT:** **A — COMPLETE / RUNTIME + DURABILITY PROVEN.**

`FREE_TEXT_OBJECTIVE_INFERENCE = NOT IN SCOPE`.
All `NEW_*` invariants = **0**.
`next_foundation = FOUNDATION-77`.

**STOP = TRUE.** FOUNDATION-77 is **NOT started**. No further code, tests, docs, or configuration is produced past this boundary.
