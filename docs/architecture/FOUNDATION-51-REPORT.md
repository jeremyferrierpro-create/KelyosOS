# FOUNDATION-51 — GENERIC GOVERNED VERTICAL EXECUTION SPINE

## 1. Executive Summary

FOUNDATION-50 produced a **second** real governed vertical slice (DOCUMENT) that re-derives
its `ExecutionProof` with code **byte-identical** to the PROJECT slice's private `proofFrom`.
With two real consumers now proven, the single duplicated **generic authority** in the vertical
plane — the `run + events -> ExecutionProof` mapping — was consolidated into one capability-free
derivation door.

The disciplined, evidence-first outcome is a **minimal REFACTOR**:

- **One** abstraction was justified and extracted: `deriveExecutionProof` in a new module
  `services/api/src/execution-spine.ts`, consumed by **both** PROJECT and DOCUMENT.
- Every other repeated pattern was classified as **capability glue** or **intentional
  duplication** and deliberately **left inside the verticals** (§6/§7/§19). No orchestrator,
  plugin system or "universal vertical manager" was created.

Central answer: **YES — GENERIC EXECUTION SPINE PROVEN** (VERDICT A). Zero duplicated
authority, zero capability leakage, zero behavioural regression.

## 2. Central Question

> Can the repeated execution semantics of the PROJECT and DOCUMENT vertical slices now be
> consolidated into a single governed vertical execution spine, with zero duplicated authority,
> zero capability leakage, and zero behavioral regression?

## 3. Central Answer

**YES — GENERIC EXECUTION SPINE PROVEN.**

The proof-derivation semantics were **proven identical** (byte-for-byte `proofFrom` in both
verticals, reading only `DataStorePort.getRun/listEvents` and assembling the single
`ExecutionProof` contract). That duplication is now ONE shared generic door used by both
slices. After consolidation the vertical plane contains exactly one derivation authority, and
each slice keeps only its own capability glue. Nothing else met the two-consumer + same-
semantics + stable-boundary + capability-free test.

## 4. F49 / F50 Audit

- **F49 (second-slice readiness)** identified `proofFrom` as module-private in
  `project-vertical.ts` and REFUSED to extract it (W1) because it had only ONE consumer — the
  two-consumer rule. F49's own test `S7` pinned "the PROJECT proof derivation reads the generic
  DataStorePort".
- **F50 (second vertical)** DELIBERATELY duplicated `proofFrom` into `document-vertical.ts`
  (§19) rather than pre-maturely abstracting; its comment even recorded that a "future phase"
  would consolidate once a second real consumer existed.
- F51 is that future phase. The pre-condition (a second real consumer) is now satisfied, so the
  deferred extraction is executed — not widened, not generalized beyond the proven copy.

Authorities audited and confirmed single: IR root + `validateIr`, `Governor`/`RiskLevel`,
`ApprovalStore`, `ToolPlaneOperator`/`ToolExecutor`, `buildArtifact` (F22),
`renderArtifact`/`validateRenderedArtifact` (F23), `DataStorePort`, `ExecutionProof` contract,
the one HTTP server, the AI frontier.

## 5. Duplication Inventory

Classification legend: **GENERIC** (truly shared semantics) · **GLUE** (capability-specific) ·
**ACCIDENTAL** (looks duplicated, semantically distinct) · **INTENTIONAL** (kept on purpose).

| Pattern              | PROJECT source            | DOCUMENT source           | Identical? | Decision          |
| -------------------- | ------------------------- | ------------------------- | ---------- | ----------------- |
| IR validation        | `validateProjectIr`       | `validateDocumentIr`      | compose same `validateIr` | GLUE (per-capability validator alias) |
| risk classification  | `classifyRisk` (Governor) | `classifyRisk` (Governor) | YES — same authority already shared | none to extract |
| approval             | `ApprovalStore.request/resolve` | same | YES — same authority | none to extract |
| tool execution       | `operator.execute`        | `operator.execute`        | YES — same door (14j) | none to extract |
| artifact creation    | `buildArtifact`           | `buildArtifact`           | YES — same F22 authority | none to extract |
| rendering            | `renderArtifact`          | `renderArtifact`          | YES — same F23 authority | none to extract |
| rendered validation  | `validateRenderedArtifact`| `validateRenderedArtifact`| YES — same F23 authority | none to extract |
| serving gate         | `rendered_` fail-closed check | `rendered_` fail-closed check | structurally identical, 2-line error-code differs | GLUE/INTENTIONAL (kept) |
| **ExecutionProof derivation** | **private `proofFrom`** | **private `proofFrom` (byte-identical)** | **YES** | **GENERIC → EXTRACTED** |
| proof reconstruction | `getProject` re-read      | `getDocument` re-read     | identical call into the door | uses extracted door |
| tenant enforcement   | `DataStorePort` gate      | `DataStorePort` gate      | YES — same authority | none to extract |
| error handling       | `PROJECT_*` codes         | `DOCUMENT_*` codes        | capability vocabulary | GLUE (kept) |
| HTTP lifecycle       | `/api/projects*`          | `/api/documents*`         | distinct routes | GLUE (kept, §11) |
| security checks      | XSS/escape, tenant, fail-closed | XSS/escape, tenant, fail-closed | shared authorities; per-serializer | GLUE (kept) |
| create/validate orchestration | run lifecycle around IR/execute args | same skeleton, different IR step + record shape | SKELETON generic, BODY capability | GLUE/INTENTIONAL (kept, §7) |

The ONLY item that is a duplicated **authority** (not glue) is the ExecutionProof derivation.

## 6. PROJECT vs DOCUMENT Comparison (proof derivation)

Both `proofFrom` bodies were identical line-for-line (the F50 handoff summary was lossy; the
real files match). Both map:
`store.getRun(ctx, runId)` + `store.listEvents(ctx, runId)` → `{ runId, tenantId, traceId,
eventSeq, eventTypes, executionId, finalized: isTerminal(status), toolId, status, result,
idempotencyKey, createdAt, startedAt, finishedAt }`, with `catch → return null` (fail-closed).
Neither reads any capability field; both return the exact `ExecutionProof` contract shape.
Semantics are identical → the §18 test passes.

## 7. Candidate Abstractions

1. **Shared proof door** (`deriveExecutionProof`) — SELECTED.
2. Vertical create/validate orchestrator — REJECTED (§8).
3. Shared `serveRenderedArtifact` gate — REJECTED (§8).
4. Shared `MaterializedArtifact`/`ArtifactShape`/`*View` types — REJECTED (§8).

## 8. Rejected Abstractions

- **Orchestrator** (`executeEverything`): §7 explicitly warns this "could become a new
  authority"; the create/validate bodies differ in the input→IR step, record shape, tool id and
  execute payload — the boundary would be built around capability specifics (§18-D fails,
  §19 forbids `UniversalVerticalManager`).
- **Serve gate**: the only difference is a `*_NOT_FOUND` string; the two-line `rendered_` check
  is an invariant already PROVEN load-bearing per slice. Extracting it parameterises on a
  capability error vocabulary — not a stable generic boundary.
- **Shared view/artifact response types**: local structural mirrors; sharing them would couple
  the two capabilities' projections for cosmetic gain, contrary to §6.

## 9. Selected Abstraction(s)

`services/api/src/execution-spine.ts`:

```ts
export function deriveExecutionProof(
  store: DataStorePort, ctx: TenantContext, runId: string, executionId: string | null,
): Promise<ExecutionProof | null>
```

- Depends ONLY on `@kelyos/data` (`isTerminal`, `DataStorePort`, `TenantContext`) and
  `@kelyos/contracts` (`ExecutionProof`). Zero new dependency, zero package.json change.
- Knows no PROJECT/DOCUMENT/CRM/ERP concept and no tool id (§5/§18-E).
- Reads only through `getRun`/`listEvents`; fail-closed to `null`.

Both `project-vertical.ts` and `document-vertical.ts` now import and call it; each retains no
private `proofFrom` (the `isTerminal` import became unused there and was removed).

## 10. Architecture Before

```
project-vertical.ts  ── private proofFrom ──> DataStorePort ─┐
                                                             ├─> ExecutionProof (2 copies)
document-vertical.ts ── private proofFrom ───────────────────┘
```

## 11. Architecture After

```
project-vertical.ts  ─┐
                     ├─> execution-spine.ts :: deriveExecutionProof ──> DataStorePort ──> ExecutionProof (1 door)
document-vertical.ts ┘
```

Capability glue (IR build/validate, tool id, artifact/render, serve, routes, error codes)
remains in each vertical, composing the already-shared authorities.

## 12. Authority Analysis

Exactly one of each (verified by guard 14ah + G7 + existing 14af/14v/14y/14z/14ag):
1 IR root · 1 `validateIr` · 1 Governor · 1 ApprovalStore · 1 ToolPlaneOperator/ToolExecutor ·
1 Artifact (F22) · 1 Renderer (F23) · **1 ExecutionProof derivation** (was effectively 2 copies,
now 1 shared door) · 1 DataStorePort · 1 HTTP server · 1 AI frontier. The spine constructs NO
parallel authority and re-declares no existing one.

## 13. ExecutionProof

Both slices derive via the shared door. Proven preserved (G1–G4): `proof.runId ===
executionRunId`; lineage `sourceIrId/artifactId/renderedArtifactId/rendererId` carried through
`proof.result`; identical canonical field set for both. G1 additionally calls
`deriveExecutionProof` directly against the live store and asserts equality with the vertical's
HTTP-returned proof (`runId/status/toolId/finalized/tenantId/traceId/eventSeq/eventTypes`).

## 14. Artifact / Renderer

F22/F23 contracts were NOT modified (`CODE_CHANGE = 0` for them). Both verticals continue to
reuse `buildArtifact` + `renderArtifact` + `validateRenderedArtifact`; the `rendered_` serve gate
stays load-bearing (guards 14y/14z unchanged, consumer allowlists still exactly the two slices).

## 15. Governance

The consolidation touches only a read-only projection helper. No capability can bypass
Governor/ApprovalStore/ToolExecutor: the spine neither authorizes nor executes; the operator door
(guard 14j) and approval transitions are unchanged in both verticals.

## 16. Security

Re-validated with no weakening: tenant boundary (`DataStorePort.getRun` gate — a foreign run
yields `null`), approval authorization, XSS escaping (per-slice serializer, untouched),
traversal/unknown-id 404, fail-closed validation, forbidden-field/secret handling unchanged.
The generic door never becomes a bypass — it returns `null` on any unreadable/foreign run.

## 17. Tests

New file `tests/integration/foundation-51-spine.test.mjs` — **7/7 pass**:
G1 shared proof authority (live door === HTTP view + both consumers wired + no private copy) ·
G2 PROJECT regression · G3 DOCUMENT regression · G4 lineage equivalence · G5 rejection preserved
(both) · G6 capability isolation · G7 no authority duplication.
New guard **14ah** in `tests/unit/architecture.test.mjs` (spine purity + capability-free +
single door + both consumers). `foundation-49-second-slice.test.mjs` S7 updated to follow the
derivation to its single shared home (invariant preserved, not weakened).

## 18. Regression

| Metric   | F50 baseline | F51 result | Δ |
| -------- | ------------ | ---------- | - |
| tests    | 1283         | 1291       | +8 (7 G + 1 guard) |
| suites   | 543          | 544        | +1 (new integration file) |
| pass     | 1236         | 1244       | +8 |
| fail     | 0            | 0          | 0 |
| skipped  | 47           | 47         | 0 |
| todo     | 0            | 0          | 0 |

**0 regressions · 0 failures · 0 fabricated skips.** tsc `-b` EXIT 0.

## 19. PostgreSQL Boundary

F42 NOT resolved. Backend remains memory in this environment: `POSTGRES = BLOCKED`. The spine is
pure `DataStorePort` and therefore backend-agnostic — it works identically under Memory or Pg,
with no abstraction added to route around F42 (§20).

## 20. PROJECT/DOCUMENT Isolation

- The generic spine names neither PROJECT nor DOCUMENT (guard 14ah + G6; comments stripped).
- DOCUMENT slice still references no PROJECT symbol (14ag unchanged, still green).
- PROJECT slice still the sole sanctioned PROJECT consumer (14af unchanged, still green).
- Extracting the door required a NEUTRAL module (document-vertical may not import
  project-vertical per 14ag) — which is precisely why a shared capability-free file, not a
  cross-vertical import, is the correct home.

## 21. Evidence Matrix

| Invariant | Status | Evidence |
| --------- | ------ | -------- |
| two real consumers exist | PROVEN | identical `proofFrom` in project-vertical.ts + document-vertical.ts |
| shared semantic pattern exists | PROVEN | §6 byte-identical body over generic contracts |
| abstraction justified | PROVEN | §18 A–E all YES; two-consumer rule met |
| generic boundary has no PROJECT | PROVEN | guard 14ah + G6 |
| generic boundary has no DOCUMENT | PROVEN | guard 14ah + G6 |
| single proof authority | PROVEN | G7 door count === 1; both verticals call it; neither keeps `proofFrom` |
| single artifact authority | PROVEN | 14y unchanged; CODE_CHANGE=0 on artifact.ts |
| single renderer authority | PROVEN | 14z unchanged; CODE_CHANGE=0 on renderer.ts |
| single governor | PROVEN | no Governor constructed in spine; 14af/14ag |
| single executor/operator | PROVEN | G7 server counts === 1 |
| single datastore authority | PROVEN | spine reads only `DataStorePort.getRun/listEvents` |
| PROJECT regression | PROVEN | G2 + F41/F46/F47/F48 green in full suite |
| DOCUMENT regression | PROVEN | G3 + F50 S1–S7 green in full suite |
| lineage preserved | PROVEN | G1 + G4 |
| rejection preserved | PROVEN | G5 (both DENIED → no artifact/proof, serve 409) |
| security preserved | PROVEN | §16; G5 fail-closed; scans clean |
| PostgreSQL | BLOCKED | F42 unresolved; memory only |

## 22. Remaining Technical Debt

- The create/validate **orchestration skeleton** remains duplicated per vertical. Deliberate:
  consolidating it would need a capability-parameterised orchestrator (a new authority risk). If
  a THIRD vertical appears and a *stable, capability-free* lifecycle boundary emerges, revisit.
- The `rendered_` serve gate check is duplicated (2-line difference). Left in place for
  capability error-vocabulary clarity; a future gate helper is optional, not proven necessary.
- `foundation-49 S7` now points at the shared door; if the door ever moves, update it there.

## 23. Final Verdict

**VERDICT A — GENERIC EXECUTION SPINE PROVEN.**

Both real consumers were compared in code; exactly one duplication was proven semantically
identical and justified; it was extracted; PROJECT and DOCUMENT both use it; no capability
concept entered the generic core; no parallel authority was created; both slices stay
functional; ExecutionProof/Artifact/Renderer/Governance remain correct; all tests and guards are
green; there are zero regressions. Everything else was correctly retained as capability glue.

## 24. STOP

```text
STOP = TRUE
```

Do NOT start FOUNDATION-52. Do NOT introduce CRM, ERP, Voice, Agents, Figma, React, PC-control,
self-evolution or PostgreSQL. Do NOT create a third capability. Do NOT turn KelyOS into an
abstract framework.

---

## Final Phase Report

```text
FOUNDATION-51
STATUS = COMPLETE
VERDICT = A
CENTRAL_ANSWER = YES — GENERIC EXECUTION SPINE PROVEN
ABSTRACTION_DECISION = EXTRACT ONLY THE PROOF DERIVATION; KEEP CREATE/VALIDATE/SERVE AS CAPABILITY GLUE
CODE_CHANGE = ADDITIVE / REFACTOR (1 new module; both verticals rewired; artifact/renderer/contracts unchanged)
SHARED_PROOF_AUTHORITY = PROVEN (execution-spine.ts :: deriveExecutionProof — 1 door, both consumers)
SHARED_EXECUTION_PATTERN = CONTRACT-PROVEN (governor/approval/operator/artifact/renderer/datastore reused by both)
PROJECT = PROVEN (regression green)
DOCUMENT = PROVEN (regression green)
GOVERNANCE = PROVEN (no bypass introduced)
APPROVAL = PROVEN
ARTIFACT = PROVEN (CODE_CHANGE=0 on artifact.ts)
RENDERER = PROVEN (CODE_CHANGE=0 on renderer.ts)
EXECUTION_PROOF = PROVEN (both derive via the single door; runId === executionRunId)
LINEAGE = PROVEN (G1 + G4)
SECURITY = TESTED (tenant gate, fail-closed null, no weakening)
POSTGRES = BLOCKED (F42 unresolved, memory only)
BROWSER = NOT IN SCOPE
TSC = PASS
GUARDS = 34/34
FULL_SUITE = 1291/544/1244/0/47/0
NEW_TESTS = 8 (G1–G7 + guard 14ah)
FAILURES = 0
SKIPS = 47 (0 fabricated)
PROJECT_LEAKAGE = 0 (into the generic core)
DOCUMENT_LEAKAGE = 0 (into the generic core)
MOCK_SCAN = CLEAN (comments only)
FAKE_STATE_SCAN = CLEAN
SECRET_SCAN = CLEAN (only localhost base URL)
DELIVERABLES = FOUNDATION-51-REPORT.md + kelyos_vnext_foundation_51.json
STOP = TRUE
NEXT_PHASE = NONE
```
