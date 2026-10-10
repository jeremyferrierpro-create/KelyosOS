# FOUNDATION-43 — Browser Operator Slice (PROJECT Human-in-the-Loop UI)

STATUS: COMPLETE
VERDICT: A
CODE_CHANGE: ADDITIVE (5 new public files' worth, 1 server allowlist edit, 1 control-surface link, 2 new test files)
BROWSER_RUNTIME_PROVEN: NO (see §24 / §23 honesty below — classified CONTRACT-PROVEN / HTTP-PROVEN, never BROWSER-PROVEN)
GIT_STATUS: NOT_APPLICABLE (workspace root is not a git repository)

---

## Mission (recap)

Turn the FOUNDATION-41 governed backend PROJECT slice into a real, honest browser
experience that drives the existing routes end to end:

`USER → PROJECT/REQUIREMENT → GOVERNED PROPOSAL → HUMAN REVIEW → APPROVE/REJECT →
ARTIFACT → RENDERED RESULT → EXECUTION PROOF`

The browser must own **no authority**. Every phase, proposal, approval, artifact and
ExecutionProof is read back from a real backend response. Nothing critical may be
fabricated client-side.

## What was built (file-by-file)

| File | Kind | Role |
| --- | --- | --- |
| `services/api/public/project-operator.js` | PURE module (no DOM/fetch) | View-model helpers: phase derivation, proposal/proof/artifact projections. Node-testable (state.js precedent). |
| `services/api/public/operator.js` | DOM controller (thin) | Drives the real F41 routes; renders **only** via `textContent` / `setAttribute`. |
| `services/api/public/operator.html` | Static page | Semantic, a11y-marked shell; loads `design-system.css` **before** `operator.css`. |
| `services/api/public/operator.css` | Stylesheet | 100% token-driven from `design-system.css`; responsive; state never colour-only. |
| `services/api/src/server.ts` | EDIT | Added `/operator`, `/operator/`, `/hud/operator.*` to the exact-path `HUD_ASSETS` + `HUD_MIME` allowlist. |
| `services/api/public/index.html` | EDIT | One nav link ("project operator →") on the control surface (entry point). |
| `tests/unit/foundation-43.test.mjs` | Unit (13) | Pure-module honesty/derivation/XSS/encoding. |
| `tests/e2e/foundation-43-operator.test.mjs` | e2e HTTP (11) | Real-server asset serving + flow + traversal + secret scan + XSS. |

No new HTTP server was created (§26): the slice is served by the ONE existing service.
No route was recreated (§27): the UI calls the four existing F41 routes plus
`GET /api/tools` and `GET /api/hud`.

---

## The 21 mandated explanation points (§35)

1. **Framework-free (§4).** Pure vanilla HTML/CSS/ES modules. No React/Vite/bundler.
   `operator.html` loads two CSS files and one `<script type="module">` only; no
   third-party script (`assert !/<script src="https?:/` is checked in e2e F43-E01).

2. **Design-system reuse (§5).** `operator.css` consumes only `--kelyos-*` tokens and
   reuses `.kelyos-card/.kelyos-btn/.kelyos-label/.kelyos-mono/.kelyos-dot`. No parallel
   identity colours. `design-system.css` loads before `operator.css` (token authority
   first), asserted in F43-E01.

3. **Home preserved (§6).** FOUNDATION-38 Home (`/`, `home.*`) and the control surface
   (`/hud`, `/control`, `index.html`) are untouched except for ONE additive nav link. The
   operator is a new sibling surface at `/operator`, not a replacement. No SaaS sidebar,
   no ERP dashboard.

4. **Real backend, no local-only state (§8/§9).** `operator.js#decide()` POSTs to
   `/api/projects/:id/validate` with a real `actorId` + `decision`, then re-reads the
   authoritative `view` from the response. APPROVE/REJECT hit the real `ApprovalStore`
   transition; the browser never mutates `validationState` itself.

5. **Honest phases (§20/§32).** `derivePhase()` is fail-closed: `error → ERROR`,
   unreachable backend `→ BLOCKED`, `submitting → SUBMITTING`, then it mirrors the real
   `ProjectView.validationState`. No `setTimeout → "APPROVED"`, no localStorage fake
   (static source audit in F43-E03 asserts no `setTimeout`/`localStorage`/`innerHTML=`).

6. **PROPOSE ≠ VALIDATE ≠ EXECUTE (§7).** The proposal card shows "Executed: no · proposal
   only" until the backend reports `EXECUTED` **with a bound artifact**. `derivePhase`
   deliberately downgrades an `EXECUTED` state lacking an artifact to `APPROVED`.

7. **Artifact viewer reuse (§12).** `buildArtifactLinks` produces encoded links to the
   existing `GET /api/projects/:id/artifact?format=markdown|html` and the operator
   lazy-fetches the Markdown **as text** into a `<pre>` (`textContent`, never HTML). The
   F23 renderer is NOT claimed runtime-proven — it remains contract-only, and the page
   says "deterministic (no LLM)".

8. **ExecutionProof real fields only (§13).** `buildProofViewModel(proof)` renders ONLY
   fields that exist on the backend `ExecutionProof` (status, runId, toolId, eventTypes,
   eventSeq, finalized, idempotencyKey, timestamps…). A null proof yields
   `{ available: false }` and the region stays hidden — the frontend NEVER synthesises a
   proof. Verified against a real proof in F43-F02.

9. **Zero-LLM honesty (§15).** The proposal view-model always states
   "Specification: deterministic (no LLM was called)". There is no "AI is thinking"
   affordance anywhere in the slice.

10. **Memory ≠ durable; PostgreSQL BLOCKED (§14/§16).** `persistenceNote` reads
    "…memory — NOT durable (PostgreSQL BLOCKED)" whenever `durableProven` is false. The
    footer authority line repeats "memory ≠ durable". No durable claim is made.

11. **Multi-tenant (§17).** The operator uses the existing `tenantId` mechanism
    (default `tenant-A`, sent on every request). `buildArtifactLinks` URI-encodes the
    tenant segment. F43-F06 proves tenant-B cannot read tenant-A's project (404).

12. **Frontend security — XSS (§18).** User input is rendered only via `textContent`.
    The controller has no `innerHTML=` assignment (asserted). The server-side artifact
    HTML is escaped by `markdownToHtml`/`escapeHtml`; F43-F05 proves a `<script>` in the
    requirement is served as `&lt;script&gt;` in the HTML artifact.

13. **Frontend security — URL injection (§18).** All path/query segments in generated
    links go through `encodeURIComponent`. Links open with `rel="noopener noreferrer"`.
    Unit test proves `prj/../../x` is encoded in the artifact href.

14. **No secrets rendered (§18/§23).** `assertNoSecret` runs against every served asset
    and every backend body in the e2e file. The controller never reads or displays a
    `DATABASE_URL` or connection string; persistence is shown only as a backend *kind*.

15. **Static serving cannot traverse (§18).** Assets are served ONLY through the
    exact-path `HUD_ASSETS` allowlist; `/operator/../package.json`,
    `/hud/operator.js/../../schema.sql`, `/operator.html`, `/.env` all return 404
    (F43-E04).

16. **A11y (§21).** Skip-link, labelled form controls, `aria-live="polite"` phase line,
    `role="alert"` error region, `role="group"` decision buttons, focus-visible outlines,
    `<noscript>` fallback. State is conveyed by **dot + text**, never colour alone.

17. **Responsive (§22).** `operator.css` has desktop → tablet (860px) → mobile (520px)
    breakpoints; on mobile the critical chain (requirement → decision → artifact → proof)
    stacks and the decision buttons go full-width.

18. **Reduced motion (§21).** Handled globally by `design-system.css` via
    `html[data-motion="off"]` and `prefers-reduced-motion`; the operator adds no
    unconditional animation.

19. **Browser / E2E infrastructure (§23/§24).** vNext has NO Playwright/jsdom (devDeps
    are only `typescript` + `@types/node`). Tests interact with the **real server** over
    HTTP — there is no frontend mock. DOM *interactivity* therefore cannot be honestly
    declared BROWSER-PROVEN; it is reported as **IMPLEMENTED / CONTRACT-PROVEN /
    HTTP-PROVEN** (see classification below). This is the mandated honesty, not inertia.

20. **F41 tests stay green (§25).** No F41 route, response shape, or test was modified.
    The full suite runs `0 fail` and the delta over the recorded baseline is exactly the
    24 new F43 tests.

21. **Regression (§28–§30).** tsc `-b` EXIT 0; architecture/security guards 32/32; full
    suite 1208 tests / 1161 pass / 0 fail / 47 legit skips (database-gated). Baseline was
    1184/1137/0/47 → +24 tests, +24 passes, unchanged skips, zero regression.

---

## Classification (§34 taxonomy)

| Capability | Classification | Evidence |
| --- | --- | --- |
| BROWSER_UI | IMPLEMENTED (not BROWSER-PROVEN) | vanilla files exist & are served; no jsdom/Playwright to drive a real DOM |
| BROWSER_E2E | CONTRACT-PROVEN / HTTP-PROVEN | `foundation-43-operator.test.mjs` drives real routes over HTTP |
| PROJECT_OPERATOR | PROVEN (over HTTP) | submit → pending → approve/reject → artifact → proof on the real server |
| HUMAN_VALIDATION | PROVEN | APPROVE/REJECT resolve the real `ApprovalStore` transition (`/validate`) |
| ARTIFACT_VIEW | PROVEN | served Markdown/HTML fetched by the controller after a real EXECUTED |
| EXECUTION_PROOF_VIEW | PROVEN | renders only the real backend `ExecutionProof` fields; null ⇒ hidden |
| POSTGRES | BLOCKED | unchanged from F42 — `DATABASE_NOT_CONFIGURED`; UI says "NOT durable" |
| LLM | NOT IN SCOPE / deterministic | no LLM is called; UI states "no LLM was called" |
| RENDERER (F23) | CONTRACT-ONLY | descriptor-only; UI makes no runtime-rendered claim |
| CRM / ERP / Figma / Voice / PC_CONTROL / AGENTS / SELF_EVOLUTION | NOT IN SCOPE | untouched by this slice |

## Known limitation / unlock path (honest)

The one gap versus a strict "BROWSER-PROVEN" verdict is the absence of real browser
automation in the repo. To upgrade this classification, a human must authorize adding a
headless browser test dependency and a Playwright/jsdom harness — out of scope for F43's
"reuse existing infra, do not fabricate a browser claim" rules (§23/§24). Until then the
correct, evidence-backed classification is IMPLEMENTED + HTTP-PROVEN.

## §22 output

```
STATUS=COMPLETE
VERDICT=A
CODE_CHANGE=ADDITIVE
TSC=0
GUARDS=32/32
SUITE=1208 tests / 1161 pass / 0 fail / 47 skipped
BASELINE_DELTA=+24 tests (all F43), 0 regression
BROWSER_RUNTIME_PROVEN=NO (CONTRACT-PROVEN / HTTP-PROVEN)
POSTGRES=BLOCKED (unchanged)
GIT_STATUS=NOT_APPLICABLE
STOP=TRUE
```
