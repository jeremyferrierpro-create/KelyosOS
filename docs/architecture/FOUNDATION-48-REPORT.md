# FOUNDATION-48 — PROJECT Vertical Slice Hardening & Reuse Boundary Audit

> Central question answered: **YES — REUSABLE FOUNDATION PROVEN** (verdict A), with
> the reuse boundaries precisely drawn: what is reusable **now**, what is reusable
> **after an additive contract extension**, and what legitimately stays **PROJECT-specific**.
> `CODE_CHANGE = 0` (production). Diagnosis precision was prioritized over the verdict.

## §1 Executive Summary

FOUNDATION-48 adds no capability. It independently audits whether the end-to-end PROJECT
vertical slice (F41–F47) is a genuinely **reusable architectural pattern** or merely a
working one-off slice. The audit reconstructs the authorities from source and contracts,
maps hidden couplings, verifies the LLM/runtime and frontend/backend boundaries, analyses
F22/F23/ExecutionProof/DataStore for PROJECT-independence, and adds one reuse/genericity
architecture test.

Findings: the shared authorities (IR root, validateIr, Governor/Risk/ApprovalStore,
ToolExecutor, Artifact F22, Renderer F23, ExecutionProof, DataStorePort) are all
**PROJECT-independent and single**. PROJECT is one additive `irType` on a 9-type root;
F22 declares four source IR types (DOCUMENT/DESIGN/GRAPH/PROJECT); F23's target vocabulary
is format-based (no PROJECT target). No new authority, no contract change. **Verdict A.**
Durability (PostgreSQL) stays BLOCKED and is orthogonal to reusability.

## §2 Central Question

*Is the current PROJECT vertical slice sufficiently hardened, delimited and contractually
clean to become a reusable foundation for future KelyOS capabilities, without creating a
new authority or prematurely becoming CRM/ERP/Agents?*

Answer: **YES — REUSABLE FOUNDATION PROVEN**, with the precise boundaries in §16/§17. The
slice is a real, demonstrated, reusable pattern; the diagnosis below shows exactly which
parts are generic, which are PROJECT-specific, and what a second capability must extend.

## §3 Baseline F47

tsc EXIT 0; guards 32/32; full suite **1260 / 540 suites / 1213 pass / 0 fail / 47 skip**.
Chain Requirement→IR→approval→Artifact F22→Renderer F23→served→ExecutionProof runtime-proven;
`proof.runId === executionRunId`; PostgreSQL BLOCKED.

## §4 Audit Scope

Source + contracts + tests + guards + dependency inspection of the PROJECT slice and every
authority it composes. Reusability classification. Optional minimal hardening. No runtime
behavior change.

## §5 Architecture Map

`Requirement → normalizeSpec → buildProjectIr(+validateProjectIr/validateIr) → governed
draft run (RunRegistry) → ApprovalStore PENDING → validateProject(APPROVED) →
ToolPlaneOperator.execute("project.materialize") → ToolExecutor (idempotent exec run) →
handler buildSpecArtifact → buildArtifact(F22) → renderArtifact(F23)+validateRenderedArtifact
→ run.result (MaterializedArtifact) → runs.complete → proofFrom(runId) → ExecutionProof →
GET /api/projects/:id/artifact serves the F23-bound markdown/html.` All AI (when used via
`/propose`) goes through `runControlledInference` (Governor→Gateway→provider) only.

## §6 Authority Matrix (§5 of the spec)

| Authority | Module | Role | PROJECT uses? | Generic? | PROJECT coupling | Reusable? | Risk |
|---|---|---|---|---|---|---|---|
| KelyosIr root | contracts/intelligence.ts | sole IR root (9 irTypes) | yes (irType PROJECT) | YES | none | REUSABLE NOW | none |
| validateIr | contracts/validator.ts | sole structural validator | yes (composed) | YES | none | REUSABLE NOW | none |
| PROJECT payload | contracts/project.ts | additive PROJECT payload/validator | IS the PROJECT layer | additive | PROJECT-SPECIFIC (correct) | n/a (payload) | none |
| RiskLevel / classifyRisk | core/governor | risk classification | yes (SENSITIVE→L3) | YES | none | REUSABLE NOW | none |
| Governor / admission | runtime ResourceGovernor | admission + concurrency | indirect | YES | none | REUSABLE NOW | none |
| approvalRequired | tools registry def | gate flag | yes | YES | none | REUSABLE NOW | none |
| ApprovalStore | data/approvals.ts | human decision state | yes | YES | none | REUSABLE NOW | none |
| ToolExecutor / Operator | tools | single execution path | yes | YES | none | REUSABLE NOW | none |
| Artifact F22 | contracts/artifact.ts | output representation (4 src IR types) | yes (DOCUMENT) | YES | none | REUSABLE NOW | none |
| Renderer F23 | contracts/renderer.ts | binds/validates RenderedArtifact | yes | YES | none | REUSABLE NOW | descriptor-only by design |
| ExecutionProof | contracts + proofFrom | run+event derived proof | yes | YES (`result: unknown`) | none (result carries PROJECT fields but type is generic) | REUSABLE NOW | memory-only durability |
| DataStorePort | data/port.ts | persistence contract | yes (run.result blob) | YES | none | REUSABLE NOW | PG BLOCKED |
| PgDataStore | data/postgres/pg-store.ts | PG impl of the port | no (env) | YES | none | BLOCKED (env) | needs real DB |
| Memory store | data/store.ts | memory impl of the port | yes | YES | none | REUSABLE NOW (runtime) | not durable |
| AI Gateway / provider | governor/gateway + provider | single AI frontier | optional (propose) | YES | none | REUSABLE NOW | never authority |
| operator HTTP routes | server.ts | /api/projects REST | yes | HTTP glue, PROJECT paths | routes are PROJECT-named | reuse pattern per capability | none |
| browser operator | public/*.js | read-back UI | yes | YES | none (no authority import) | REUSABLE NOW | never authority |
| test harness | tests/** | real HTTP/browser | yes | YES | none | REUSABLE NOW | none |

## §7 PROJECT Coupling Audit (§6)

- **Business coupling (§6.A):** the slice's domain vocabulary (goal, requirements, personas,
  scope, constraints, ambiguities, deliverables, acceptance criteria) belongs to the **PROJECT
  / cahier-des-charges concept**, not to CRM/ERP/e-commerce. No CRM/ERP entity is present. The
  French `Cahier des charges` markdown template + `markdownToHtml` are the PROJECT-specific
  encoder (see §17). Verdict: no foreign business coupling.
- **Technical coupling (§6.B):** one candidate — `specFingerprint` uses raw `createHash("sha256")`
  from `node:crypto` rather than the sanctioned `hashContent` (F18). It is **non-load-bearing**
  (consumed only by one determinism unit test), **deterministic** (no random/clock), and **not
  forbidden by any guard** (14af allows node:crypto; forbids fs/net/env/clock/random only). No
  direct-authority bypass, no circular dependency, HTTP/UI/LLM logic are cleanly separated from
  the pure slice. See §18/§19 for why it is intentionally left unchanged.
- **Persistence coupling (§6.C):** the slice reaches persistence ONLY via the injected
  `DataStorePort` (`deps.store`) and the generic `RunRegistry/EventStore/ApprovalStore`; the
  `ProjectRecord` is stored as a JSON `result` on the generic `RunRow` — **no PROJECT table, no
  direct MemoryStore-as-authority**. Memory is an implementation of the port, not a business
  authority. Clean.
- **LLM coupling (§6.D):** LLM = proposal only; never authority. See §8.

## §8 LLM Authority Boundary (§12)

`project-proposal.ts` is a pure deterministic module (no net/model/fs/clock). Authority fields
the model must never own are enumerated in `FORBIDDEN_FIELDS` (tenantid, projectid, status,
decision, approvalid, risklevel, artifactid, runid, traceid, actorid, permissions, role, …); any
such key rejects the whole proposal (`PROPOSAL_FORBIDDEN_FIELD`, fail-closed). The route drives
the model ONLY through `runControlledInference` (single frontier). Boundary matrix (verified):

| Data | Source | LLM may propose? | Runtime imposes? | Validation |
|---|---|---|---|---|
| tenantId | runtime | NON | OUI | deterministic (route requires it) |
| requirement | runtime | NON | OUI | verbatim (`requirement.trim()`) |
| project structure (goal/reqs/personas/scope/…) | LLM | OUI | NON | schema + bounds |
| authority fields | runtime | NON | OUI | fail-closed (FORBIDDEN_FIELDS) |
| artifact identity | runtime (F22) | NON | OUI | provenance (content hash) |
| execution proof | runtime (post-exec) | NON | OUI | derived from run+events |

No violation found; nothing corrected (model + concurrency `qwen3:1.7b`, `MAX_LOCAL_AI_CONCURRENCY=1` unchanged).

## §9 Governance Boundary

Risk classification + `requiresApproval` are declared once on the tool definition; admission is
the single runtime `ResourceGovernor`; the decision authority is the backend `ApprovalStore`.
The slice constructs no Governor/Gateway (guard 14af). PROVEN/TESTED (F41/F43/F47).

## §10 Approval Boundary

`PENDING(VALIDATION_REQUIRED) → APPROVED/DENIED` are real `ApprovalStore` transitions inside
`validateProject`; EXECUTED + proof only after a genuine APPROVE; a completed run cannot be
re-approved (`INVALID_TRANSITION`). The browser cannot fabricate the state (F44/F47 E2E-2).

## §11 Artifact Boundary (F22, §9)

Artifact is **PROJECT-independent**: `artifact.ts` imports only `intelligence/validator/context`
(never `project.ts`) and references no PROJECT symbol (R1). `ARTIFACT_SOURCE_IR_TYPES` already
lists DOCUMENT/DESIGN/GRAPH/PROJECT (R4) → the same authority serves multiple IR families.
`buildArtifact` composes `validateIr` (never a parallel validator). Q1 (Artifact independent of
PROJECT): **YES**. Materialization only after validation (approval-gated handler); reject yields
null artifact (F47 E2E-3).

## §12 Renderer Boundary (F23, §9)

Renderer is **PROJECT-independent**: `renderer.ts` imports only `artifact/intelligence/context`
(never `project.ts`) (R2). Its `targetType` reuses the generic `ARTIFACT_TYPES` format vocabulary
which contains **no PROJECT** (and no CRM/ERP) (R5) — the target discriminant is about output
FORMAT, not source capability. Q2 (Renderer independent of PROJECT): **YES**. Q3 (depends on a
PROJECT-specific format?): **NO** — it binds any validated Artifact's payload. Q4 (provenance
RenderedArtifact→Artifact→IR generic?): **YES** (F16/F18 composition, no PROJECT coupling). Q5
(can a future DOCUMENT/GRAPH use the same authorities without a second renderer?): **YES** —
those source types are already declared; a future capability reuses `renderArtifact` as-is,
materializing its own representation in its own runtime encoder. Load-bearing: `getProjectArtifact`
requires a `rendered_` identity (guard 14z single consumer).

## §13 ExecutionProof Boundary (§10)

`ExecutionProof` is derived solely from persisted run+event rows (`proofFrom`), never built in the
frontend (R6: public JS imports no `@kelyos/*`; the UI only renders a read-back `buildProofViewModel`).
Universal fields (runId/tenantId/traceId/eventSeq/status/finalized/timestamps/idempotencyKey) are
capability-agnostic. `result: unknown` is generic-by-design; for PROJECT it happens to carry
PROJECT/render fields, but the proof type does not depend on PROJECT. Reconstruction is deterministic
(F47 E2E-2) and the necessary events are persisted. Q: could it prove a future capability without
architectural change? **YES** — the shape is generic. The Proof was **not** enriched by anticipation
(§10 rule); no change. Residual limitation: reconstruction is proven on the **memory** backend only.

## §14 DataStore Boundary (§11)

`PROJECT → DataStorePort → Memory impl / PgDataStore impl`. Every PROJECT operation (runs/events/
approvals/executions/idempotency) is on the port; PROJECT data is a `RunRow.result` blob. Persistence
stays behind the port (guard 14af forbids SQL/pg in the slice). PostgreSQL is NOT resolved here.

## §15 Persistence Readiness (§11)

- Persistable PROJECT data: the `ProjectRecord` (IR, validationState, approvalId, executionRunId,
  artifact identity) via `run.result`; events; approval rows; execution rows; idempotency reservations
  — all already port-shaped.
- Already contractual: insertRun/getRun/updateRun, appendEvent/listEvents, approvals, executions,
  reserveIdempotency.
- Memory-only today: the live instances (the PG runtime proof is BLOCKED by environment, not design).
- Needs durable proof to be claimed: durable reconstruction / durable idempotency / durable tenant
  isolation (all BLOCKED pending a real DB).
- Can PostgreSQL land without changing business logic? **YES** — the slice talks only to the port.

Distinct dimensions: `POSTGRES = BLOCKED` (runtime/env) while `ARCHITECTURE(persistence) = READY`
(contract) — these must not be conflated.

## §16 Reusability Classification (§8)

**REUSABLE NOW** (no new architecture, no contract change): single IR root + validateIr;
Governor/RiskLevel/classifyRisk/approvalRequired; ApprovalStore; ToolExecutor/ToolPlaneOperator;
Artifact F22 (build/validate); Renderer F23 (render/validate RenderedArtifact); ExecutionProof +
proofFrom; DataStorePort + Memory/Pg impls; AI gateway frontier; the vertical-slice *pattern*
(approval-gated tool → artifact → renderer → serve → proof). Evidence: R1–R7 + guards 14af/14z/14ac.

**REUSABLE AFTER ADDITIVE CONTRACT EXTENSION**: to attach artifacts to a brand-new `irType` (e.g.
BUSINESS/VOICE), add that member to `ARTIFACT_SOURCE_IR_TYPES` (explicitly additive, one line) and
register a capability tool — no authority change. A durable proof requires the PG environment (BLOCKED).

**PROJECT-SPECIFIC** (keep specific; do NOT abstract): the `Cahier des charges` markdown template
(`renderSpecMarkdown`), the minimal `markdownToHtml` projection, `normalizeSpec` defaults, the
`"markdown+html"` payload encoding choice, the `/api/projects/...` route paths, and the
`PROJECT_TOOL_ID = "project.materialize"` tool definition. These are the PROJECT capability's own
surface, correctly isolated in the runtime slice.

## §17 PROJECT-Specific Classification

The PROJECT-specific items above were deliberately **not** generalized: doing so would be premature
abstraction "pour faire propre" (§8 prohibition / §14). The generic authorities already serve them;
wrapping them in a fake generic layer would add an anti-authority, not remove coupling.

## §18 Findings

1. Single-IR-root, additive PROJECT payload — **PROVEN** (guard 14af; R3).
2. F22 Artifact PROJECT-independent + multi-source — **PROVEN** (R1/R4).
3. F23 Renderer PROJECT-independent + format-based target — **PROVEN** (R2/R5).
4. ExecutionProof generic + never frontend-built + reconstructible — **PROVEN** (R6; F47 E2E-2).
5. Persistence fully behind DataStorePort, PG orthogonal/BLOCKED — **PROVEN** (guard 14af; §14/§15).
6. LLM never authority (FORBIDDEN_FIELDS + single frontier) — **PROVEN** (§8; R7).
7. Governance/Approval single — **PROVEN** (§9/§10).
8. Minor technical smell: `specFingerprint` raw sha256 — **IMPLEMENTED / non-load-bearing /
   allowed / intentionally unchanged** (see §19).
9. No circular dependency, no HTTP/UI/LLM logic leaking into authorities — **PROVEN**.
10. No CRM/ERP/e-commerce business coupling — **PROVEN** (§7.A).

## §19 Changes

**CODE_CHANGE = 0 (production).** The only candidate change (`specFingerprint` → reuse `hashContent`)
was evaluated and **deliberately not applied**, because: (a) PROBLEM severity is trivial — the helper
is used only by a determinism assertion and is not on any authority/serve/proof path; (b) it violates
no invariant (guard 14af permits node:crypto; the hash is deterministic); (c) `hashContent` canonicalizes
an object (different output contract) so switching would change the fingerprint value and semantics for
no architectural gain; (d) §14 forbids cosmetic refactor and premature abstraction; §3 prefers
CODE_CHANGE=0. Documenting the weakness precisely is more valuable than a fake-clean refactor. The only
new file is the F48 reuse/genericity test (§20).

## §20 Tests

New `tests/unit/foundation-48-reuse.test.mjs` — **7 tests** proving genericity/reuse boundaries:
R1 Artifact no-project import; R2 Renderer no-project import; R3 multi-capability IR root; R4
multi-source Artifact vocabulary; R5 format-based (non-PROJECT) renderer target; R6 frontend builds
no authority; R7 single governed AI frontier. Reused as prior evidence (not re-run individually):
F41 (slice + tool), F44/F45/F46 browser, F46 render, F47 E2E lineage. All ran green in the full suite.

## §21 Regression (F47 → F48)

| metric | F47 baseline | F48 | delta |
|---|---|---|---|
| tests | 1260 | 1267 | +7 |
| suites | 540 | 541 | +1 |
| pass | 1213 | 1220 | +7 |
| fail | 0 | 0 | 0 |
| skipped | 47 | 47 | 0 |

tsc `-b` EXIT 0; architecture guards 32/32. New tests 7; new suites 1; no existing test weakened,
removed, or converted to a skip (47 skips unchanged = the PostgreSQL/durable set).

## §22 Security / Hygiene

mock/fake/waitForTimeout/setTimeout/page.route in the F48 test: **none in code**. Secret scan:
**clean** (an initial self-referential `11434` detection literal inside the R7 regex was replaced
by a `http://localhost|127.0.0.1` hard-coded-endpoint check, so the scan has zero hits). Renderer
consumers (case-sensitive): only `project-vertical.ts` (single authority). Direct provider/AIGateway/
ollama usage in the API source outside the governed frontier: **none**. No authority duplicated
(second_authorities = 0). GIT = NOT_APPLICABLE (workspace root is not a git repository).

## §23 Final Verdict

**A — YES, REUSABLE FOUNDATION PROVEN.** The PROJECT vertical slice is demonstrably built on
generic, single, contractually clean authorities that are independent of PROJECT; the pattern
(IR root + validateIr → governance + human approval → F22 artifact → F23 renderer → DataStorePort
persistence → post-execution ExecutionProof, with LLM/UI as non-authorities) is reusable NOW without
creating any second authority. PROJECT-specific elements are correctly isolated and were NOT forcibly
abstracted. Reuse boundaries and the one minor finding are precisely documented. `POSTGRES = BLOCKED`
(runtime durability) is orthogonal and does not reduce the runtime reusability of the authorities.

This is a genuine reusable architectural pattern, not merely a working slice.

## §24 STOP

**STATUS = COMPLETE · VERDICT = A · CODE_CHANGE = 0 · STOP = TRUE · NEXT_PHASE = NOT_STARTED.**

Per §22/§24 I STOP. FOUNDATION-49 is not started and no out-of-scope capability (CRM/ERP/Voice/
Agents/Figma/React/PC-control/self-evolution/PostgreSQL/new-datastore) is proposed or initiated.

STOP = TRUE
NEXT_PHASE = NOT_STARTED
