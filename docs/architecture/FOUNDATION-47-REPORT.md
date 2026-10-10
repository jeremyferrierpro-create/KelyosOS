# FOUNDATION-47 — End-to-End PROJECT Vertical Slice Reconciliation & Proof Closure

## 1. Executive Summary

FOUNDATION-47 adds **no new capability**. It is an independent audit + reconciliation
+ end-to-end proof whose only job is to answer, from real executed evidence (not from
prior verdicts), whether KelyOS now holds one coherent, continuous, traceable,
reproducible governed PROJECT vertical slice — Requirement → PROJECT IR → human
validation → Artifact F22 → Renderer F23 → served rendered output → ExecutionProof.

The audit reconstructs the actual runtime path from source, verifies the unique
authorities, and runs a dedicated end-to-end lineage-reconciliation test
(`tests/integration/foundation-47-e2e.test.mjs`, 4 scenarios) over the real HTTP backend
on the memory store, with no mock of any tested link.

**Result: the chain is complete and every critical transition is attributable to the
same execution lineage. `CODE_CHANGE = 0` for production code; the only new artifact is a
test.** Verdict **A — END-TO-END PROVEN**. PostgreSQL durable proof remains **BLOCKED**
(runtime proof ≠ durable proof).

Central answer: **YES — END-TO-END PROVEN.**

## 2. Central Question

*Can KelyOS now prove one complete governed PROJECT execution from a real Requirement to
a validated PROJECT IR, human approval, Artifact F22, Renderer F23, served rendered
output and ExecutionProof, with every transition attributable to the same execution
lineage, without introducing a second authority or relying on fabricated state?*

Answer: **YES — END-TO-END PROVEN** (within the memory-backend runtime scope; see §20).

## 3. Scope

Audit / cartography / lineage reconciliation / end-to-end test / regression / report.
Runtime proof of the existing slice, verified independently of F40–F46 verdicts.

## 4. Out of Scope

New business features; CRM/ERP/Voice/STT/TTS/Agents/Figma/PC-control/self-evolution;
React/Vite migration; PostgreSQL resolution; aesthetic changes; code generation for new
capability; re-running the full F44/F45 campaigns (reused as prior evidence, re-verified
green).

## 5. Audit Method (§3 INSPECT BEFORE MODIFY)

Read F40–F46 reports + JSONs; inspected real source: `services/api/src/project-vertical.ts`
(596 lines), `services/api/src/server.ts` (routes 881–1048), `packages/tools/src/executor.ts`,
`packages/contracts/src/{renderer.ts,artifact.ts,index.ts}`, `packages/security/src/index.ts`
(`sanitizeForLog`), the F41/F46 integration + F44/F45/F46 browser tests and the
`architecture.test.mjs` guards. Reconstructed the actual execution path, identified unique
authorities, and confirmed no parallel authority was introduced. No production correction
was required → `CODE_CHANGE = 0` (the preferred outcome).

## 6. F40–F46 Reconciliation

| phase | delivered | status feeding F47 |
|---|---|---|
| F40 | target architecture / vertical-slice Option C | plan |
| F41 | first PROJECT vertical slice over HTTP | RUNTIME-PROVEN |
| F42 | PostgreSQL | BLOCKED |
| F43 | operator / tool plane | RUNTIME-PROVEN |
| F44 | browser runtime proof | BROWSER-RUNTIME-PROVEN |
| F45 | governed local LLM proposal | RUNTIME-PROVEN (deterministic slice does not require it) |
| F46 | renderer F23 runtime wiring | RENDERER RUNTIME-PROVEN |

F47 independently re-verifies — not by inheritance — that the composition of these phases
forms one unbroken lineage. It found no broken arrow and no authority drift.

## 7. Actual Architecture (verified)

Single authorities, all reused: `buildProjectIr`/`validateProjectIr`/`validateIr` (IR),
`RiskLevel`/classifyRisk + `Governor` admission (governance), `ApprovalStore` (human
decision), `ToolPlaneOperator`→`ToolExecutor` (the only execution path), `buildArtifact`
/`validateArtifact` (F22), `renderArtifact`/`validateRenderedArtifact` (F23), `RunRegistry`
+ `EventStore` + `DataStorePort` (persistence), `ExecutionProof` via `proofFrom` (proof),
the existing HTTP server + routes, the existing AI gateway/provider. No second instance of
any of these exists.

## 8. Vertical Slice Map (§5 — INPUT/PROCESS/OUTPUT/AUTHORITY/VALIDATION/PERSISTENCE/PROOF/TEST)

- **A Requirement** — IN: verbatim `requirement` string (+tenant, trace, actor).
  PROCESS: `normalizeSpec` (trim; echoes requirement as goal). OUT: spec + `projectId =
  run_<hash(tenant,trace,requirement)[0..24]>`. AUTH: runtime. VALIDATION: non-empty
  enforced downstream. PERSISTENCE: on the draft run. TEST: F47 E2E-1 (verbatim conserved).
- **B PROJECT IR** — `buildProjectIr` (status PROPOSED) → `validateIr`/`validateProjectIr`;
  `irType=PROJECT`, `irId=project_<hash>`, payload.requirement = verbatim, provenance from
  IR; fail-closed on invalid (empty requirement → `PROJECT_IR_INVALID`). TEST: F47 E2E-1.
- **C Governed AI** — the deterministic slice path does not require the LLM. When the
  `/api/projects/propose` path is used (F45), the model is NEVER an authority: only proposal
  CONTENT, tenant/requirement/identity are runtime-supplied, invalid/unavailable → fail-closed
  503/502, never fabricated. Proven in F45; not re-run here (§13 don't redo unnecessarily).
- **D Governance** — tool `project.materialize` `riskLevel=SENSITIVE` (→L3),
  `requiresApproval=true`; approval bound to `runId=projectId` via `ApprovalStore.request`.
  Decision authority = backend `ApprovalStore` (never frontend). TEST: F47 E2E-1/E2E-2.
- **E Human Validation** — `validateProject` resolves APPROVED/DENIED on the ApprovalStore;
  EXECUTED + proof only after a real APPROVE. Browser/UI cannot fabricate the state.
  TEST: F47 E2E-1 (approve), E2E-3 (reject), E2E-2 (reload + re-validate refused).
- **F Artifact F22** — `buildArtifact({ir, artifactType DOCUMENT})` inside `buildSpecArtifact`
  (called only from the approval-gated tool handler → materializes only after validation;
  reject materializes nothing). `artifactId=artifact_<hash>`, `sourceIrId=ir.irId`.
  TEST: F47 E2E-1 (id shape + lineage), E2E-3 (null on reject).
- **G Renderer F23** — `renderArtifact(build.artifact,{targetType DOCUMENT,
  rendererId/version=kelyos-contract-renderer/f23.1, payload{markdown,html}})` then
  `validateRenderedArtifact` (both fail-closed). `renderedArtifactId=rendered_<hash>`,
  `sourceIrId` inherited from the artifact. No parallel renderer (guard 14z single consumer).
  TEST: F47 E2E-1.
- **H Serving** — `GET /api/projects/:id/artifact?tenantId&format`; requires a
  `rendered_`-prefixed identity else `409 ARTIFACT_NOT_READY`; serves the F23-bound
  markdown/html with `text/markdown`/`text/html` + `nosniff` + `no-store`; tenant-gated.
  TEST: F47 E2E-1 (byte-exact == `renderSpecMarkdown`), E2E-3 (reject → 409), E2E-4 (tenant).
- **I ExecutionProof** — see §16.

## 9. Requirement Provenance

The verbatim requirement is trimmed but otherwise unchanged; it is carried in
`projectIr.payload.requirement`, echoed into the rendered markdown (`## Besoin original`),
and appears in the served bytes. F47 E2E-1 asserts the served markdown contains the exact
requirement string. `projectId` is a deterministic hash of `{tenantId, traceId, requirement}`.

## 10. PROJECT IR Provenance

`buildProjectIr` composes the single IR authority; `irId` is content-bound. The artifact's
`sourceIrId` equals `ir.irId`, and the proof result's `sourceIrId` equals the same
`ir.irId` — asserted live in F47 E2E-1 (`r.sourceIrId === view.projectIr.irId`).

## 11. Governance Provenance

Risk classification (SENSITIVE→L3) and `requiresApproval` are declared once on the tool
definition; the Governor/admission and `ApprovalStore` are the reused authorities. The
decision (`APPROVED`) is recorded server-side against the `approvalId` bound to `runId`.

## 12. Human Validation Provenance

`PENDING (VALIDATION_REQUIRED) → APPROVED` and `→ DENIED` are real `ApprovalStore`
transitions inside `validateProject`. F47 E2E-2 proves a completed run cannot be
re-approved (`INVALID_TRANSITION`) and that reload reflects backend state, so the browser
cannot fabricate APPROVED. F44 already proved the UI only sends the decision to the backend.

## 13. Artifact Provenance

Single `buildArtifact`; the artifact is derived from the validated IR only within the
approval-gated tool handler, so materialization implies prior human APPROVE. Reject yields
`artifact = null` (F47 E2E-3). Lineage `artifactId → sourceIrId → ir.irId` asserted.

## 14. Renderer Provenance

F46 wired the single F23 `renderArtifact` as load-bearing. F47 independently verifies it:
E2E-1 asserts the proof result carries a real `rendered_<hex16>` id with `rendererId ===
RENDERER_ENGINE_ID` bound to the same `artifactId`; E2E-3 confirms the fail-closed serve
gate (no rendered identity → 409). Load-bearing demonstration (§14): `getProjectArtifact`
refuses any run result lacking a `rendered_` identity — the only producer of that identity
is `renderArtifact` — so "renderArtifact absent → serving impossible" holds structurally
(runtime guard) and behaviorally (E2E-1 serve requires it; E2E-3/S1 refuse without it).
The F23 contract was not modified and no second serializer is presented as a renderer.

## 15. Serving Provenance

Endpoint `GET /api/projects/:id/artifact`; tenant isolation (E2E-4: foreign tenant 404/409);
artifact identity + rendered identity required; refusal when not ready; body served byte-exact
== `renderSpecMarkdown(ir)`; HTML is the escaped boundary. Verified in E2E-1/E2E-3/E2E-4.

## 16. ExecutionProof Provenance (the F47 critical point)

- **Where created**: `proofFrom(store, ctx, runId, executionId)` in `project-vertical.ts`,
  called by `validateProject` after a successful APPROVE+materialize, and by `getProject` on
  read-back.
- **Which run**: `runId = outcome.runId` (the tool-execution run created by `ToolExecutor`
  under the deterministic idempotency key `${projectId}:materialize:v1`).
- **proof.runId === executionRunId**: **structurally guaranteed** — `validateProject` sets
  `record.executionRunId = outcome.runId` and derives the proof from the *same*
  `outcome.runId`; `proofFrom` reads that run row and echoes `run.runId`. Asserted in E2E-1
  and re-asserted on reload in E2E-2.
- **How it links Requirement/Project/Artifact/Rendered**: the proof's `result` IS the persisted
  tool output — `{ projectId, sourceIrId (= ir.irId), sourceIrType, artifactId, renderedArtifactId,
  renderedContentHash, rendererId, rendererVersion, markdown, html }`. So one proof record ties
  the project run, the IR, the F22 artifact and the F23 render together (§12 of F46: the render
  is in the proof because it is the executed run's real output, not a cosmetic field).
- **project.materialize ↔ correct execution**: the output is stored on exactly the exec run
  `runs.complete(ctx, run.runId, {toolId}, output)` writes, and the proof reads that run.
- **Reconstructible**: E2E-2 shows a fresh `GET /api/projects/:id` rebuilds an equal proof
  (`runId === executionRunId`, identical `result.renderedArtifactId`) purely from persisted
  run + events.
- **Created after the operations it proves**: yes — the proof is derived after `runs.complete`,
  from the finalized run and its append-only events.
- **Partial/ambiguous risk**: none found for the memory runtime path. Residual (durable): the
  run/result live only in the memory store (§20).

## 17. End-to-End Lineage Matrix (§6)

| transition | classification | evidence |
|---|---|---|
| Requirement → projectId (hash) | PROVEN | E2E-1 `projectId` shape; deterministic |
| projectId → PROJECT IR (`irId`) | PROVEN | E2E-1 `sourceIrId === ir.irId`; `irType=PROJECT`; verbatim requirement |
| IR → Approval (runId bound) | PROVEN | E2E-1 `approvalId`; E2E-2 re-validate refused |
| Approval → execution run | PROVEN | E2E-1 `proof.runId === executionRunId` |
| execution → Artifact (`artifactId`) | PROVEN | E2E-1 `result.artifactId === artifact.artifactId` |
| Artifact → RenderedArtifact (`rendered_`) | PROVEN | E2E-1 `renderedArtifactId` regex + `rendererId` |
| Rendered → served bytes | PROVEN | E2E-1 served markdown == `renderSpecMarkdown`, contains requirement |
| served → ExecutionProof (result) | PROVEN | E2E-1 result carries full lineage; E2E-2 reconstructible |
| reject → no artifact/render/serve/proof | PROVEN | E2E-3 |
| cross-tenant → refused | PROVEN | E2E-4 |
| durable (PostgreSQL) reconstruction | BLOCKED | §18/§20; 47 skips unchanged |

No arrow is classified PROVEN on field-similarity alone; each is backed by an executed
relation asserted in F47 E2E or by the guard-enforced single-authority structure.

## 18. Browser Evidence (§13)

F44 established `BROWSER_RUNTIME_PROVEN = YES`. F47 verifies F45/F46 did not invalidate it:
the full suite (which includes F44, F45-browser and F46-browser) finished with **0 failures**.
The F46 browser scenarios (BR-R1 wire==DOM, BR-R2 hostile escaped/inert) still pass, and they
observe the exact artifact → render → serve path F47 reconciles. No browser campaign was
rebuilt (§13: only a minimal smoke if necessary — the existing green browser tests suffice).

## 19. Security Evidence (§12)

Tenant isolation (E2E-4; S6 prior); unauthorized validation (no actor → 403, F41 SEC2);
fail-closed IR (empty requirement → 400 PROJECT_IR_INVALID); forbidden LLM fields (§11: model
is never authority; tenant/requirement/decision are runtime/backend); XSS render boundary
(F46 S5/BR-R2 escaped HTML + inert DOM); artifact & rendered-access control (409 before ready);
traversal-safe (ids are opaque hashes, endpoints decode a single path segment, tenant-gated);
no secrets in proofs (`sanitizeForLog` redacts hash/token-shaped values; content hashes redacted
on the wire — confirmed and reflected in the F47 test's presence-only hash assertions); no secret
persistence. Classification: PROVEN / TESTED / INHERITED / NOT-IN-SCOPE as marked above.

## 20. Runtime vs Durable Matrix (§15)

| Capability | Status |
|---|---|
| PROJECT IR | RUNTIME-PROVEN |
| Governed LLM | RUNTIME-PROVEN (F45; slice path does not require it) |
| Human Approval | RUNTIME-PROVEN |
| Artifact | RUNTIME-PROVEN |
| Renderer | RUNTIME-PROVEN |
| Browser | BROWSER-RUNTIME-PROVEN |
| Served Artifact | RUNTIME-PROVEN |
| ExecutionProof | RUNTIME-PROVEN (memory) |
| PostgreSQL durability | BLOCKED |
| Durable tenant isolation | BLOCKED |
| Durable idempotency | BLOCKED |
| Durable ExecutionProof reconstruction | BLOCKED |

End-to-end **RUNTIME** proven ≠ **DURABLE** proven. The memory-store proof is presented
as such and must not be read as durable.

## 21. Test / Regression Evidence (§17)

| metric | baseline (F46) | current (F47) | delta |
|---|---|---|---|
| tests | 1256 | 1260 | +4 |
| suites | 539 | 540 | +1 |
| pass | 1209 | 1213 | +4 |
| fail | 0 | 0 | 0 |
| skipped | 47 | 47 | 0 |

tsc `-b` EXIT 0; architecture guards 32/32. New F47 E2E: 4/4. No existing test weakened;
**no failure converted to a skip** (47 skips unchanged = the PostgreSQL/durable set).
Mock/fake/waitForTimeout/setTimeout scan: F47 test has none in code (only the prohibition
header comment and the word "fake" inside an assertion message). Secret scan clean.
Duplicate-authority scan (case-sensitive): `renderArtifact`/`validateRenderedArtifact` runtime
consumer is only `project-vertical.ts`. `git rev-parse` → not a repository (GIT_STATUS = NOT_APPLICABLE).

## 22. Gaps / Risks / Unknowns

- **Durability (only real gap)**: the whole chain, including the ExecutionProof, is proven on
  the **memory** backend. Durable reconstruction/idempotency/tenant-isolation over PostgreSQL
  remains BLOCKED (F42). No fabrication attempted.
- **Renderer scope honesty**: F23 is descriptor-only by contract; the runtime encoder produces
  the representation and F23 binds/validates/serves/proofs it. External-target adapter
  (Figma/upload) stays contract-only — not in scope.
- **Governed LLM in this run**: exercised via F45 evidence, not re-driven here; the deterministic
  slice path proves the chain without depending on a live model, which is a *strength* for
  reproducibility.

## 23. Final Classification (§19)

| capability | classification |
|---|---|
| Requirement → IR continuity | IMPLEMENTED / PROVEN / TESTED |
| Governance + Human validation | IMPLEMENTED / PROVEN / TESTED (runtime) |
| Artifact F22 | PROVEN / TESTED (unchanged) |
| Renderer F23 | IMPLEMENTED / PROVEN / TESTED (load-bearing) |
| Serving | PROVEN / TESTED |
| ExecutionProof linkage + reconstruction | PROVEN / TESTED (memory) |
| Browser | BROWSER-RUNTIME-PROVEN |
| PostgreSQL durability | BLOCKED |
| New authorities introduced by F47 | NONE |
| CODE_CHANGE (production) | 0 |

## 24. Final Verdict

**A — END-TO-END PROVEN.** One complete governed PROJECT execution is demonstrably traced from
a real Requirement to a validated PROJECT IR, human approval, Artifact F22, Renderer F23, served
rendered output and a reconstructible ExecutionProof, with every critical transition bound to the
same execution lineage, no second authority, and no fabricated state. This holds for the
**runtime** (memory) scope; **durable** proof is explicitly BLOCKED, not claimed.

**CODE_CHANGE = 0** (production). **STATUS = COMPLETE · VERDICT = A · STOP = TRUE ·
NEXT_PHASE = NOT_STARTED.** Per §24/§25 I STOP here; FOUNDATION-48 is not started and no
out-of-scope capability (CRM/ERP/Voice/Agents/Figma/React/PC-control/self-evolution/PostgreSQL)
is proposed.
