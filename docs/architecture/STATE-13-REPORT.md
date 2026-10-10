# STATE-13 — PRODUCT PREVIEW, VISUAL VALIDATION & UX CONSOLIDATION

**STATUS**: COMPLETE
**VERDICT**: **A**

STATE-13 is **not** a new business capability. Its single purpose was to answer one concrete
question:

> **"What does KelyOS actually look like today when an operator uses it?"**

To answer it honestly, the real environment was started, a real browser executed the real
application, clearly-labelled demo data was created **through the real HTTP APIs**, the full ERP
journey was executed, screenshots were captured from the real runtime, and the cockpit was
inspected for UX / states / responsive / accessibility. The real defects that this visual
inspection surfaced were then fixed (P0/P1 + simple P2) and locked behind a new browser test.

---

## 1. PREVIEW

The preview is a real, reproducible local run of the canonical application (no external URL was
invented).

```text
PREVIEW_URL        : none exposed externally (local only) — see LOCAL_PREVIEW below
LOCAL_PREVIEW      : http://127.0.0.1:4101/
HOST               : 127.0.0.1
PORT               : 4101  (services/api/src/server.ts → export const API_PORT = 4101)
START_COMMAND      : npm.cmd run build            (tsc -b)
                     node services/api/dist/server.js
REQUIRED_ENV       : KELYOS_AUTH_SECRET  (HMAC signing key — value NEVER recorded here)
                     KELYOS_AUTH_USERS   (JSON array: [{tenantId, actorId, password, scopes[]}])
AUTH PRINCIPAL     : tenant_demo / actor_demo  (scopes: crm:read, crm:write, document:read, document:write)
                     password supplied via env only — never written to source/HTML/JS/CSS/report/git
RUNTIME BACKEND    : in-memory (PostgreSQL ENVIRONMENT-BLOCKED — see §POSTGRESQL)
```

The server answers `GET /` with **HTTP 200** and serves the canonical cockpit. The login form is
rendered; authentication through `POST /api/auth/token` returns **200** with a signed bearer token
(real STATE-05/08 edge auth — never disabled, never bypassed, `docGuard` never worked around).

**Secret hygiene**: the signing secret and the dev password exist only as process environment for
the duration of the preview. They appear nowhere in this report, in any screenshot, in git, or in
any committed file.

---

## 2. CANONICAL_INTERFACE

```text
services/api/public/cockpit.html   (vanilla HTML/CSS/ES-modules — NO framework)
  ├─ cockpit.js                    (projections + real fetch; the UI is never an authority)
  ├─ cockpit-view-model.js         (pure view-model builders)
  ├─ cockpit.css                   (presentation)
  └─ design-system.css
served at:  /
```

STATE-13 improved this single surface; it did **not** replace it and did **not** add a second
interface or a demo UI. The views are: `Dashboard · CRM · Clients · Quotes · Invoices · Projects ·
Documents · Settings`.

---

## 3. VISUAL_SURFACES_CHECKED

Every canonical view was opened in the real browser and inspected for readability, alignment,
spacing, text size, buttons, forms, cards/tables, navigation, empty states, errors, action
feedback, responsive behaviour, overflow, scroll, contrast and label coherence.

```text
Dashboard   — system-status capability grid + "ERP core (live counts)" read back from the real APIs
CRM         — pipeline (LEAD→QUALIFIED→OPPORTUNITY→CLIENT) + create-lead form + lead detail/actions
Clients     — converted-client list (the demo client, projected once)
Projects    — governed project loader + validation + the embedded PRODUCTION region
Quotes      — quote list + create/line-builder + send/accept/associate actions
Invoices    — invoice list (derived from the accepted, project-linked quote) + ISSUED detail
Production  — work items (TODO→IN_PROGRESS→DONE) + deliverables + per-project counters
Settings    — system / session surface
```

### SCREENSHOTS

Captured from the real runtime into `docs/architecture/state-13-preview/screenshots/` (single
clean demo flow, `errors == []`):

```text
01-login.png                    05-project.png                  11-settings.png
02-dashboard.png                06-quote.png                    responsive-mobile-login.png
03-crm.png                      07-invoice.png                  responsive-tablet-projects.png
04-client.png                   08-production.png (element-scoped)
```

`capture-summary.json` records the real ids and the empty error array.

---

## 4. DEMO_FLOW

The complete journey was executed **through the real APIs** (no fixtures, no internal-structure
injection), each step returning 200/201:

```text
LOGIN → CREATE LEAD → QUALIFY → OPPORTUNITY → CONVERT TO CLIENT
      → CREATE PROJECT → VALIDATE PROJECT
      → CREATE QUOTE → SEND QUOTE → ACCEPT QUOTE (approval-gated) → ASSOCIATE PROJECT
      → CREATE INVOICE (derived)
      → CREATE WORK → TODO → IN_PROGRESS → DONE
      → CREATE DELIVERABLE (linked to the DONE work)
```

### DEMO_RESULT

A clearly-labelled demo dataset ("Demo Agency Client …", "Demo Website Project …", "Demo Quote …")
produced genuine, content-addressed backend ids:

```text
leadId        lead_c793c65cb8a18a8485658315      (stage CLIENT after governed conversion)
projectId     run_eb0992594b85078af9f77219       (validationState EXECUTED)
quoteId       quote_f214a7f30903fc2a9239191d      (ACCEPTED, project-linked, real ExecutionProof)
invoiceId     inv_f9d8b7f963cd216fad1f6230        (ISSUED — never presented as paid)
workId        work_1dfdc6b75c2fc3563b99b990       (DONE — terminal)
deliverableId deliv_fc3df0fc75f6a4e7433b6432      (linked to the DONE work)
```

The dashboard read-model for this single flow shows, honestly:

```text
CLIENTS 1 · PROJECTS 1 · PROJECTS LINKED TO A CLIENT 1
QUOTES (DRAFT / SENT / ACCEPTED) 0 / 0 / 1 · QUOTES TOTAL 1
INVOICES (ISSUED — NEVER PAID) 1
PRODUCTION — ACTIVE PROJECTS 0
PRODUCTION — WORK ITEMS (TODO / IN PROGRESS / DONE / BLOCKED) 1 (0 / 0 / 1 / 0)
PRODUCTION — DELIVERABLES 1
```

No KPI was invented; unavailable data is not shown as a fake `0` (the capability grid keeps
NOT_IMPLEMENTED / BLOCKED / CONTRACT-ONLY postures distinct from real counts).

---

## 5. Object-by-object (what the preview proves)

```text
CRM         — a lead advanced through the real pipeline and converted to a CLIENT (governed).
CLIENT      — the converted client appears exactly once in the Clients list.
PROJECT     — a governed PROJECT created for the client, human-validated (EXECUTED).
QUOTE       — a quote for the client: DRAFT → SENT → ACCEPTED via the approval-gated tool.
INVOICE     — derived ONLY from the accepted, project-linked quote; always ISSUED.
PRODUCTION  — the project's production region renders work + deliverables read back from the server.
WORK        — TODO → IN_PROGRESS → DONE; DONE exposes no action (backend machine respected).
DELIVERABLE — a structured reference linked to the finished work item.
```

---

## 6. UX_ISSUES_FOUND

### P0 — prevents using the product
```text
none
```

### P1 — significant friction (both FIXED)
```text
P1-A  DASHBOARD DOUBLE-COUNT (backend read-model defect).
      One real entity spans TWO run-records (a converted client = create-run + approval-run; an
      accepted quote = create-run + decide-run). The list read-models projected EVERY run, so
      /api/crm/clients and /api/quotes returned the SAME entity twice. The dashboard therefore
      displayed "CLIENTS 2 / QUOTES 0/0/2" for ONE real client/quote — a wrong number (§8).
      CLASSIFICATION: API / data-projection issue (not a UI cosmetic issue).

P1-B  MOBILE NAV OVERFLOW at 390px.
      The top navigation laid out on a single non-wrapping row; at phone width the right-hand tabs
      (Projects / Documents / Settings) were pushed off-screen and unreachable without sideways
      scroll (§22).
      CLASSIFICATION: UI / responsive issue.
```

### P2 — UX defect (both FIXED, presentation-only / no architecture)
```text
P2-A  /favicon.ico → 404.
      The ONLY thing polluting the browser console during the whole journey (§23 requires
      errors == []). Chromium requested /favicon.ico, the server 404'd it, and it surfaced as a
      console error.
      CLASSIFICATION: UI / asset issue.

P2-B  ERP LIST-ROW READABILITY.
      Quote / invoice / work / deliverable rows rendered as concatenated inline text
      (e.g. "agency.test1000.00 EUR") — ids, states, client and amounts ran together (§9/§11).
      CLASSIFICATION: UI / presentation issue.
```

### P3 — polish (documented, intentionally NOT done in STATE-13)
```text
P3-1  Cross-object navigation (click a quote → jump to its client/project) is not yet a first-class
      affordance; relations are shown but not traversed.
P3-2  Empty states are plain text; no illustrative treatment.
P3-3  Dashboard capability grid is dense; a grouping/visual hierarchy pass could aid scanning.
These need no correctness change and were left for a later, explicitly-scoped visual pass (§18).
```

---

## 7. UX_FIXES_APPLIED

```text
P1-A  Dedupe the list read-models by canonical id (backend, services/api/src):
        crm-vertical.ts        getClients → Map by leadId (CLIENT stage); getCrmPipeline → Map by leadId
        commercial-vertical.ts listQuotes → Map by quoteId (keeps max updatedAt);
                               listInvoices → Map by invoiceId
      The backend remains the sole authority; only the projection collapses duplicate run-records of
      the same logical entity. Rebuilt with tsc -b (exit 0). Dashboard now reads 1/1/1 for one flow.

P1-B  cockpit.css: .ck-nav { flex-wrap: wrap } → the nav wraps to two rows at narrow widths; every
      tab stays reachable with no horizontal page scroll.

P2-A  cockpit.html: inline data-URI SVG <link rel="icon"> — eliminates the /favicon.ico request.
      Verified it does NOT trip the STATE-09 "no remote asset" guard (that regex tests href="http…;
      this is href="data:…").

P2-B  cockpit.css STATE-13 block: quote/invoice/work/deliverable rows laid out as flex cards
      (gap + wrap), monospace faint ids, right-aligned amounts, and semantic status chips
      (.qstate/.istate/.wstate) coloured by data-state. Presentation only — no logic, no new model.
```

---

## 8. RESPONSIVE_CHECK

```text
Desktop 1440×900  — all views clean, no overflow.
Tablet  820×1180  — projects view fits (responsive-tablet-projects.png).
Mobile  390×844   — login fits (responsive-mobile-login.png); after P1-B the nav WRAPS and the last
                    tab is on-screen. Locked by STATE-13 browser test PP-2 (asserts nav/page do not
                    overflow and the last tab's right edge ≤ viewport width).
```

## 9. ACCESSIBILITY_CHECK

```text
- Keyboard: nav buttons and list rows are real <button> elements (tabbable, Enter/Space activate).
- Focus: visible focus ring on the active nav button (observed in screenshots).
- Labels: every form control has a <label>/name; forms carry aria-label; live regions
          (#crm-message, #quotes-message, #invoices-message) are aria-live="polite".
- Status: chips convey state by TEXT (DRAFT/SENT/ACCEPTED/ISSUED/DONE…), colour is redundant, never
          the sole signal.
- Contrast: dark theme text/background is comfortably readable at the captured sizes.
- No decorative-only button; no mouse-only action.
(No WCAG certification is claimed — this is a real, minimal check only.)
```

---

## 10. BROWSER_TESTS

```text
NEW: tests/e2e/state13-product-preview-browser.test.mjs  (STATE13-E2E)
  PP-1  full journey on the single surface → dashboard counts each real entity EXACTLY ONCE
        (Clients 1, Quotes total 1, Invoices 1, Deliverables 1, work "1 (0/0/1/0)") AND
        errors == [] across pageerror + console.error + failed same-origin subresources.
        (This is the guard that would have caught the favicon 404 and the double-count.)
  PP-2  at 390px the top nav wraps and the last tab stays reachable (no horizontal overflow).
  Result: 2 pass / 0 fail.

The error watch deliberately EXCLUDES only the /api/auth/token 404 that the declared-tenant test
boot emits BY DESIGN (STATE-08 fallback); every other >=400 response, failed request, page error or
console error is treated as a real defect.

Existing browser suites (STATE-08/09/10/11/12) remain green.
```

## 11. FULL_TEST_SUITE

```text
node --test tests/unit tests/integration tests/e2e tests/database
  → 1425 tests / 582 suites / 1372 pass / 1 fail / 52 skipped
```

## 12. TSC

```text
tsc -b  → exit 0
```

---

## 13. OLLAMA_TEST_STATUS

```text
The single full-suite failure is tests/integration/boot.test.mjs:15.
It fetches the LIVE Ollama daemon (http://localhost:11434/api/ps) and asserts
  before.length === 0   ("expected no loaded model").
During the long suite run the ambient daemon held qwen3:1.7b resident (size ~1.7 GB), so the
assertion failed. Run standalone with the daemon idle it passes (verified: RESIDENT_MODELS=0 →
boot.test 2/2 pass).

CLASSIFICATION: ENVIRONMENT issue — not a code defect, not a STATE-13 regression. STATE-13 touches
no boot / governor / model path. The test was NOT weakened (§16/§5): the assertion is intact.

Honest note on the test's own design (for a future, separately-governed change — deliberately NOT
applied here): boot.test conflates two different claims —
  (a) "KelyOS boot loads no model"  (the real invariant it controls), and
  (b) "no other process has a model resident at this instant" (an ambient precondition it does not
      control).
A deterministic design would capture the ambient baseline and assert boot does not CHANGE it
(before.length === after.length && boot.modelsLoaded === []) rather than requiring the whole
machine to be idle. That is a test-architecture decision with its own trade-offs and is out of
STATE-13 scope; it is recorded here as a recommendation, not silently done.
```

---

## 14. POSTGRESQL

```text
ENVIRONMENT-BLOCKED — unchanged. The preview runs on the in-memory governed runtime.
DURABILITY = NOT_PROVEN. This phase was NOT turned into a PostgreSQL phase.
```

## 15. REGRESSION

```text
ZERO business regression.
  STATE-12 baseline: 1423 tests / 581 suites / 1370 pass / 1 fail / 52 skipped
  STATE-13:          1425 tests / 582 suites / 1372 pass / 1 fail / 52 skipped
  Arithmetic: 1370 (baseline pass) + 2 (new STATE-13 e2e passes) = 1372; fail count identical (1).
All STATE-07→12 suites — CRM, CRM approval, PROJECT, client association, quote acceptance, invoice
derivation, production, work transitions, deliverable coherence, tenant isolation — stay green with
the read-model dedupe change applied. No business rule was weakened to ease the preview (§24).
```

---

## 16. WHAT THE USER CAN SEE NOW

```text
1.  Dashboard    — a capability grid of honest postures (RUNTIME-PROVEN / CONTRACT-ONLY / BLOCKED /
                  NOT_IMPLEMENTED) plus an "ERP core (live counts)" panel read from the real APIs.
2.  CRM          — the lead pipeline and a create-lead form; a lead you create advances through the
                  real governed stages.
3.  → Client     — converting a lead to CLIENT makes it appear exactly once in the Clients list.
4.  Client↔Project — a project is created for that client and human-validated; the project card shows
                  its client association.
5.  → Quote      — a quote is created for the client with line items; the backend computes the total.
6.  Quote accept — sending then approving the quote runs the approval-gated governed tool (real
                  ExecutionProof); its status chip reads ACCEPTED.
7.  → Invoice    — once the accepted quote is linked to the project, an invoice appears, honestly
                  ISSUED (never "paid" — there is no payment system).
8.  Project→Prod — opening the project reveals the Production region (work + deliverables).
9.  Work         — a work item moves TODO → IN_PROGRESS → DONE; DONE is terminal and offers no
                  illegal action (the backend machine is reflected, never overridden).
10. Deliverable  — a deliverable referencing the finished work appears under the project.
```

---

## 17. NET_PROGRESS

KelyOS is now **visually observable**. For the first time the real product was started, opened in a
real browser, authenticated through the real edge, and driven end-to-end
(`CRM → CLIENT → PROJECT → QUOTE → INVOICE → PRODUCTION → WORK → DELIVERABLE`) with genuine
content-addressed records, captured in reproducible screenshots. The visual inspection surfaced
three real defects and they were fixed at their true layer: a backend read-model **double-count**
(P1), a **mobile nav overflow** (P1), and a **favicon 404** that was the sole thing breaking a clean
console (P2), plus list-row **readability** (P2). Each fix is now locked behind a STATE-13 browser
test (including a strict `errors == []` guard over console + failed subresources, not just
pageerror). No new domain, no new framework, no weakened auth or test.

## 18. KNOWN_LIMITATIONS

```text
- DURABILITY = NOT_PROVEN (PostgreSQL ENVIRONMENT-BLOCKED; runtime is in-memory).
- ERP = NOT_COMPLETE. ERP_COMMERCIAL_CORE / ERP_PRODUCTION_CORE = IMPLEMENTED / RUNTIME-PROVEN.
- PAYMENT = NOT_IMPLEMENTED · ACCOUNTING = NOT_IMPLEMENTED.
- boot.test remains sensitive to an ambient Ollama model (ENVIRONMENT; not weakened, not fixed here).
- P3 visual polish items documented above were intentionally not done.
```

## 19. NEXT_RECOMMENDATION

The next decision should be taken **after seeing the real product** (now observable). The natural,
non-speculative candidate is to make the runtime durable — i.e., lift the PostgreSQL
ENVIRONMENT-BLOCKED so the proven in-memory verticals run against real persistence
(DURABILITY: NOT_PROVEN → PROVEN) — rather than adding a new business domain. A separate,
governed follow-up could also make `boot.test` deterministic (assert boot does not change the
ambient model set). STATE-14 is **not** started here.

---

## 20. FINAL QUESTION

> "If Jeremy cannot launch KelyOS in his browser himself, has Qoder nonetheless produced a real,
> reproducible visual proof of the current state of the product?"

```text
YES
  - the preview was really started (server on :4101, GET / → 200);
  - a real browser really executed the application (Playwright + system Edge);
  - the data really traversed the real APIs (content-addressed ids, real approvals/ExecutionProof);
  - the ERP journey really executed end-to-end;
  - the screenshots come from the real runtime (single clean flow, errors == []);
  - no fictitious data masked an absent feature.
```

## 21. STOP

```text
STOP. No new domain. No new interface. STATE-14 is NOT started automatically.
```
