# FOUNDATION-44 — Browser Runtime Proof (PROJECT Operator E2E)

STATUS: COMPLETE
VERDICT: A
CENTRAL QUESTION: **YES — BROWSER RUNTIME PROVEN**
CODE_CHANGE: TEST-ONLY (1 browser E2E file + 1 devDependency); **production code untouched**
BROWSER_RUNTIME_PROVEN: **YES** (real Chromium-based Microsoft Edge, real DOM, real HTTP, real backend)
POSTGRES: BLOCKED (unchanged — F42 doctrine; the browser test runs on the memory backend)
GIT_STATUS: NOT_APPLICABLE (workspace root is not a git repository)

---

## Purpose (and its one boundary)

F43 delivered the vanilla `/operator` surface and proved it **over HTTP**, but honestly
refused to claim `BROWSER_RUNTIME_PROVEN` because vNext had no browser runtime. F44 adds
exactly one thing: a **real browser harness** to prove that surface end to end in a real
engine.

F44 is a **proof phase, not an architecture phase** (§36). It:
- introduces **no** React/Vite/new framework (§6, ADR-UI-STACK OPTION C — React stays deferred);
- touches **no** production file (the `/operator` HTML/CSS/JS from F43 are unchanged);
- starts **no** new server (§26) — it boots the ONE existing KelyOS service in-process;
- adds **no** second test runner (§36) — Playwright is used as a **library** driven by the
  existing `node:test` runner;
- **mocks nothing** (§25) — every transition is a genuine HTTP round-trip the browser makes.

## What was added

| File | Role |
| --- | --- |
| `tests/e2e/foundation-44-browser.test.mjs` | 8 real-browser tests over the real server (auto-discovered by `npm run test:e2e`). |
| `package.json` (devDependency) | `playwright ^1.63.0` — the ONLY dependency, justified below. |

No `@playwright/test` runner, no Playwright config file, no browser-binary download. The
tests call `chromium.launch({ channel: "msedge", headless: true })` — driving the
**system-installed** Chromium-based Microsoft Edge, so the footprint stays minimal (§29).

## §42 execution order (as performed)

AUDIT → BASELINE → BROWSER-INFRA-DISCOVERY → TEST-RUNNER-DISCOVERY → MINIMAL-BROWSER-SETUP
→ REAL-SERVER-START → REAL-BROWSER-TEST (APPROVE/REJECT/ARTIFACT/PROOF/XSS/RELOAD/SECURITY/
A11Y/RESPONSIVE) → REGRESSION → GUARDS → TSC → FULL-SUITE → SECRET-SCAN → MOCK/FAKE-AUDIT →
DIFF → REPORT → VERDICT → STOP.

## Baseline (before any change, §27)

- `tsc -b` → **EXIT 0**
- guards → **32/32**
- full suite → **1208 tests / 1161 pass / 0 fail / 47 skipped** (identical to F43 close)

---

## The 21 explicit answers (§38)

1. **Browser infrastructure before F44?** NONE in vNext — no `playwright`, `puppeteer`,
   or `jsdom` in the root `node_modules`, none in the lockfile, `test:e2e` was `node --test`
   HTTP only. (The only `playwright.config.js` on the machine is the unrelated legacy
   `OS2/OS2` project — not vNext, and deliberately NOT reused to avoid a parallel stack.)
2. **What F44 added?** One devDependency (`playwright`) used purely as a browser-launch
   library, and one `node:test` E2E file. Zero production-code change.
3. **Which real browser?** Chromium-based **Microsoft Edge** (`channel:"msedge"`), the
   system engine at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`, launched
   headless. Playwright `1.63.0`. Probe verified a real engine launch before writing tests.
4. **Which real server?** The ONE existing vNext service, `startService(0, { env:
   deterministicEnv() })` — the same runtime behind F41/F43, on an ephemeral port, memory
   backend (the currently authorised, non-durable backend).
5. **APPROVE scenario really executed?** YES — BR02..BR08: real `click` on "Submit
   requirement" and "Approve"; the test observed the actual `POST /api/projects` (201) and
   `POST /api/projects/:id/validate` (200) responses on the wire.
6. **REJECT scenario really executed?** YES — BR09..BR11: real click on "Reject", observed
   the `/validate` (200) response returning `DENIED`, `artifact:null`.
7. **Do transitions come from the backend?** YES — §13/§14: each critical phase is proven by
   an observed HTTP response whose JSON (`validationState`) equals the DOM text the UI shows.
   The browser never mutates state locally (no `setTimeout`→terminal, no `localStorage`).
8. **Does the artifact really come from the backend?** YES — BR05: the `#artifact-md` bytes
   and the `#artifact-dl` id equal the `view.artifact.artifactId` in the observed `/validate`
   response; the Markdown body ("Cahier des charges…") is fetched from the real artifact route.
9. **Does the ExecutionProof really come from the backend?** YES — BR06/BR07: the `#proof-dl`
   DOM contains `COMPLETED`, `project.materialize`, and the exact `view.proof.runId` read from
   the observed backend response (DOM↔wire correlation, §17).
10. **XSS exercised in the browser?** YES — BR12: typed `<img src=x onerror=…>` marker; the
    payload is rendered literally as text, **zero** injected `<img>` elements in the DOM, and
    `window.__xssFired` stayed `false` → the handler never executed.
11. **Multi-tenant isolation exercised in the browser?** NOT TESTABLE IN BROWSER SCOPE (§19):
    `/operator` has no login/tenant-switch UI — the tenant is a text field. Fabricating a
    browser auth flow would invent a mechanism absent from the product. Tenant isolation
    remains **HTTP-PROVEN** from F43/F41; this phase does not over-claim it.
12. **What remains not testable here?** (a) browser-level cross-tenant as above; (b) durable
    PostgreSQL read-back (BLOCKED per F42). Reload (§11) is covered: after a real EXECUTED,
    `page.reload()` returns the honest `Idle` phase — the UI keeps **no** local truth. F43
    has no "rehydrate by project id" route, so reload-to-pending is a documented UI limit,
    not papered over.
13. **PostgreSQL still BLOCKED?** YES, unchanged. The browser proof is explicitly separated
    from durable proof (§33): `BROWSER_RUNTIME_PROVEN=YES` ≠ `DURABLE_PROVEN`. The memory
    persistence is labelled `NOT durable` in the rendered DOM (asserted in BR02).
14. **LLM still NOT-PROVEN?** YES — the deterministic spec path is exercised; the UI shows
    "deterministic (no LLM was called)"; no LLM call is introduced.
15. **F23 RENDERER still CONTRACT-PROVEN / UNWIRED?** YES — the artifact is the F41
    deterministic Markdown/HTML serializer; nothing promoted F23 to a runtime renderer.
16. **Tests added?** **8** real-browser tests.
17. **How many pass?** **8/8 pass, 0 fail, 0 skipped.**
18. **Guards green?** YES — **32/32** (no invariant weakened; allowlist untouched in F44).
19. **Full suite green?** YES — **1216 tests / 1169 pass / 0 fail / 47 legit skips**
    (= baseline + the 8 browser tests; F41/F43 suites untouched and still green).
20. **Files modified?** `package.json` + `package-lock.json` (added `playwright` devDep);
    new `tests/e2e/foundation-44-browser.test.mjs`; this report + its JSON. **No** production
    or existing test file changed.
21. **What evidence justifies BROWSER_RUNTIME_PROVEN?** The §40 conjunction, each demonstrated
    by a passing test against the real engine + real server with network responses observed
    on the wire and correlated to the DOM (see verdict table below).

---

## §40 verdict conjunction — all demonstrated

| Requirement | Evidence | Result |
| --- | --- | --- |
| Real browser engine | Chromium/msedge launched headless (probe + BR01) | ✔ |
| Real KelyOS server | `startService(0)` in-process, memory backend | ✔ |
| Real `/operator` page | `goto /operator` → 200, DOM parsed (BR01) | ✔ |
| Real user interaction | `click` submit/approve/reject (BR02/BR09) | ✔ |
| Real backend | `POST /api/projects` 201, `POST /validate` 200 observed (BR02/BR09) | ✔ |
| Real approval | ApprovalStore transition; DOM mirrors backend `validationState` | ✔ |
| Real artifact | `#artifact-dl` id == observed `view.artifact.artifactId`; server Markdown shown | ✔ |
| Real ExecutionProof | `#proof-dl` status/runId == observed `view.proof` | ✔ |
| No mock of tested features | `page.route`/`mockApi`/`fake*` = 0 occurrences | ✔ |
| No fake transition | no `setTimeout`/`localStorage`; reload→Idle (BR13) | ✔ |

## Classification (§37 taxonomy)

| Capability | Classification |
| --- | --- |
| PROJECT_OPERATOR | **BROWSER-RUNTIME-PROVEN** |
| BROWSER_RUNTIME | **PROVEN** (real Chromium engine driving real DOM) |
| BROWSER_E2E | **PROVEN** (real browser over real server, responses observed) |
| HUMAN_VALIDATION | **BROWSER-RUNTIME-PROVEN** (click → HTTP → ApprovalStore → DOM read-back) |
| APPROVAL | **PROVEN** (APPROVE + REJECT chains) |
| ARTIFACT | **BROWSER-RUNTIME-PROVEN** (DOM id == backend artifact id) |
| EXECUTION_PROOF | **BROWSER-RUNTIME-PROVEN** (DOM fields == backend proof fields) |
| XSS | **BROWSER-PROVEN INERT** (payload rendered as text, not executed) |
| TENANT_ISOLATION | **NOT TESTABLE IN BROWSER SCOPE** (no tenant UI; HTTP-PROVEN from F41/F43) |
| ACCESSIBILITY | **BROWSER-PROVEN** (named/focusable controls, aria-live; BR15) |
| RESPONSIVE | **BROWSER-PROVEN** (375px critical chain operable; BR16) |
| POSTGRES | **BLOCKED** (unchanged from F42; memory backend used for the proof) |
| LLM | **NOT IN SCOPE / deterministic** |
| RENDERER (F23) | **CONTRACT-PROVEN / UNWIRED** (unchanged) |
| SECURITY | **PROVEN** (allowlist/traversal 404 in browser BR14; no secrets) |
| TESTS | F44 browser **8/8**; full suite **1169 pass / 0 fail / 47 skip** |
| GUARDS | **32/32** |
| REGRESSION | **CLEAN** (tsc 0; baseline 1208 → 1216, +8 browser, 0 fail; F43 unchanged) |

## Honesty notes

- `BROWSER_RUNTIME_PROVEN` here means: a real engine executed the page and the user path
  against the real backend, with backend responses observed and matched to the DOM. It does
  **not** imply durable PostgreSQL (still BLOCKED) or any LLM/renderer upgrade.
- Playwright was **installed and justified** because no browser infra existed and §8 requires
  a real engine; it is scoped strictly to browser proof (§29), reusing the existing runner.
- The test does not skip when the engine is present; a launch failure would fail the suite
  honestly rather than report a green skip (§32/§41).

## §22 / §40 output

```
STATUS=COMPLETE
VERDICT=A
CENTRAL_ANSWER=YES — BROWSER RUNTIME PROVEN
CODE_CHANGE=TEST-ONLY (production files untouched)
REAL_BROWSER=Chromium/Edge (channel msedge), Playwright 1.63.0
REAL_SERVER=startService(0) memory backend (the ONE existing service)
BROWSER_TESTS=8 added / 8 pass / 0 fail / 0 skipped
TSC=0
GUARDS=32/32
FULL_SUITE=1216 tests / 1169 pass / 0 fail / 47 skipped   (baseline 1208/1161/0/47 → +8, 0 regression)
MOCK_SCAN=0 (no page.route/mockApi/fake*)
FAKE_STATE=0 (no setTimeout->terminal, no localStorage; reload->Idle)
XSS=BROWSER-PROVEN INERT
TENANT_IN_BROWSER=NOT TESTABLE IN BROWSER SCOPE (HTTP-PROVEN only)
POSTGRES=BLOCKED (unchanged)
LLM=NOT IN SCOPE
RENDERER=CONTRACT-PROVEN/UNWIRED
GIT_STATUS=NOT_APPLICABLE
STOP=TRUE
```

Per §43, I stop here — no FOUNDATION-45 is started; no LLM/CRM/ERP/PostgreSQL/React/Voice/
agents/Figma/PC-control is introduced.
