# FOUNDATION-75 — Cognitive Objective Acquisition & Normalization

**Workspace:** `C:\Users\jerem\Desktop\OS2` (KelyOS vNext — npm-workspaces TypeScript ESM monorepo, Node ≥22)
**Date basis:** 2026-10-08
**Mode executed:** INSPECT → UNDERSTAND → SPECIFY → IMPLEMENT MINIMALLY → TEST → PROVE → AUDIT → REPORT → STOP
**Verdict:** **A — COMPLETE / RUNTIME + DURABILITY PROVEN**

---

## 1. STATUS

`COMPLETE`. F75 is implemented, unit/integration/durable-proven, and passes the full mandatory regression without any earlier phase being altered to mask a result. It adds a governed, pure, fail-closed **acquisition + normalization frontier** in front of the existing F74 objective contract. Nothing was persisted; nothing was granted; nothing executes.

## 2. VERDICT (mission §25)

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.** Derived from real evidence only:
24/24 F75 unit, 11/11 F75 integration, 5/5 F75 durable on **live Neon PostgreSQL (0 skipped)**, green `tsc -b`, 37/37 architecture guards, the full 1288-test unit suite with **0 fail** (3 pre-existing F30/F31 connectivity skips), the F68→F75 integration chain **63/63**, the F68→F75 durable chain **44/44 on live Neon (0 skipped)**, and a clean secret scan (0 credential-shaped hits).

## 3. MISSION (mission §2)

Build the architectural **frontier that acquires + normalizes a `CognitiveObjective`** from a real cognitive request, so a request can produce (1) a valid `CognitiveObjective`, (2) an explicit `INSUFFICIENT` / `AMBIGUOUS` / `INVALID` state when it cannot be reliably established, and (3) an explicitly traceable objective **provenance**.

It is **not** a general natural-language understanding system, **not** magic ambiguity resolution, and **not** an LLM placed into objective authority. The absolute rule (mission §6) is honored structurally: **free text is never an objective just because it contains words matching known properties** — "Analyse le projet Dupont" never yields `subject=project:Dupont`; "Quel est le budget?" never binds arbitrarily to a project.

## 4. INSPECTION (mission §3)

Inspected before any change:

- `packages/contracts/src/cognitive.ts` — the F74 `CognitiveObjective` + `buildCognitiveObjective` / `deriveObjectiveId` / `validateCognitiveObjective` / `normalizeSlots`, the F73 readiness, the F72 conflict views, the ONE `hashContent` (F18), `CognitiveMemoryProvenance` field vocabulary, `CognitiveTurn`, and the private `isNonEmpty` / `sortedUniqueStrings` helpers.
- `services/api/src/cognitive-planner.ts` — `CognitivePlanParams` **already carries** `cognitiveObjective?: CognitiveObjective | null`; `runCognitiveAgent` computes objective-aware readiness + scope.
- `services/api/src/conversation-continuity.ts` — F69 `TurnRecord extends CognitiveTurn`; `appendTurn` persists a durable `{subject,property,value}` content and `turnIdFor` is content-addressed; `listTurns` reads real PG rows.
- `services/api/src/cognitive-context.ts` — `assembleCognitiveContext` deps + ref resolution.
- Existing `Goal` / `Plan` / `CognitiveRequestRef` — objective is **free text**; **no** contract carries acquisition/normalization semantics or objective-origin provenance.
- Architecture guard **14ak** on `cognitive-planner.ts` (TYPE-only AIGateway import, delegates to `runAgent`, derives tenant from `principal.tenantId`, no executor/db/fs/env) and the `server.ts` route wiring (`agent:run`, edge-authenticated).
- F71/F72/F73/F74 unit + integration + durable tests (fixture helpers mirrored).

**Key determination:** a structured objective existed (F74), but there was **no governed way to ACQUIRE + NORMALIZE one** with a traceable origin and honest non-understanding. No existing contract could carry acquisition/provenance-of-objective semantics without ambiguity, so a **minimal** additive contract block is justified; everything else is reused.

## 5. EXISTING OBJECTIVE CONTRACTS (reuse-first, mission §4)

| Reused | How |
|---|---|
| F74 `CognitiveObjective` | the accepted objective — **no** second objective engine |
| `buildCognitiveObjective` / `validateCognitiveObjective` | normalization reuses the SAME canonicalization + validator — **no** second validator |
| `hashContent` (F18) | the ONE authority for `acquisitionHash`, `proposalHash`, and (via F74) `objectiveId` — never re-declared |
| F69 Conversation / Turn | a Turn-derived objective reads the durable turn + carries its `conversationId`/`turnId` — **no** new store |
| `CognitiveMemoryProvenance` field vocabulary | provenance reuses actor/tenant/trace/conversation/turn/ref — **no** parallel provenance base |
| F73 readiness / F74 scope | F75 feeds them ONLY through the ACCEPTED gate — untouched otherwise |
| `sortedUniqueStrings` / `isNonEmpty` | helpers reused, no second normalizer |

| Forbidden primitive | F75 |
|---|---|
| New store / table / migration / database | **0** |
| New hash authority | **0** (reuses `hashContent`) |
| New LLM / embedding / retrieval / API call | **0** (acquisition is pure IO-free; free-text inference not implemented) |
| New execution door / route / tool | **0** (`server.ts` untouched) |
| New authority / permission / role / approval / memory type / graph type | **0** |
| New context stored field | **0** (acquisition/proposal are on-demand, never persisted) |

## 6. ACQUISITION MODEL (mission §5)

A minimal, explicit vocabulary distinguishes origin and outcome:

```ts
export const OBJECTIVE_ORIGINS = ["EXPLICIT", "DERIVED", "PROPOSED", "UNKNOWN"] as const;
export const OBJECTIVE_ACQUISITION_STATUSES = ["ACCEPTED", "INSUFFICIENT", "AMBIGUOUS", "INVALID"] as const;
```

- **EXPLICIT** — the caller directly supplies a structured `CognitiveObjective`.
- **DERIVED** — built deterministically from already-structured, reliable data (a `{subject,property}` derived source, or a durable F69 Turn).
- **PROPOSED** — offered by a **future** probabilistic layer; inert until accepted (§24).
- **UNKNOWN** — no reliable objective could be established.

`acquireCognitiveObjective({tenantId, provenance, explicit?, derived?, requestText?})` is THE deterministic frontier. Its precedence is purely structural; `requestText` is **read but never turned into an objective**. It returns a `CognitiveObjectiveAcquisition`:

```ts
export interface CognitiveObjectiveAcquisition {
  tenantId: string;
  status: ObjectiveAcquisitionStatus;   // ACCEPTED | INSUFFICIENT | AMBIGUOUS | INVALID
  origin: ObjectiveOrigin;              // EXPLICIT | DERIVED | PROPOSED | UNKNOWN
  objective: CognitiveObjective | null; // present ONLY when ACCEPTED
  objectiveId: string | null;           // = objective?.objectiveId ?? null
  provenance: CognitiveObjectiveProvenance;
  reasons: readonly string[];           // sorted-unique; EMPTY when ACCEPTED, NON-EMPTY otherwise
  acquisitionHash: string;              // hashContent over the canonical core
}
```

Deterministic decision (mission §15): empty tenant / incoherent provenance / provenance-tenant≠tenant ⇒ **INVALID**; no explicit & no derived ⇒ **INSUFFICIENT** (never fabricated); any present-but-invalid source ⇒ **INVALID**; both valid + same `objectiveId` ⇒ **ACCEPTED (EXPLICIT)**; both valid + different ⇒ **AMBIGUOUS** (objective null, reasons cite both ids); a single valid source ⇒ **ACCEPTED** (EXPLICIT or DERIVED).

## 7. NORMALIZATION (mission §7)

`normalizeCognitiveObjective(draft, expectedTenantId?)` is **pure, IO-free** (no LLM/embedding/DB/API/clock/random). It reuses `buildCognitiveObjective` (trims, slot-normalizes: drop-empty, sort, de-dup) + `validateCognitiveObjective` and returns `{ ok, objective|null, errors }`. A null draft is INSUFFICIENT, not a fabrication; a non-object is INVALID. At equivalent inputs the output is **byte-identical** (proven U5, U6, S6/S7, D2).

## 8. OBJECTIVE IDENTITY (mission §8)

Identity is F74's: `objectiveId = objective_<hashContent(objectiveCore)>`, reused verbatim — **no new cryptographic authority**. Proven:
- same objective ⇒ same identity (S7, D2);
- different slot order ⇒ same canonical identity (inherited from F74, re-asserted U5);
- modified subject ⇒ different identity (S6, D5);
- modified property ⇒ different identity (U5);
- modified tenant ⇒ different identity (F74 cross-tenant check + U9/S8).
An objective of one tenant is never interchangeable with another (S8, D4, U9).

## 9. PROVENANCE (mission §9)

`CognitiveObjectiveProvenance` keeps the objective's **origin DISTINCT from its content** and answers "where did this objective come from" **without granting anything**:

```ts
export interface CognitiveObjectiveProvenance {
  actorId: string; tenantId: string; contextTraceId: string;
  source: string;                 // "USER_INPUT" | "TURN" | "PROPOSAL" | "UNKNOWN"
  sourceRef: string | null;
  conversationId: string | null;  // F69 origin conversation, when turn-derived
  turnId: string | null;          // F69 origin turn — Turn identity stays DISTINCT from objective identity (§14)
}
```

It reuses the `CognitiveMemoryProvenance` field vocabulary — no new provenance base. Proven U6 (provenance-distinct-from-content), S5 / D1 (turn→conversation/turn traceability).

## 10. AMBIGUITY (mission §15)

Ambiguity is a first-class, deterministic, **fail-closed** outcome, never silently resolved. When two present structured sources disagree, `acquireCognitiveObjective` returns **AMBIGUOUS** with `objective=null` and a reason citing both `objectiveId`s. An unresolved ambiguity can never produce a silently-accepted objective (U4, S3, and its validation record is itself hashable + valid).

## 11. VALIDATION (mission §15/§16)

`validateCognitiveObjectiveAcquisition(a, expectedTenantId?)` is fail-closed and enforces the state invariants:
- **ACCEPTED** ⇔ a non-null, valid objective + `objectiveId` matching + empty reasons + origin ≠ UNKNOWN;
- every non-ACCEPTED state ⇒ no objective, no objectiveId, ≥1 reason;
- provenance coherent + tenant-aligned;
- `acquisitionHash` re-bound over the canonical core (`OBJECTIVE_ACQUISITION_HASH_MISMATCH`);
- `expectedTenantId` mismatch ⇒ `OBJECTIVE_ACQUISITION_TENANT_MISMATCH`.
`validateCognitiveObjectiveProposal` / `validateCognitiveObjectiveProvenance` mirror the same discipline. Tampering is detectable (U9, D5).

## 12. F74 INTEGRATION (mission §12)

The gate is explicit and one-directional:

```ts
export function acceptedObjectiveForScope(a): CognitiveObjective | null {
  return a && a.status === "ACCEPTED" ? a.objective : null;
}
```

F74 `scopeConflictsToObjective` is fed **only** by an ACCEPTED objective. For any other status the gate yields `null`, so F74 is **never called as if an objective existed**. Proven S1 (ACCEPTED→F74→F73 BLOCKED), S2/S3/S4 (non-ACCEPTED→null), P1 (`runCognitiveAgent` carries the SCOPE block with `objectiveId=` only when ACCEPTED), P2 (INSUFFICIENT→no scope block), D1/D4.

## 13. F73 COMPATIBILITY (mission §13)

`NO OBJECTIVE → EXISTING BEHAVIOUR`: when the gate returns null, `evaluateCognitiveContextReadiness` runs its F74/F73 default (every conflict blocks) and the `readinessHash` is **byte-identical** to the pre-objective default. No persistent `CognitiveContext` field is added; acquisition is an additive on-demand projection; historical context hashes are unchanged. Proven S2 (`gated.readinessHash === legacy.readinessHash`), D3.

## 14. PROMPT SAFETY (mission §17)

The F75 objective reaches the planner as **data already rendered by the existing F74 COGNITIVE CONFLICT SCOPE block** (`objectiveId=…`, UNTRUSTED-DATA, "GRANTS nothing and RESOLVES nothing"). No new prompt section is required, and the common prompt stays byte-identical when there is no ACCEPTED objective. Objective content can never modify permissions, Governor rules, impose READY, resolve a conflict, authorize execution, or change tenant/security policy — `validatePlanProposal` rejects out-of-policy tools (proven P1/P2/P3, including `evil.exfiltrate` denial).

## 15. TENANT ISOLATION (mission §16)

Covered and proven:
- objective / subject / provenance / proposal of another tenant ⇒ rejected (U9, S8);
- provenance tenant ≠ acquisition tenant ⇒ **INVALID** (D4);
- turn belonging to another tenant ⇒ **INVALID** (`OBJECTIVE_ACQUISITION_TENANT_MISMATCH`, U3);
- forged tenant / forged identity ⇒ validator fails (U9, D5);
- a foreign objective scopes A's durable conflicts as `UNKNOWN ⇒ TENANT_MISMATCH ⇒ BLOCKED` (D4).

## 16. TEST RESULTS (mission §18)

- **Unit** `tests/unit/foundation-75-objective-acquisition.test.mjs` — **24/24 pass, 0 fail, 0 skip**. U0 vocabularies; U1 explicit valid/invalid/absent (ACCEPTED/INVALID/INSUFFICIENT); U2 derived structured → ACCEPTED, empty-property → hard INVALID; U3 Turn-derived provenance + text-turn INSUFFICIENT + foreign-tenant INVALID; U4 deterministic AMBIGUOUS vs ACCEPTED(identical); U5 normalization == `buildCognitiveObjective` identity + modified subject/property/tenant → 4 distinct ids; U6 determinism + provenance≠content; U7 proposal boundary (separate id space, valid→ACCEPTED origin PROPOSED, invalid rejected, no authority fields); U8 F74 gate (ACCEPTED→RELEVANT→BLOCKED; INSUFFICIENT→null→byte-identical readinessHash); U9 cross-tenant + tampered hash + hidden objective.
- **Integration** `tests/integration/foundation-75-objective-acquisition.test.mjs` — **11/11 pass** (S1 valid→F74→F73 BLOCKED; S2 free text→INSUFFICIENT→byte-identical; S3 AMBIGUOUS fail-closed; S4 INVALID; S5 Turn-derived provenance; S6/S7 modified→different id, reconstructed→identical `objectiveId`+`acquisitionHash`; S8 tenant mismatch; S9/S10/S11 relevant→BLOCKED, out-of-scope→READY with unchanged `conflictIds`, UNKNOWN→BLOCKED; P1 SCOPE block from an acquired objective; P2 INSUFFICIENT→no scope block; P3 no authority + `validatePlanProposal` rejects `evil.exfiltrate`). All eleven mandatory scenarios covered.

No test declared live passed by being skipped.

## 17. LIVE PROOF (durability, mission §18/§20)

`tests/database/foundation-75-durable-acquisition.test.mjs` — **5/5 pass, 0 skipped** on real Neon PostgreSQL (honest probe gate; SKIP-if-BLOCKED, never faked as PASS):
- **D1 RECONSTRUCT** — an ACCEPTED objective + `acquisitionHash` re-derive from a real durable PG `{subject,property}` Turn via `acquireObjectiveFromTurn` (never a Map), and feed the durable F74/F73 chain to `BLOCKED_CONFLICT`.
- **D2 RESTART** — after `plane.shutdown()` + reopen, the SAME durable Turn re-acquires the **identical** `objectiveId` + `acquisitionHash`, and the fed `readinessHash` is identical.
- **D3** — a durable free-text Turn yields **INSUFFICIENT**; the F74 gate stays null; readiness **byte-identical** to the no-objective default.
- **D4 TENANT** — a foreign objective leaves A's durable conflicts `UNKNOWN ⇒ BLOCKED`; cross-tenant readiness fails; a provenance-tenant-mismatch acquisition is **INVALID**.
- **D5 INTEGRITY** — a modified durable Turn subject ⇒ a **different** `objectiveId`; a state-inconsistent record (ACCEPTED with objective dropped) and a forged-status record (ACCEPTED→INSUFFICIENT without rebinding) are both detected (`STATE_INCONSISTENT`, `HASH_MISMATCH`); the honest record re-binds via the ONE `hashContent`.

The objective itself is **not** stored; the proof is that the canonical representation is **reconstructible identically** from existing durable data. No persistence was added, so the mission §18 "stop before widening scope" clause is not triggered.

## 18. ARCHITECTURE GUARDS (mission §19)

No guard removed, weakened, allowlisted, or re-scoped. F75 symbols avoid the guarded identifiers; `server.ts` is untouched so guard **14ak** stays green. **37/37 pass.**

## 19. SECURITY / SECRET SCAN (mission §21)

Ran over all F75-touched files (`cognitive.ts`, the three F75 test files). **0 credential-shaped hits.** No real `DATABASE_URL`, Neon password, token, or API key was written into any report, fixture, or versioned file. The previously-compromised Neon credential remains compromised and is never reintroduced.

## 20. NEW AUTHORITIES (mission §22)

**0.** F75 decides nothing, grants nothing, executes nothing, and approves nothing. An acquisition/proposal can **never** authorize an action; authority stays with the Governor + Agent Runtime. `PROPOSAL → VALIDATION → GOVERNED OBJECTIVE`, never `LLM → AUTHORITY`.

## 21. NEW EXECUTION DOORS (mission §22)

**0.** No route/tool/executor/runtime wiring added. The accepted objective threads through the **existing** planner seam (`CognitivePlanParams.cognitiveObjective`, already present from F74); `server.ts` is unchanged. `NEW_LLM_CALLS = 0`.

## 22. NEW STORES / TABLES / MIGRATIONS (mission §22)

**0 / 0 / 0.** Also `NEW_MEMORY_TYPES = 0`, `NEW_GRAPH_TYPES = 0`, `NEW_PERMISSION_TYPES = 0`, `NEW_HASH_AUTHORITIES = 0`. Acquisition + proposal are pure on-demand projections, never persisted.

## 23. LIMITATIONS (honest)

- **FREE_TEXT_OBJECTIVE_INFERENCE = NOT IN SCOPE.** F75 does not parse free text into an objective. A present-but-unstructured request yields the honest `INSUFFICIENT`, never a fabricated subject (mission §6/§23). The boundary is proven: an `EXPLICIT` structured objective, or a `DERIVED` objective from already-structured Turn data, is the ONLY path to `ACCEPTED` — and a future probabilistic layer can be added through the inert `ObjectiveProposal` contract **without** changing `CognitiveObjective`'s authority (§24).
- F75 does not resolve ambiguity, does not detect conflicts (F72), does not decide relevance (F74), and does not change readiness semantics (F73).
- The `DERIVED` path is intentionally narrow: only an already-structured `{subject,property}` Turn is usable; anything else is `INSUFFICIENT`.
- A future typed-fact extractor at write time (broadening the structured-assertion producer) is a **future** foundation, not assumed here.

## 24. FUTURE LLM BOUNDARY (mission §10/§11)

A `CognitiveObjectiveProposal` contract defines — without any LLM call — how a future probabilistic layer may propose an objective:

```ts
proposeCognitiveObjective(draft, provenance) -> { ok, proposal|null, errors }   // inert, hashable, tenant/provenance-bound
acceptObjectiveProposal(proposal, expectedTenantId?) -> CognitiveObjectiveAcquisition // PROPOSAL -> VALIDATION -> GOVERNED
```

A proposal has its **own id namespace** (`objective_proposal_<hash>`), distinct from `objective_<hash>`. A proposal is **NOT** an accepted objective; `acceptObjectiveProposal` re-runs the SAME F74 normalization+validation, so an invalid proposal is REJECTED (`status=INVALID`, `origin=PROPOSED`, `objective=null`) and can never authorize anything. Proven U7. This is the documented, authority-preserving extension point.

## 25. SUCCESS CRITERIA (mission §23)

| Criterion | Proven |
|---|---|
| OBJECTIVE_ACQUISITION_BOUNDARY | §6, U0–U4, S1–S4, D1 |
| OBJECTIVE_VALIDATION | §11, U1/U9, S4, D5 |
| OBJECTIVE_NORMALIZATION | §7, U5/U6, S6/S7, D2 |
| OBJECTIVE_CANONICAL_IDENTITY | §8, U5, S6/S7, D5 |
| OBJECTIVE_PROVENANCE | §9, U6, S5, D1 |
| AMBIGUITY_HANDLING | §10, U4, S3 |
| FAIL_CLOSED | §10/§11, U1–U4, S2–S4, D3/D4 |
| TENANT_ISOLATION | §15, U9, S8, D4 |
| F74_INTEGRATION | §12, S1/S9/S10/S11, P1, D1 |
| F73_COMPATIBILITY | §13, S2, D3 (byte-identical) |
| PROMPT_SAFETY | §14, P1/P2/P3 |
| PROPOSAL_SEPARATION | §24, U7 |
| NO_NEW_AUTHORITY | §20 (0) |
| NO_NEW_EXECUTION_DOOR | §21 (0) |

`FREE_TEXT_OBJECTIVE_INFERENCE = NOT IN SCOPE` is documented (§23) and the extension boundary is proven without altering `CognitiveObjective` authority.

## 26. FINAL VERDICT

**A — COMPLETE / RUNTIME + DURABILITY PROVEN.**

F75 is a pure, deterministic, tenant-safe, fail-closed acquisition + normalization frontier that turns a real cognitive request into EITHER a valid canonical `CognitiveObjective` (reusing F74 entirely) OR an explicit `INSUFFICIENT` / `AMBIGUOUS` / `INVALID` state, with a traceable provenance kept distinct from content. It feeds F74 only through an ACCEPTED gate, leaves the no-objective path byte-identical to F73/F74, persists nothing, creates no authority/hash/LLM-call/store/migration/permission, and preserves all 37 architecture guards. Free-text→objective inference is explicitly NOT in scope, with the inert `ObjectiveProposal` contract proven as the future, authority-preserving extension point. Proven over the runtime assembly and real durable PostgreSQL with physical-restart reconstruction.

## 27. STOP

**STOP = TRUE. FOUNDATION-76 = NOT STARTED.**

No further phase is begun. Wait for human review of this report before any next step.
