# STATE-13 — Reproducible Preview Flow

How to see, with your own eyes, exactly what the STATE-13 screenshots captured. No mock, no
static maquette — the real application on the real runtime.

## 1. Start the environment

```powershell
# from the workspace root (c:\Users\jerem\Desktop\OS2)
npm.cmd run build                       # tsc -b
$env:KELYOS_AUTH_SECRET = '<dev signing secret>'          # NEVER committed / never in a report
$env:KELYOS_AUTH_USERS  = '[{"tenantId":"tenant_demo","actorId":"actor_demo","password":"<dev pw>","scopes":["crm:read","crm:write","document:read","document:write"]}]'
node services/api/dist/server.js
```

Open `http://127.0.0.1:4101/`. The canonical cockpit (`services/api/public/cockpit.html`) loads.

## 2. Sign in (real STATE-05/08 edge auth)

Enter `tenant_demo` / `actor_demo` / the dev password. `POST /api/auth/token` returns a signed
bearer token; the login region hides and the Dashboard appears. Auth is never disabled or bypassed.

## 3. Create the demo journey through the REAL APIs

Either drive the cockpit by hand, or run the capture helper which creates clearly-labelled demo
data through the real HTTP routes and screenshots every surface:

```powershell
$env:KELYOS_PREVIEW_TENANT='tenant_demo'; $env:KELYOS_PREVIEW_ACTOR='actor_demo'; $env:KELYOS_PREVIEW_PASSWORD='<dev pw>'
node scripts/state13-capture.mjs
# -> writes docs/architecture/state-13-preview/screenshots/*.png + capture-summary.json (errors == [])
```

The journey it executes (each step a real 200/201):

```text
CREATE LEAD → QUALIFY → OPPORTUNITY → CONVERT TO CLIENT
→ CREATE PROJECT → VALIDATE PROJECT
→ CREATE QUOTE → SEND → ACCEPT (approval-gated) → ASSOCIATE PROJECT
→ CREATE INVOICE (derived, always ISSUED)
→ CREATE WORK → TODO → IN_PROGRESS → DONE (terminal)
→ CREATE DELIVERABLE (linked to the DONE work)
```

## 4. Walk the surfaces (what each screenshot shows)

| # | View | What to look for |
|---|------|------------------|
| 01 | Login | the real sign-in form (before auth) |
| 02 | Dashboard | capability grid (honest postures) + "ERP core (live counts)": **Clients 1 · Quotes total 1 · Invoices 1 · Work 1 (0/0/1/0) · Deliverables 1** |
| 03 | CRM | the pipeline; the demo lead has become a CLIENT |
| 04 | Clients | the converted client, listed **once** |
| 05 | Projects | the governed project + its client association + the Production region |
| 06 | Quotes | the quote row (DRAFT/SENT/**ACCEPTED**) as a structured card |
| 07 | Invoices | **1 invoice**, ISSUED (never "paid"), structured card |
| 08 | Production | the work item at **DONE** (no illegal reopen action) + the deliverable |
| 11 | Settings | the system/session surface |
| — | responsive-mobile-login / responsive-tablet-projects | the nav **wraps** at 390px (no sideways scroll) |

## 5. Verify

```powershell
npm.cmd run build                                   # tsc -b exit 0
node --test tests/e2e/state13-product-preview-browser.test.mjs   # PP-1 + PP-2 green, errors == []
```

## Notes / honest boundaries

- Runtime is **in-memory**; PostgreSQL is **ENVIRONMENT-BLOCKED** → `DURABILITY = NOT_PROVEN`.
- `ERP = NOT_COMPLETE`; `PAYMENT`/`ACCOUNTING` = `NOT_IMPLEMENTED`.
- The single full-suite failure (`boot.test.mjs`) is an **ambient Ollama** model-resident
  precondition, not a regression; the test was **not** weakened.
- Secrets (signing secret, dev password) live only in the process environment for the preview.
