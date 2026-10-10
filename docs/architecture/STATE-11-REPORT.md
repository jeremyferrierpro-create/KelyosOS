# STATE-11 — ERP COMMERCIAL CORE / DEVIS → PROJET → FACTURATION

## Report

- **STATE**: STATE-11
- **STATUS**: COMPLETE
- **VERDICT**: A — a real first commercial cycle `CLIENT → DEVIS → ACCEPTED → PROJET → FACTURE` implemented on the existing authorities, with real state transitions, deterministic integer minor-unit money, an approval-gated governed acceptance that yields a real `ExecutionProof`, real client + project links, tenant isolation proven, a real UI, all tests green, and zero regression.

> **FINAL QUESTION** — *« KelyOS possède-t-il maintenant un premier cycle commercial ERP complet allant du Client au Devis accepté, jusqu'au Projet et à la première Facture, depuis une interface unique ? »*
> **YES.** The full journey is executable end to end and was demonstrated **in a real browser from the single canonical cockpit** (`/ → LOGIN → CLIENTS → SELECT CLIENT → DEVIS → CREATE → ADD ITEMS → SEND → ACCEPT → PROJECT → INVOICE`), reading every state back from real HTTP responses, with a real `ExecutionProof` and no page errors. It is **ERP_COMMERCIAL_CORE = IMPLEMENTED / RUNTIME-PROVEN**, and explicitly **NOT** `ERP = COMPLETE`, **NOT** invoicing-légal/fiscal, **NOT** payment-ready, **NOT** legally compliant.

---

## 1. Mission (built on what is already proven, §1/§2)

STATE-10 established `CRM → CLIENT → PROJECT` (verdict A). STATE-11 adds the **first real business capability** on top of that proven base — the commercial cycle — by **reusing** the existing CRM (STATE-07), PROJECT (F41), `DataStorePort`, `ApprovalStore`, `RunRegistry`, `ToolPlaneOperator`, `ExecutionProof` and the `docGuard` edge identity — **not** by inventing a `UniversalERPManager`, a `Billing/Quote/InvoiceAuthority`, a second CRM, or a new persistence layer (§5/§21). No fictitious business data was introduced into the normal path, no fake invoicing, and no fake payment indication.

## 2. Inspection-first decision (§3/§22)

`packages/contracts/src/business.ts` (F25) already ships a QUOTE/ORDER/INVOICE **contract envelope**, but it explicitly forbids pricing/money ("AUCUN pricing engine") and implements **no** state transition. STATE-11 §6 mandates a deterministic money model and §7 a status machine, and the F25 envelope has **zero runtime consumers**. It was therefore **inspected and consciously not reused**; the runtime records live only in `services/api/src/commercial-vertical.ts` as governed **run-records**, leaving the F25 contract plane pure/unwired (guards 14ab / F25-38 stay green).

## 3. The QUOTE (devis) — a governed run-record, not a new authority (§6/§7)

A quote is a business object modelled exactly like the STATE-07 CRM lead: a governed **run** (content-addressed `quoteId = quote_<hash24>`) whose durable record lives in `RunRow.result` discriminated by `recordType: "quote"`.

- **Shape**: `id, tenantId, clientId, projectId?, status, createdAt, updatedAt, validUntil?, title, currency, lines[], totalMinor`. Lines: `description, quantity, unitPriceMinor, lineTotalMinor`.
- **Money (§6)**: **INTEGER MINOR UNITS** only. `lineTotal = quantity × unitPriceMinor`; `total = Σ lineTotal`; every amount guarded by `Number.isSafeInteger` (fail-closed `QUOTE_AMOUNT_OVERFLOW`). **No float, no LLM ever computes an amount.**
- **Status machine (§7)**: `DRAFT → SENT → {ACCEPTED | REJECTED | EXPIRED}`. Transitions are deterministic and backend-enforced (`isLegalQuoteTransition`); forbidden transitions are refused (`ILLEGAL_TRANSITION`). The frontend never applies a transition arbitrarily; an accepted/sent quote is **not editable as draft** (`QUOTE_NOT_EDITABLE`).

## 4. The consequential transition is governed (§11)

`SENT → ACCEPTED` is the commitment with business consequence. It reuses the existing choreography (mirrors `crm.convert_to_client`):

1. `sendQuote` (DRAFT→SENT, deterministic) opens a **PENDING** approval in the existing `ApprovalStore` (`acceptanceApprovalId`).
2. `decideQuote(APPROVED)` resolves that approval and executes a **SENSITIVE, `requiresApproval:true`, deterministic** governed tool `crm.accept_quote` through `ToolPlaneOperator.execute` (idempotency required). The handler **recomputes the money** from the durable record and refuses on `QUOTE_AMOUNT_MISMATCH`.
3. The result yields a **real `ExecutionProof`** (via the existing `deriveExecutionProof`) — `DENIED` runs `runs.fail` → `REJECTED`.

**No new approval system, no new authority, no new scope**: the tool declares capability `crm.manage` and the HTTP surface reuses the existing `crm:write` / `crm:read` scopes. `AUTHORITIES_ADDED = 0`.

## 5. CLIENT relation (§8) and PROJECT relation (§9/§10)

- **CLIENT stays the STATE-10 CRM record at stage `CLIENT`** (stable id = `leadId`). `createQuote` validates the association **fail-closed** via the tenant-bound, non-throwing `findRun` shape-read (`crm-lead` at `CLIENT`), else `CLIENT_NOT_FOUND`. **No `ClientStore`/`ClientEntityV2`/`ERPClient`.**
- **PROJECT is the existing STATE-10 project**; the quote links via `quote.clientId` + (when associated) `quote.projectId`. `associateQuoteProject` requires an **ACCEPTED** quote and validates the project via a tenant-bound shape-read (`projectIr.irType === "PROJECT"`); it then enforces **cross-client coherence** — the project's bound client must equal the quote's client, else `PROJECT_CLIENT_MISMATCH`. So "quote tenant A → project tenant B" and "quote client X → project client Y" are both impossible by construction. No automatic project creation was invented (an explicit associate to an existing, safe project is the honest capability).

## 6. The INVOICE (facture) — a minimal first commercial core (§12/§13/§14)

An invoice is derived **only** from an **ACCEPTED** quote that is **project-associated** (else `QUOTE_NOT_ACCEPTED` / `PROJECT_REQUIRED`). It is idempotent (`invoiceId = inv_<hash24>` reused if it already exists). It conserves the minor-unit total and lines, and its status is **`ISSUED`** — STATE-11 integrates **no payment system**: no `PAID`, no banking/Stripe/transfer/reconciliation (§13). Its reference is an **internal, explicitly non-fiscal** identifier (`FAC-<hash12>`), labelled *"internal reference - not a legal or fiscal number"*; **no** durable legal numbering sequence is claimed (§14). `PAYMENT_STATUS = NOT_IMPLEMENTED`.

## 7. Persistence (§15)

`POSTGRESQL = ENVIRONMENT-BLOCKED`; the demonstration runs on the deterministic **memory runtime** via `DataStorePort` (getRun/listRuns/findRun, all tenant-gated). `RunRow.result` stays `unknown`. **`COMMERCIAL_DATA_DURABILITY = NOT_PROVEN`** and this did **not** block STATE-11 (per §15).

## 8. Interface (§16–§20) — no new HTML page

The **single canonical cockpit** (`/`) was extended with two business **views** inside the one shell:

- **Quotes (Devis)** view: CREATE (client `<select>` = stable client id, line builder in minor units) / LIST / VIEW / EDIT-DRAFT / SEND / ACCEPT-REJECT / ASSOCIATE-PROJECT. An accepted quote offers only the legal actions; the acceptance decision is sent to the backend `ApprovalStore`, never applied locally.
- **Invoices (Factures)** view: LIST / VIEW only (no PAY/REFUND/RECONCILE/EXPORT).
- **Client card** now shows its real **quotes + invoices** (already joined by the backend on `GET /api/crm/clients`) — real data only.
- **Dashboard ERP panel** gained **real** commercial counters (draft / sent / accepted quotes, quotes total, invoices issued) computed only from the real read models; an empty model reads as `0`. No fictitious numbers.
- The honest `erp` HUD capability row **stays `NOT_IMPLEMENTED`** (pinned by 3 tests). All dynamic text goes through `textContent` (XSS-safe); the controller owns **no** authority.

## 9. Routes (§9 target path)

**11 added** (all `docGuard`-guarded, reusing `crm:write`/`crm:read`; declared-tenant fallback only when the edge is OFF; mutations require an actor):

```
POST   /api/quotes                     GET  /api/quotes              GET  /api/quotes/:id
PATCH  /api/quotes/:id  (edit DRAFT)   POST /api/quotes/:id/send     POST /api/quotes/:id/decide
POST   /api/quotes/:id/expire          POST /api/quotes/:id/associate-project
POST   /api/invoices  (from quoteId)   GET  /api/invoices            GET  /api/invoices/:id
```

**1 changed**: `GET /api/crm/clients` — each client is now also joined with its real `quotes[]` and `invoices[]`.

`CONTRACTS_ADDED = 0`, `EVENT_TYPES_ADDED = 0` (the standard run/tool/approval lifecycle vocabulary is reused — no `QUOTE_CREATED`-style type was introduced), `GUARDS_ADDED = 0`.

## 10. Security / tenant isolation (§24)

Behind the real edge identity: unauthenticated → `401` (`AUTH_REQUIRED`/`AUTH_INVALID`); wrong scope (read-only token writing) → `403 SCOPE_DENIED`; a token for tenant A declaring tenant B → `403 TENANT_MISMATCH`; the authenticated write binds the quote's tenant **from the token**, never the body. Tenant isolation on the memory runtime: tenant B can neither read, edit nor associate tenant A's quote, cannot use A's client, and the accepted-quote→wrong-client project is refused.

## 11. Tests (§24/§25) + Non-regression (§28)

**+18 STATE-11 tests, all green:**

- **Money unit** `tests/unit/state11-commercial-money.test.mjs` (M1–M6): `quantity × unitPriceMinor`, multi-line sums, zero-price legality, exactness on the float trap, safe-integer bound, overflow detection.
- **HTTP integration** `tests/integration/state11-erp-commercial.test.mjs` (10): **Q1** the full `client → quote → send → accept → project → invoice` cycle asserted from every side incl. the `ExecutionProof` + the client-view join; **Q2** money fail-closed; **Q3** the status machine (accept-before-send, double-send, non-draft edit refused); **Q4** invoice preconditions + idempotence; **Q5** tenant isolation; **Q6** cross-client coherence; **S1–S4** the same capability behind the real edge identity (401 / 403 SCOPE_DENIED / 403 TENANT_MISMATCH / token-bound tenant).
- **Browser demo** `tests/e2e/state11-erp-commercial-browser.test.mjs` (2): **BD11** drives the entire journey through the cockpit UI (create+2 lines → send → approve → associate project → issue invoice → invoice listed/read → client card shows quote+invoice → real dashboard counts → `erp` capability NOT flipped) with `errors == []`; **BD11b** in-browser fail-closed (a directly `PATCH`-ed accepted quote is refused `409 QUOTE_NOT_EDITABLE`).

**Non-regression**: `tsc -b` exit **0**; full suite `--test-concurrency=1` = **1390 tests / 1338 pass / 0 fail / 52 skipped** (baseline STATE-10 = 1372 / 1320 / 0 / 52; **+18 new, zero regressions**). No existing test was weakened. The two business-plane guards (14ab, F25-38) that scan raw source were respected by keeping the F25 envelope unwired and never introducing a forbidden business-plane token into the runtime.

## 12. What this is NOT (§1/§13/§14/§35)

This is a first **commercial core**, deliberately minimal. KelyOS does **NOT** yet have: durable (PostgreSQL) commercial persistence, payment/banking, accounting/ledger/VAT, legal/fiscal invoice numbering, purchasing, stock, suppliers, payroll/HR, or production. `ERP_COMMERCIAL_CORE = IMPLEMENTED / RUNTIME-PROVEN`, and **NOT** `ERP_COMPLETE` / `ACCOUNTING_READY` / `PAYMENT_READY` / `LEGALLY_COMPLIANT` / `PRODUCTION_READY`.

## 13. Next recommendation (post-observation only, §37/§39)

**STOP.** Do not auto-start accounting, payment, a second vertical, Voice, Agents or RAG. The next domain must be chosen only after observing this real result. A natural, still-minimal continuation would be to persist these same commercial run-records onto PostgreSQL once the environment is unblocked (turning `COMMERCIAL_DATA_DURABILITY` from `NOT_PROVEN` into proven) — nothing beyond that is pre-planned.

---

## Key block (§34)

```text
STATE:                    STATE-11 — ERP COMMERCIAL CORE / DEVIS -> PROJET -> FACTURATION
STATUS:                   COMPLETE
VERDICT:                  A

ERP_COMMERCIAL_CORE:      IMPLEMENTED / RUNTIME-PROVEN (NOT "ERP = COMPLETE")
QUOTE:                    RUNTIME-PROVEN — governed run-record (quote_<hash24>); integer minor-unit deterministic money; DRAFT->SENT->{ACCEPTED|REJECTED|EXPIRED}; SENT->ACCEPTED is an approval-gated governed tool (crm.accept_quote) yielding a real ExecutionProof; non-draft edit backend-refused
INVOICE:                  RUNTIME-PROVEN (first internal commercial core) — derived only from an ACCEPTED + project-associated quote; ISSUED only (never PAID); internal non-fiscal reference FAC-<hash12>; idempotent; read-only in the UI

CLIENT_RELATION:          REAL + TYPED + FAIL-CLOSED + TENANT-BOUND — quote.clientId -> the STATE-10 CRM record at stage CLIENT (stable id = leadId); no new client entity/store
PROJECT_RELATION:         REAL + TENANT-BOUND + CROSS-CLIENT-COHERENT — associateQuoteProject requires ACCEPTED + a same-tenant, same-client governed PROJECT (else PROJECT_CLIENT_MISMATCH); no automatic project creation invented

ROUTES_ADDED:             11 (POST/GET /api/quotes, GET/PATCH /api/quotes/:id, /send, /decide, /expire, /associate-project, POST/GET /api/invoices, GET /api/invoices/:id)
ROUTES_CHANGED:           1 — GET /api/crm/clients now also joins each client with its real quotes[] + invoices[]

CONTRACTS_ADDED:          0 (F25 business.ts envelope inspected and consciously NOT reused — it forbids money + transitions; commercial run-record shapes live only in services/api)
EVENT_TYPES_ADDED:        0 (standard run/tool/approval lifecycle vocabulary reused; no QUOTE_CREATED-style type)
AUTHORITIES_ADDED:        0 (reuses RunRegistry/DataStorePort/ApprovalStore/ToolPlaneOperator/ExecutionProof/docGuard; the acceptance tool reaches the plane only via operator.execute)
GUARDS_ADDED:             0 (business-plane stays unwired — 14ab + F25-38 green; PROJECT single-consumer 14af untouched)

TESTS_ADDED:              +18 (6 money unit + 10 HTTP integration incl. security + 2 browser); all green
FULL_SUITE:               1390 tests / 1338 pass / 0 fail / 52 skipped @ --test-concurrency=1

TSC:                      exit 0

BROWSER_DEMO:             PASS — full CLIENT->DEVIS->SEND->ACCEPT->PROJECT->FACTURE driven from the single cockpit UI, real ExecutionProof, client<->quote<->project<->invoice coherence, dashboard real counts, erp row NOT flipped, page errors == []
HTTP_DEMO:                PASS — Q1 full cycle from both sides + Q2 money fail-closed + Q3 status machine + Q4 invoice preconditions/idempotence + Q5 tenant isolation + Q6 cross-client coherence + S1-S4 edge identity (401/403/403/token-bound tenant)

POSTGRESQL:               ENVIRONMENT-BLOCKED — memory runtime; COMMERCIAL_DATA_DURABILITY = NOT_PROVEN (did not block STATE-11)

MONEY_MODEL:              INTEGER MINOR UNITS; lineTotal = quantity x unitPriceMinor; total = sum; Number.isSafeInteger fail-closed; NO float, NO LLM computation
PAYMENT_STATUS:           NOT_IMPLEMENTED — invoice is ISSUED only; no PAID, no banking/transfer/card/reconciliation; internal reference explicitly non-fiscal

KNOWN_LIMITATIONS:        Memory-only durability (NOT_PROVEN); no legal/fiscal numbering; no payment/accounting/VAT; one currency per quote; quote editable only as DRAFT; associate-to-existing-project only (no auto-create); `erp` HUD posture intentionally stays NOT_IMPLEMENTED
NET_PROGRESS:             KelyOS now executes its first real commercial cycle CLIENT->DEVIS->ACCEPTED->PROJET->FACTURE from one interface, on existing authorities, deterministic in money, governed on the consequential transition, tenant-isolated, and demonstrated in a real browser
NEXT_RECOMMENDATION:      STOP; choose the next domain only after observation. Minimal candidate: persist these commercial run-records onto PostgreSQL once unblocked (NOT_PROVEN -> proven)
STOP:                     TRUE — do NOT auto-start accounting / payment / purchasing / stock / HR / production / Voice / Agents / RAG / a second vertical
```

### Final answer

**YES** — the real path from a single interface proves the full `CLIENT → DEVIS → ACCEPTED → PROJET → FACTURE` cycle (browser BD11, `errors == []`; HTTP Q1; money Q2/M1–M6; tenant isolation Q5/S3; approval-gated acceptance with a real `ExecutionProof`). No data structure was presented as a proven feature, and no payment/legal/accounting capability is claimed.
