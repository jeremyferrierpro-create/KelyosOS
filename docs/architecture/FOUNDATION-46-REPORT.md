# FOUNDATION-46 — Renderer Runtime Wiring & Proof

> Central question answered: **YES — RENDERER RUNTIME PROVEN.**
> The single sanctioned F23 Renderer contract (`renderArtifact`) is now genuinely
> wired into the real PROJECT vertical slice Artifact → Render → Serve path. The
> served bytes ARE a bound, validated `RenderedArtifact`; removing the render call
> breaks serving (fail-closed). No second renderer, no contract change, no weakened
> invariant.

---

## 1. Executive Summary

FOUNDATION-45 left `RENDERER` at **CONTRACT-PROVEN / UNWIRED**: the F23 contract
(`packages/contracts/src/renderer.ts`) existed and was unit-proven, but the runtime
PROJECT slice performed its render through an ad-hoc serializer
(`renderSpecMarkdown` + `markdownToHtml`) inside `project-vertical.ts`, never invoking
`renderArtifact`. Guard 14z asserted `consumers == []`, deliberately freezing the
renderer plane.

FOUNDATION-46 closes exactly that gap. `buildSpecArtifact` now routes the deterministic
Markdown/HTML representation **through** the single F23 `renderArtifact` +
`validateRenderedArtifact` (fail-closed) so that the artifact stored on the run result,
served over HTTP, and referenced by the `ExecutionProof` is a bound `RenderedArtifact`
(`rendered_<hash>`, contentHash over the rendered core, conserved F16 provenance).
`RENDERER` moves to **RUNTIME-PROVEN**.

Verification: tsc EXIT 0; guards 32/32; 18 new F46 tests (10 unit + 6 integration +
2 browser) all green; full suite 1256/1209 pass/0 fail/47 skip vs baseline
1238/1191/0/47 (+18 tests, +18 pass, +7 suites, 0 new failures, skips unchanged).

## 2. Central Question & Answer

*Can the existing F23 Renderer contract be genuinely wired into the real PROJECT
vertical slice, so that Artifact → Render → Serve uses the single sanctioned Renderer
authority, produces a real deterministic rendered artifact, remains governed and
traceable, and can be proven without creating a second renderer or weakening an
invariant?*

**Answer: YES — RENDERER RUNTIME PROVEN.** The proven chain is:
PROJECT IR → validated PROJECT → Approval → Artifact F22 → **Renderer F23** → real
deterministic rendered output → served artifact (correct MIME) → ExecutionProof
carrying the render identity as its genuine run output.

## 3. Baseline (F45)

| plane | F45 state |
|---|---|
| RENDERER | CONTRACT-PROVEN / UNWIRED |
| ARTIFACT (F22) | RUNTIME-PROVEN |
| PROJECT vertical | RUNTIME-PROVEN (render via ad-hoc serializer, NOT F23) |
| BROWSER runtime | PROVEN (F44) |
| EXECUTION PROOF | PROVEN |
| LLM | RUNTIME-PROVEN (F45) |
| POSTGRES | BLOCKED |

Baseline gate: tsc EXIT 0; guards 32/32; full suite 1238/532/1191/0 fail/47 skip.

## 4. Pre-Modification Audit (§0/§5 — inspect before modify)

- **F23 contract** (`renderer.ts`, 501 lines): `renderArtifact(artifact, options)`
  composes `validateArtifact` (F22 gate — refuses unvalidated source with
  `RENDER_SOURCE_ARTIFACT_INVALID`), preserves `artifactId`/`sourceIrId`/`sourceIrType`,
  conserves F16 provenance (structuredClone, no clock), binds `contentHash` via
  `hashContent` over the canonical rendered core (provenance EXCLUDED — F22 convention),
  derives `rendered_<hash[0..16]>`, deep-freezes. `RenderedArtifact.payload` is
  `unknown` (serializable). By design the contract generates **NO bytes/markup**
  (§11/§25) — it is a descriptor authority.
- **F22 artifact** (`artifact.ts`): `buildArtifact`/`validateArtifact`,
  `artifact_<hash>`, content-bound, single authority.
- **PROJECT slice** (`project-vertical.ts`): `buildSpecArtifact` did
  validateProjectIr → buildArtifact → `renderSpecMarkdown` + `markdownToHtml`
  (ad-hoc serializer) → markdown/html on the run result → served by
  `getProjectArtifact`. **F23 was NOT invoked anywhere in the runtime.**
- **Guards** (`architecture.test.mjs`): 14z renderer-plane purity + `consumers == []`
  (comment anticipated "until a future phase explicitly introduces it"); 14y artifact
  plane = exactly one consumer (project-vertical.ts); 14ac loop = one consumer
  (development-loop.ts). SANCTIONED single-consumer pattern established.
- **Frontend**: `operator.js` `renderArtifact()` lazily fetches
  `buildArtifactLinks().markdown` into `#artifact-md` via `textContent` (never
  `innerHTML`). `project-operator.js` builds
  `/api/projects/:id/artifact?tenantId=..&format=markdown`.
- Confirmed **no runtime renderer was mis-wired** and `renderArtifact` was used only by
  `loop.ts` (contract-internal), never by the PROJECT serve path.

## 5. Existing Renderer Contract (unchanged)

`renderer.ts` was **NOT modified**. `RenderedArtifact.payload: unknown` already permits
carrying the target representation, so wiring required **zero** schema/type change
(§7 — no premature redefinition; fully backward compatible).

## 6. Existing Artifact Contract (unchanged)

`artifact.ts` / F22 was **NOT modified**. The PROJECT slice continues to build the F22
Artifact, which is now the *validated source* handed to F23.

## 7. Current Runtime Gap (before)

`buildSpecArtifact` returned raw serializer bytes; the served bytes were **never bound**
by a `RenderedArtifact` identity — no `renderedArtifactId`, no contentHash over the
rendered core, no conserved-provenance render record. Rupture point: render bypassed the
single sanctioned authority.

## 8. Architecture Decision (§7/§17)

Wire the **SINGLE existing F23 `renderArtifact`** as the load-bearing render authority of
`buildSpecArtifact`. The deterministic Markdown/HTML **encoder** stays in the runtime;
its output becomes the representation the sanctioned renderer **binds/validates** into a
`RenderedArtifact`, and **that** is stored, served, and proofed. Guard 14z evolves from
`consumers == []` to the **same single-consumer discipline** as the artifact/loop planes
(consumers == [project-vertical.ts] + positive reuse assertions), preserving every
purity assertion. No contract file changed; no second renderer introduced. Chosen as the
minimal, honest, backward-compatible wiring.

## 9. Implementation (§minimal)

`services/api/src/project-vertical.ts` (5 edits):
1. Imports: `renderArtifact`, `validateRenderedArtifact`, `RENDERER_ENGINE_ID`,
   `RENDERER_ENGINE_VERSION`, `type RenderedArtifact` from `@kelyos/contracts`.
2. Header comment documenting the render authority.
3. `buildSpecArtifact`: validateProjectIr (fail-closed) → buildArtifact (F22) →
   `renderArtifact(build.artifact, { targetType:"DOCUMENT", targetVersion/rendererId/
   rendererVersion = F23 self-identity, payload:{format:"markdown+html", markdown, html},
   metadata })` → `validateRenderedArtifact` (fail-closed) → `MaterializedArtifact`
   carries `renderedArtifactId` + `renderedContentHash` + `rendererId` +
   `rendererVersion` + markdown/html + artifact/source lineage.
4. `project.materialize` tool return adds the rendered identity fields → the run result
   (= `ExecutionProof.result`) legitimately carries them (§12, not cosmetic).
5. `getProjectArtifact` now **requires** a `renderedArtifactId` starting `rendered_`
   (else `ARTIFACT_NOT_READY` / 409) and serves the F23-bound markdown/html with
   `text/markdown | text/html` MIME — the renderer is on the critical serve path.

`tests/unit/architecture.test.mjs` (1 edit): guard 14z consumer assert `[]` →
`[services/api/src/project-vertical.ts]` + positive assertions that the consumer imports
`renderArtifact`+`validateRenderedArtifact` and re-declares **no** renderer authority.

No new server, no new route, no new dependency, no contract change.

## 10. Security (§9)

Rendering is a security boundary. Hostile requirement content is HTML-escaped in the
rendered HTML and served inert; the DOM injects the served body via `textContent` (no
`script` element created, XSS marker never fires); non-serializable payload is refused
fail-closed (`RENDER_PAYLOAD_NOT_SERIALIZABLE`); unvalidated source refused
(`RENDER_SOURCE_ARTIFACT_INVALID`); escaping (render boundary) is distinguished from
sanitization. Proven: unit R8/R9, integration S5, browser BR-R2. Tenant gate + traversal
preserved (S6). LLM never renders / decides MIME / injects HTML (§6).

## 11. Determinism (§10)

Same IR + same renderer config → byte-identical `renderedArtifactId`,
`renderedContentHash`, markdown, html (unit R5); different requirement → different
rendered identity (R6). No clock/random/global/env/network/provider/LLM/browser/external
API (guard 14z purity + F46 tests).

## 12. Provenance (§11)

Lineage `RenderedArtifact → Artifact (artifact_<hash>) → PROJECT IR (project_<hash>)` is
preserved; F23 conserved the F16 provenance; the `ExecutionProof` (mechanism unchanged)
references the run whose result carries the render identity. Proven at unit R7 and
integration S2. No gap was invented; the render identity is the real run output.

## 13. HTTP Integration (§13)

`tests/integration/foundation-46-render.test.mjs` (6) runs a real service
(`startService(0)`) over HTTP: S1 approval boundary fail-closed; S2 EXECUTED + render
identity present in `ExecutionProof.result` (`rendered_<hex16>`, `rendererId ===
RENDERER_ENGINE_ID`, `artifactId`/`sourceIrId` lineage; note `renderedContentHash` may be
wire-redacted by `sanitizeForLog`, so the wire assertion is presence — raw hex determinism
is covered at unit level); S3 served markdown byte-exact == `renderSpecMarkdown` with
correct MIME; S4 reject → no render/serve; S5 XSS escaped; S6 tenant gate. Requests are
real → backend → artifact → renderer → response; no mock.

## 14. Browser Evidence (§14)

`tests/e2e/foundation-46-browser.test.mjs` (2) reuses the F44 runtime (Playwright as a
library, system Edge, real server + memory backend; no `page.route`, no mock, no
`waitForTimeout`). BR-R1 correlates the F23-served markdown on the wire to the exact DOM
`#artifact-md` content (registering the response waiter before approve to avoid the lazy
fetch race), 0 script element, no page errors. BR-R2 asserts a hostile requirement stays
inert in the real DOM and the HTML format is escaped over HTTP.

## 15. Tests (§15 categories A–I)

18 new: unit 10 (contract compliance R1–R4, determinism R5–R6, provenance R7, security
R8–R9, no-second-renderer R10) + integration 6 (approval boundary, proof, HTTP serve,
reject, XSS, tenant) + browser 2. All pass. Covers contract, determinism, provenance,
real integration, approval boundary, rejection, security, HTTP, regression.

## 16. Guards

32/32 green, including the evolved 14z: renderer plane has **exactly one** sanctioned
consumer (project-vertical.ts) reusing `renderArtifact`+`validateRenderedArtifact`;
`renderer.ts` purity intact; no re-declared authority. A second renderer consumer or a
re-declared authority would still fail — the invariant is tightened, not loosened.

## 17. TypeScript

`tsc -b` EXIT 0 (before and after). No type regressions.

## 18. Full Regression (§17)

| metric | baseline (F45) | current (F46) | delta |
|---|---|---|---|
| tests | 1238 | 1256 | +18 |
| suites | 532 | 539 | +7 |
| pass | 1191 | 1209 | +18 |
| fail | 0 | 0 | 0 |
| skipped | 47 | 47 | 0 |

No existing test deleted or weakened; **no failure converted to a skip**. F41/F43/F44/F45
remain green; F41 H3 (markdown/html served) now passes **through the wired F23 path**.
Mock/fake/`waitForTimeout` scan: comment-only. Secret scan clean. Case-sensitive grep
confirms only `project-vertical.ts` imports the F23 authority (no second renderer).
`git rev-parse` → not a repository (GIT_STATUS=NOT_APPLICABLE).

## 19. Classification Matrix (§18/§25)

| item | state |
|---|---|
| RENDERER_CONTRACT | CONTRACT-PROVEN (F23, unchanged) |
| RENDERER_IMPLEMENTATION | IMPLEMENTED (reference renderArtifact) |
| RENDERER_RUNTIME_PATH | **PROVEN** (Artifact → Render → Serve uses the single F23 authority) |
| ARTIFACT_F22 | RUNTIME-PROVEN (unchanged; now flowed through F23) |
| SERVED_RENDERED_OUTPUT | PROVEN (byte-exact, correct MIME) |
| DETERMINISM | PROVEN |
| PROVENANCE_LINEAGE | PROVEN |
| EXECUTION_PROOF_WITH_RENDER | PROVEN (real run output, not cosmetic) |
| BROWSER_RENDER | PROVEN (wire==DOM in real Edge) |
| SECURITY_XSS | PROVEN-ESCAPED (render boundary) |
| SINGLE_AUTHORITY | PROVEN (no second renderer) |
| LLM_NOT_RENDER | PROVEN (deterministic, LLM-free) |
| POSTGRES | BLOCKED |
| RENDERER_ADAPTER_EXTERNAL_TARGET | NOT IN SCOPE |

## 20. Known Limitations

- F23 is **by design descriptor-only** (no bytes generated inside the contract). The
  runtime encoder still produces the target representation; F23 is the authority that
  binds/validates/serves/proofs it — the honest scope of "renderer wired".
- The Adapter (external target materialization: Figma/upload) remains CONTRACT-ONLY —
  explicitly not wired here.
- PostgreSQL durable proof remains BLOCKED; render/serve proof is on the memory backend.
- The F23 contentHash excludes provenance by contract (matches the F22 convention).

## 21. PostgreSQL Status

**BLOCKED** — unchanged since F42. No secret requested, no `DATABASE_URL` invented, no
local replacement DB, no F42 bypass. Memory backend only.

## 22. Architecture Impact

Positive and contained: the render plane becomes genuinely used by exactly one sanctioned
consumer while its contract plane stays pure and single-authority. The guard invariant was
tightened. No authority (validateIr, buildArtifact/validateArtifact, renderer.ts contract,
Governor/AIGateway/OllamaProvider, RunRegistry/EventStore/ApprovalStore, ExecutionProof
mechanism, DataStorePort/PgDataStore, server routes) was weakened. No forbidden dependency
introduced.

## 23. Verdict

**STATUS = COMPLETE · VERDICT = A.** The full real chain is proven and
`RENDERER = RUNTIME-PROVEN`. §20 success gate satisfied: real F22 artifact, real F23
render invoked, renderer load-bearing single authority, real deterministic rendered
output, real HTTP serving of the rendered output, verifiable ExecutionProof with the
render identity, no second renderer, no contract weakening, security/XSS proven, tsc
green, guards 32/32, full suite green, browser runtime proven.

## 24. STOP (§27)

FOUNDATION-46 is concluded. Verdict delivered above. **STOP — FOUNDATION-47 is not
started.** No further phase is initiated without an explicit new instruction.
