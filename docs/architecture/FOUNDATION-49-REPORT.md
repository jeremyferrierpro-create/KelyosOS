# FOUNDATION-49 — GENERIC CAPABILITY / SECOND-SLICE READINESS

> Central question answered: **YES — SECOND-SLICE READY**. The KelyOS foundation
> can host a **second governed vertical capability, independent of PROJECT**, without
> creating a second authority, without duplicating the mechanism, and without PROJECT
> concepts leaking into the generic contracts or runtime. This is proven by **actually
> driving the shared authorities with an already-shipped non-PROJECT capability
> (DOCUMENT, F19)** and by structural scans of the generic runtime plane.
> `CODE_CHANGE = 0`. Diagnosis precision was prioritized over the verdict.

## §1 Identity

- Phase: **FOUNDATION-49** — Generic Capability / Second-Slice Readiness.
- Role: Lead Architect / Principal Engineer / Forensic Auditor.
- Mode: evidence-first, inspect-before-modify, no extrapolation, no invented state,
  no second authority, no premature abstraction, no scope creep.
- Nature: **autonomous audit + cartography + second-slice readiness proof.** No new
  capability. Preferred `CODE_CHANGE = 0`. Mandatory STOP after the verdict.
- Baseline certified: FOUNDATION-48 (`STATUS=COMPLETE / VERDICT=A / CODE_CHANGE=0`).

## §2 Central Question

*Is the KelyOS foundation genuinely generic enough to host a SECOND governed vertical
capability, independent of PROJECT, without creating a second authority, without
duplicating existing mechanisms, and without contaminating the generic contracts with
PROJECT-specific concepts?*

Answer (evidence-based, §23/§24): **YES — SECOND-SLICE READY**, with one non-blocking
reuse observation documented in §18/§19.

## §3 Scope

Independent re-inspection of the repository (contracts, generic runtime packages, guards,
tests F40–F48, HTTP/UI surface). A dependency cartography, a five-axis leakage audit, a
second-capability candidate + paper slice, a reusability classification, and one F49 test
that exercises the generic authorities with a real non-PROJECT capability. NO production
behavior change; PostgreSQL untouched.

Explicitly OUT of scope (§3 of the spec): PostgreSQL resolution; CRM/ERP/Voice/Agents/
Figma/PC-control; React/Vite; any new server/Governor/ApprovalStore/ExecutionProof/Artifact/
Renderer/AI-frontier/IR-root; a fake second capability built only to earn an A.

## §4 Previous Certified State (F40 → F48)

F48 certified: single IR root (9 `irType`s, PROJECT additive, validated *through* `validateIr`);
F22 Artifact and F23 Renderer PROJECT-independent (import only intelligence/validator/context
+ artifact/intelligence/context); `ARTIFACT_SOURCE_IR_TYPES = [DOCUMENT, DESIGN, GRAPH, PROJECT]`;
persistence behind `DataStorePort`; LLM never an authority (`FORBIDDEN_FIELDS`, single frontier
`runControlledInference`); frontend builds no authority. One minor technical coupling recorded:
`specFingerprint` raw `sha256` (non-load-bearing). Suite at F48: **1267 / 541 / 1220 / 0 / 47**,
tsc EXIT 0, guards 32/32, POSTGRES BLOCKED. Critical claims were re-verified against source here,
not inherited.

## §5 Audit Method

1. Independently re-read the generic authorities from source (`intelligence.ts`,
   `validator.ts`, `artifact.ts`, `renderer.ts`, `project.ts`, `document.ts`, the
   contracts barrel `ExecutionProof`, `data/port.ts`, `tools/registry.ts`,
   `tools/executor.ts`, `tools/types.ts`, `project-vertical.ts::proofFrom`).
2. Ran a word-boundary PROJECT-symbol scan across every generic package.
3. Exercised the shared authorities with a real second capability (DOCUMENT) end-to-end
   at the contract plane (validateIr → validateDocumentIr → buildArtifact → renderArtifact
   → validateRenderedArtifact) and asserted `sourceIrType` conserves through them.
4. Classified each transition and each finding (§9 taxonomy). No prior verdict taken on trust.

## §6 Architecture Inventory

`packages/contracts/src` is a **multi-capability IR plane**, not a PROJECT plane: 14 modules
— `intelligence`, `validator`, `context`, `artifact`, `renderer`, `loop`, and concrete payloads
`document`, `design`, `graph`, `project`, `business`, `knowledge`, `voice`, plus the `index`
barrel. The IR root already carries **four** concrete additive payloads (DOCUMENT F19, DESIGN
F20, GRAPH F21, PROJECT F41) that all validate *through* the single `validateIr`. The generic
runtime lives in `packages/{core,governor,runtime,data,tools,security,routing}` and the HTTP/UI
glue in `services/api`.

## §7 Generic Authority Map

| Authority | Module | Generic? | Evidence | Second-slice use |
|---|---|---|---|---|
| KelyosIr root | contracts/intelligence.ts | YES (9 irTypes, payload unknown) | S1/S2; §6 | reused as-is |
| validateIr | contracts/validator.ts | YES (no PROJECT symbol) | S1/S2; scan §8 | reused as-is |
| Capability payload validator | document/design/graph.ts | YES (Omit-root + composes validateIr) | S2 | pattern per capability |
| RiskLevel / classifyRisk | tools/types.ts | YES (generic over ToolDefinition) | S6 | reused |
| Governor / admission | runtime/governor | YES (PROJECT-free) | scan §8 | reused |
| ApprovalStore | data/approvals.ts | YES (PROJECT-free) | scan §8 | reused |
| ToolRegistry / ToolExecutor / Operator | tools | YES (register/resolve by id) | S6 | reused (add a register()) |
| Artifact F22 | contracts/artifact.ts | YES (4 source types, reads ir.irType) | S3/S4 | reused |
| Renderer F23 | contracts/renderer.ts | YES (format target, conserves sourceIrType) | S3/S4 | reused |
| ExecutionProof + proofFrom | contracts index + slice glue | YES (`result?: unknown`) | S7 | reused |
| DataStorePort + Memory/Pg | data/port.ts, store.ts, postgres | YES (PROJECT-free) | scan §8; F48 | reused |
| AI frontier | runControlledInference | YES (single) | F48 R7 | reused |
| HTTP routes / browser operator | server.ts, public/*.js | capability-named glue; not an authority | F48 R6 | per-capability surface |

## §8 PROJECT Boundary Map (five-axis leakage audit — spec §8)

- **A — PROJECT leakage into generic:** **NONE.** A word-boundary symbol scan
  (`\bPROJECT\b`, `ProjectIr`, `ProjectPayload`, `PROJECT_TOOL_ID`, `project-vertical`,
  `PROJECT_STATUSES`, `normalizeSpec`, `renderSpecMarkdown`) over `packages/{core,data,
  governor,routing,runtime,security,tools}/src/*.ts` returned **zero** hits. The only
  textual "project" in `tools` is the word "pro**ject**ion" in a doc comment (stripped).
  PROJECT references exist ONLY in `packages/contracts`: the `project.ts` payload itself and
  additive enumerations (`IR_TYPES`, `ARTIFACT_SOURCE_IR_TYPES`, the barrel export). Classified
  **PROVEN**.
- **B — False genericity:** **NONE.** The "generic" authorities are generic by *type*, not just
  by name: `KelyosIr.payload: unknown`, `validateIr` has no PROJECT branch, `buildArtifact` reads
  `sourceIrType` straight from the validated IR (`ir.irType`), the renderer's `targetType` reuses
  the format vocabulary `ARTIFACT_TYPES` (no PROJECT/CRM/ERP target), `ExecutionProof.result?:
  unknown`. Proven by exercising them with DOCUMENT (S3). **PROVEN**.
- **C — Hidden authority:** **NONE.** No parallel validator, governor, approval, proof, artifact,
  renderer or datastore authority was found; capability payloads COMPOSE `validateIr` (S2). The
  `proofFrom` mapping is a deterministic read of the generic port, not a decision authority (§18).
  **PROVEN / CONTRACT-PROVEN**.
- **D — LLM leakage:** **NONE.** LLM stays PROPOSER only; `FORBIDDEN_FIELDS` fail-closed; AI
  reaches the model solely via `runControlledInference`. Unchanged since F45/F48. **PROVEN**.
- **E — Frontend authority:** **NONE.** `services/api/public/*.js` import no `@kelyos/*`; the
  proof reaches the UI only as a read-back `buildProofViewModel`. **PROVEN** (F48 R6).

## §9 Dependency Graph (spec §5 chain)

```
Requirement/Input -> [generic IR root] -> [generic validateIr]
   -> [generic Governor/Risk/Approval] -> [generic ToolExecutor]
   -> [generic Artifact F22] -> [generic Renderer F23]
   -> [capability serving glue] -> [generic ExecutionProof] -> [generic DataStorePort]
```

Every node is classified **GENERIC**. The only **PROJECT-SPECIFIC** nodes are the PROJECT
payload (`project.ts`), the PROJECT encoder/serving glue (`project-vertical.ts`, `/api/projects`
routes, `PROJECT_TOOL_ID`) and the `renderSpecMarkdown`/`markdownToHtml` template. **No node is
ACCIDENTALLY-PROJECT-COUPLED.** **No required node is UNPROVEN for a second capability** — the
DOCUMENT path proves IR→validate→artifact→render→proof-shape→(port) with a non-PROJECT type.

Classification per transition (INPUT→…→PERSISTENCE):
1. usable by another capability? **YES (proven with DOCUMENT).**
2. any PROJECT-specific import/type in the generic plane? **NO.**
3. implicit assumption on `PROJECT`? **NO** (payload is `unknown`; source type is read from the IR).
4. assumption on markdown/html? **NO** at the contract plane (that choice is PROJECT glue only).
5. assumption on `/api/projects`? **NO** (routes are capability glue, not authority).
6. assumption on `PROJECT_TOOL_ID`? **NO** (registry resolves by id).
7. assumption on `run.result` structure? **NO** (`ExecutionProof.result?: unknown`; PROJECT stores a blob).
8. assumption on LLM/model? **NO** (model never authority; frontier generic).
9. assumption on `/operator` frontend? **NO** (UI builds no authority).

## §10 PROJECT Leakage Audit

See §8.A. **PROVEN — zero leakage.** Word-boundary scan across the seven generic packages = 0.
The reverse direction is also correct: PROJECT depends on the generic plane (imports
intelligence/validator/context) and is depended-upon by nothing generic.

## §11 False Genericity Audit

See §8.B. **PROVEN.** The test does not merely assert "no project import"; it *exercises* the
generic authorities with a real second capability and observes `sourceIrType = "DOCUMENT"` flow
through `buildArtifact` and `renderArtifact` (S3). This is functional genericity, not nominal.

## §12 Hidden Authority Audit

See §8.C. **PROVEN / CONTRACT-PROVEN.** No second authority discovered. Capability payloads
compose `validateIr`; risk/admission/approval/execution/persistence/proof each have exactly one
owner, none of which is PROJECT. The `proofFrom` helper is deterministic glue (reads run+events),
not a policy authority — but it is currently **module-private** in the PROJECT slice (see §18).

## §13 LLM Authority Audit

**PROVEN (F45/F48, re-verified here).** `runControlledInference` is the single frontier; no
provider/second gateway/hard-coded model endpoint in `server.ts`; authority fields are
`FORBIDDEN_FIELDS` fail-closed. A second capability reuses the same frontier unchanged.

## §14 Frontend Authority Audit

**PROVEN (F48 R6).** The browser imports no `@kelyos/*`, never constructs an Artifact/Rendered/
Proof/IR authority, and renders the proof only as a read-back view-model. A second capability
adds its own read-only surface without touching any authority.

## §15 Second Capability Candidate

Candidate: **DOCUMENT** (F19). Justification — it minimizes every cost axis the spec §6 requires:
- **new domain business:** none (no CRM/ERP concept); DOCUMENT is a generic text-extraction IR.
- **new authorities:** none required — every plane already has a generic owner.
- **new contracts:** none required — `DOCUMENT` is already in `IR_TYPES` **and** in
  `ARTIFACT_SOURCE_IR_TYPES`; its concrete payload (`DocumentIr`, `validateDocumentIr`) already
  ships and composes `validateIr`.
- **new dependencies:** none — the F49 walkthrough uses only the existing contract barrel.
- **new routes:** a capability route is glue, not an authority (a document route would mirror the
  PROJECT route; nothing generic changes).
- **new abstractions:** none — and crucially, reaching this conclusion required **no** new
  abstraction (R14). DOCUMENT is chosen precisely because it is a *real* shipped capability, so the
  readiness proof is not a fabricated slice (§3 prohibition).

DESIGN (F20) and GRAPH (F21) are equally valid alternates already declared as artifact sources.

## §16 Paper Second Slice

```
DocumentInput (requirement/source bytes)
   ↓  normalize (capability glue)                       -> NEW GLUE (not authority)
DocumentIr  (irType DOCUMENT, concrete payload)         -> EXISTING AUTHORITY (root, F19 payload)
   ↓  validateDocumentIr → composes validateIr           -> EXISTING AUTHORITY
   ↓  governed draft run (RunRegistry)                  -> EXISTING AUTHORITY
   ↓  ApprovalStore PENDING → APPROVE/DENY              -> EXISTING AUTHORITY
   ↓  ToolPlaneOperator.execute("<cap>.tool")           -> EXISTING (register() adds the tool)
   ↓  buildArtifact (sourceIrType DOCUMENT)             -> EXISTING AUTHORITY (F22)
   ↓  renderArtifact + validateRenderedArtifact         -> EXISTING AUTHORITY (F23)
   ↓  serving glue (capability route/encoder)           -> NEW GLUE (not authority)
   ↓  proofFrom(store, ctx, runId, executionId)         -> EXISTING (generic ExecutionProof + port)
   ↓  DataStorePort persistence                         -> EXISTING AUTHORITY
```

**NEW AUTHORITY REQUIRED: ZERO.** Only two kinds of *new code* appear, and neither is an authority:
(i) a capability payload/normalizer (exactly as `project.ts`+`normalizeSpec` are for PROJECT) and
(ii) capability serving glue (a route + its own encoder, mirroring `renderSpecMarkdown`). This
matches the pattern already realized by F19/F20/F21. R13 satisfied **without structural duplication**.

## §17 Reuse Classification

- **REUSABLE NOW (no extension, no new authority):** IR root + `validateIr`; capability-payload
  validator pattern; Governor/RiskLevel/classifyRisk/approvalRequired; ApprovalStore;
  ToolRegistry/ToolExecutor/ToolPlaneOperator; Artifact F22; Renderer F23; ExecutionProof +
  DataStorePort + Memory/Pg; AI frontier; the governed vertical-slice pattern. Evidence: S1–S8 +
  guards 14af/14z + F48 R1–R7.
- **REUSABLE AFTER ADDITIVE EXTENSION:** a brand-new `irType` not yet in `ARTIFACT_SOURCE_IR_TYPES`
  (e.g. a fifth family) — one additive member + a capability tool + register(). A **durable** proof
  requires a real PostgreSQL environment (**BLOCKED**).
- **CAPABILITY-SPECIFIC (stays specific, not abstracted):** each capability's own payload/
  normalizer/encoder/route/tool-id. For PROJECT: `renderSpecMarkdown`, `markdownToHtml`,
  `normalizeSpec`, `"markdown+html"`, `/api/projects`, `PROJECT_TOOL_ID`.

## §18 Weaknesses

- **W1 (non-blocking, documented, NOT corrected):** the generic proof-derivation helper `proofFrom`
  (project-vertical.ts:363) is **module-private** and lives physically inside the PROJECT slice, even
  though its body is fully capability-agnostic (reads `store.getRun`/`store.listEvents` → generic
  `ExecutionProof`, `result: run.result ?? null`; S7). A second capability can already reuse the
  **authorities** (the `ExecutionProof` type + `DataStorePort`) and re-derive the same 15-line
  mapping. Promoting `proofFrom` to a shared module now would abstract for a **hypothetical** second
  consumer that does not yet exist — which §3/§14 and criterion **R14 explicitly forbid**. Therefore
  the disciplined outcome is to document it as a known reuse opportunity to be taken **when a real
  second slice lands**, with `CODE_CHANGE = 0` today. Classified **IMPLEMENTED / non-load-bearing**.
- **W2 (carried from F48, unchanged):** `specFingerprint` uses raw `createHash('sha256')`
  (node:crypto). PROJECT-glue only; non-load-bearing; guard-permitted; irrelevant to second-slice
  readiness (it is not on any generic path). No change.
- **No** invariant-violating weakness, hidden authority, or genericity gap was found.

## §19 Hardening

`CODE_CHANGE = 0` (production). W1 and W2 were evaluated and deliberately NOT modified: neither
violates an invariant, and correcting either would be premature abstraction / cosmetic refactor for a
capability that has no real second consumer yet (§3/§11/§14). The only new artifact is the F49
readiness **test**. Each candidate fix was framed as PROBLEM / ROOT CAUSE / MINIMAL FIX / TEST /
REGRESSION and rejected on the "no real consumer / no invariant violated" ground.

## §20 Tests

- `tests/unit/foundation-49-second-slice.test.mjs` — **8/8 green** (S1–S8): S1 validateIr accepts the
  non-PROJECT DOCUMENT root; S2 `validateDocumentIr` composes `validateIr` (no parallel root validator,
  imports no project); S3 `buildArtifact`→`renderArtifact`→`validateRenderedArtifact` serve DOCUMENT,
  conserve `sourceIrType="DOCUMENT"`, derive `artifact_`/`rendered_` ids deterministically; S4 the
  artifact authority already declares 3 non-PROJECT sources and the renderer target has no PROJECT/CRM/
  ERP; S5 the generic runtime packages carry zero PROJECT symbol; S6 tool execution is registration-
  based and the executor is capability-agnostic; S7 `ExecutionProof` is capability-agnostic and the
  `proofFrom` mapping is generic glue over the port; S8 the generic contracts import no project while
  the PROJECT-specific surface stays in identifiable files.
- Reused as prior evidence: F41–F48 suites. No browser test added (none needed; browser+renderer
  already runtime-proven in F44/F46 and ran green in the full suite).

## §21 Regression

| Metric | F48 baseline | F49 current | delta |
|---|---|---|---|
| tsc | EXIT 0 | EXIT 0 | 0 |
| architecture guards | 32/32 | 32/32 | 0 |
| tests | 1267 | **1275** | **+8** |
| suites | 541 | **542** | **+1** |
| pass | 1220 | **1228** | **+8** |
| fail | 0 | **0** | 0 |
| cancelled | 0 | 0 | 0 |
| skipped | 47 | 47 | 0 |
| todo | 0 | 0 | 0 |

No existing test was removed, weakened, or converted to a skip. The 47 skips are the pre-existing
PostgreSQL/durable set. Git status: **NOT_APPLICABLE** (workspace root is not a git repository).

## §22 Security / Hygiene

- **Secret scan (new file):** clean (0 hits — no key/token/Bearer/endpoint literals).
- **Mock/fake/waitForTimeout/page.route:** none in code (the only textual "fake" is a comment stating
  the test does NOT build a fake slice).
- **Renderer consumers (case-sensitive):** only `project-vertical.ts` (guard 14z singularity intact).
- **Provider outside the governed frontier:** none.
- **Second authority:** zero introduced. **Circular dependency in the generic plane:** none found.

## §23 Final Evidence Matrix

| Criterion | Status | Evidence |
|---|---|---|
| R1 single IR root | PROVEN | §6/S1; guard 14af |
| R2 validation stays generic | PROVEN | validateIr PROJECT-free; S1/S2 |
| R3 Governor/Risk/Approval generic | PROVEN | §8 scan; S6; F48 |
| R4 tool execution generic | PROVEN | register/resolve by id; S6 |
| R5 Artifact generic | PROVEN | S3/S4 (sourceIrType from IR) |
| R6 Renderer generic | PROVEN | S3/S4 (format target) |
| R7 ExecutionProof generic | PROVEN | S7 (`result?: unknown`) |
| R8 persistence behind port | PROVEN | §8 scan; F48; S7 |
| R9 single AI frontier | PROVEN | §13; F48 R7 |
| R10 frontend not an authority | PROVEN | §14; F48 R6 |
| R11 PROJECT-specific in a boundary | PROVEN | §8.A; S8 |
| R12 no second authority path | PROVEN | §12 |
| R13 2nd slice without structural duplication | PROVEN | §16 paper slice (DOCUMENT = real shipped) |
| R14 no premature abstraction needed | PROVEN | §19 (CODE_CHANGE=0; W1 left deliberately) |

## §24 Final Verdict

```
STATUS              = COMPLETE
VERDICT             = A  (YES — SECOND-SLICE READY)
CENTRAL_ANSWER      = YES — the foundation can host a second governed vertical capability
                      independent of PROJECT with ZERO new authority, ZERO structural
                      duplication, and ZERO PROJECT leakage into the generic contracts/runtime.
CODE_CHANGE         = 0
SECOND_SLICE_READY  = YES — PROVEN by exercising the shared authorities with a real non-PROJECT
                      capability (DOCUMENT/F19) end-to-end at the contract plane (S1–S8), not by
                      assertion alone.
POSTGRES            = BLOCKED  (runtime/env; orthogonal to genericity. persistence ARCHITECTURE = READY)
TSC                 = PASS (EXIT 0)
GUARDS              = 32/32
FULL_SUITE          = 1275 tests / 542 suites / 1228 pass / 0 fail / 47 skip / 0 todo
NEW_TESTS           = +8 (foundation-49-second-slice.test.mjs), +1 suite
FAILURES            = 0
SKIPS               = 47 (unchanged; PostgreSQL/durable set)
STOP                = TRUE
NEXT_PHASE          = NOT_STARTED
```

The verdict rests on the strongest available evidence class: a **real, already-shipped** second
capability (DOCUMENT) driven through the shared authorities, plus a zero-hit PROJECT-symbol scan of
the generic runtime. The one honest caveat (W1: `proofFrom` is a generic helper still living privately
in the PROJECT slice) does not create an authority, does not block a second slice (the `ExecutionProof`
type and `DataStorePort` — the actual authorities — are generic and reusable), and was deliberately
left un-"fixed" because promoting it now would be the premature abstraction R14 forbids.

## §25 STOP

FOUNDATION-49 is a self-contained phase. **STOP = TRUE. NEXT_PHASE = NOT_STARTED.** No FOUNDATION-50
is begun. Nothing here initiates CRM, ERP, Agents, Voice, Figma, React, or a PostgreSQL resolution.

**STOP.**
