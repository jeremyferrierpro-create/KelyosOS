# STATE-12 — ERP PRODUCTION CORE / PROJET → TRAVAIL → LIVRABLES

## Report

- **STATE**: STATE-12
- **STATUS**: COMPLETE
- **VERDICT**: A — a real first production cycle `PROJET → TRAVAIL(TODO→IN_PROGRESS→DONE) → LIVRABLE` implemented on the existing authorities, with real content-addressed work records, a deterministic backend-enforced status machine (`DONE` terminal), a fail-closed + tenant-bound project anchor, a real structured deliverable with the extended `CLIENT→PROJECT→WORK→DELIVERABLE` coherence, real per-project + dashboard counters, a real UI inside the one cockpit, all STATE-12 tests green, and zero STATE-12 regression.

> **FINAL QUESTION** — *« KelyOS possède-t-il maintenant un véritable premier cœur ERP opérationnel permettant de transformer un projet vendu en travail de production pilotable depuis son interface unique ? »*
> **YES.** The full journey is executable end to end and was demonstrated **in a real browser from the single canonical cockpit** (`LOGIN → PROJECTS → OPEN PROJECT → CREATE WORK ITEM → SEE TODO → START → SEE IN_PROGRESS → COMPLETE → SEE DONE → CREATE/VIEW DELIVERABLE → real counters`), reading every state back from real HTTP responses, with **no page errors**. It is **ERP_PRODUCTION_CORE = IMPLEMENTED / RUNTIME-PROVEN**, and explicitly **NOT** `ERP = COMPLETE`, **NOT** payment, **NOT** accounting, **NOT** a file store / DAM / CI-CD.

---

## 1. Mission (built on what is already proven, §1/§2)

STATE-10 established `CLIENT → PROJECT`; STATE-11 established the commercial cycle `CLIENT → DEVIS → ACCEPTED → PROJET → FACTURE`. STATE-12 adds the **first real production capability** on top of the proven PROJECT — turning *"the client bought the project"* into *"the project is now piloted and executable"* — by **reusing** the existing PROJECT (F41) governed record, the CRM (STATE-07) client chain, the `DataStorePort`, `RunRegistry` and the canonical cockpit — **not** by inventing a `ProductionManager`, `UniversalERPManager`, `TaskAuthority`, a second project model, a `WorkItemStore`/`DeliverableStore`, or a new persistence layer (§5/§14/§17/§36). No fictitious production data was introduced into the normal path.

## 2. Inspection-first decision (§5/§6)

`packages/contracts/src/business.ts` (F25) already ships a `PRODUCTION_ORDER` / `WORK_ITEM`-adjacent **contract envelope**, but it is a pure contract plane with **zero runtime consumers**, **no state machine** and **no persistence** — it implements nothing executable. Following the CRM-lead (STATE-07) and quote (STATE-11) precedent, a production record here is a governed **run-record** (`RunRow.result`, discriminated by `recordType: "work" | "deliverable"`), integrated into the **existing** `DataStorePort` mechanism (§17). The F25 business plane stays pure/unwired (guard 14ab stays green). The literal names `ProductionProject` / `WorkItem` / `Deliverable` were **not** introduced as new abstractions; the run-record shape (`WorkRecord` / `DeliverableRecord` in `services/api/src/production-vertical.ts`) is the minimal compatible model, and the "production project" is simply the **already-existing PROJECT** — no parallel project was created (§5/§6/§35).

## 3. The WORK ITEM — a governed run-record, not a new authority (§7)

A work item is a real unit of project work, modelled exactly like the CRM lead / quote: a governed **run** (content-addressed `workId = work_<hash24>`, derived from `tenantId + traceId + projectId + title`) whose durable record lives in `RunRow.result`.

- **Shape**: `recordType:"work", workId, tenantId, projectId, status, title, detail|null, createdAt, updatedAt`.
- **Belongs to exactly one project** (§7): `work.projectId` is bound at creation and validated **fail-closed** (§9).
- **Stable id + idempotence**: a same-request replay (same tenant+trace+project+title) resolves to the **same** `workId` and never double-creates (proven W05 / HTTP P7).
- **No `WorkItemStore`**: it is persisted only through `DataStorePort` (getRun / findRun / listRuns, all tenant-gated) + `RunRegistry` (§17).

## 4. The deterministic state machine (§8/§22)

The `WORK` status machine is `TODO → IN_PROGRESS → DONE`, with `BLOCKED` as an honest park. The single transition table `isLegalWorkTransition` is the **only** writer of a legal move:

```
TODO        → IN_PROGRESS | BLOCKED
IN_PROGRESS → DONE        | BLOCKED
BLOCKED     → IN_PROGRESS | TODO
DONE        → (terminal — no move)
```

- **`DONE → IN_PROGRESS` is NOT implicitly accepted**: it is refused `WORK_ILLEGAL_TRANSITION` (409), and the record is **not mutated** (proven W02 / HTTP P2 / browser PR-2). `TODO → DONE` (skipping), `IN_PROGRESS → TODO`, `BLOCKED → DONE` and self-moves are all refused.
- **The backend is the sole authority (§22)**: the browser view-model (`legalWorkActionsFor`) is a faithful **projection** of the same table so the UI offers only legal moves — it is **not** a second browser-only machine. A `DONE` work renders **no** action button (proven browser PR-1/PR-2).

## 5. Fail-closed PROJECT anchor + tenant isolation (§9/§10/§28)

A work / deliverable can only attach to an existing, **same-tenant** governed PROJECT. `assertProjectValid` reads the durable PROJECT record **shape** through the tenant-bound, non-throwing `findRun` (`projectId` present + `projectIr.irType === "PROJECT"`) — referencing **no** PROJECT authority symbol, so guard 14af's single-consumer pin on `project-vertical.ts` is untouched. A foreign / unknown / non-project identifier is refused `WORK_PROJECT_INVALID` (409). Because `findRun` is tenant-gated, **a bare project id can never traverse a tenant boundary** (proven A02 / HTTP P5). The `CLIENT ↔ PROJECT` chain from STATE-10/11 is fully reused, never re-implemented (§10).

## 6. The DELIVERABLE — a structured reference, not a file store (§12/§23)

A deliverable is a **structured reference** to a real result produced by the project: `recordType:"deliverable", deliverableId = deliv_<hash24>` (deterministic from `tenantId + projectId + label + kind + reference`), `projectId`, optional `workId`, `label`, `kind` (default `ARTIFACT`), `reference|null`. It is **NOT** an upload / DAM / S3 / CDN / versioning / signature / CI-CD pipeline (§23) — none was built. When it points at a work, that work must exist **in the same tenant** and belong to the **same project**, else `WORK_NOT_FOUND` / `DELIVERABLE_WORK_MISMATCH` — the extended `CLIENT → PROJECT → WORK → DELIVERABLE` coherence (§29).

## 7. Governance & approval (§13/§14/§15)

The production vertical reaches the governed plane **only** through the already-wired authorities (injected `DataStorePort` + `RunRegistry`). Simple production operations (`create work`, `transition`, `read`) stay **deterministic and are NOT approval-gated** (§15); a real deployment (a genuinely sensitive operation) is **OUT OF SCOPE** for STATE-12, so this vertical builds **no tool and no proof of its own** and adds **no new event type** (§13). It constructs **no new authority** (`AUTHORITIES_ADDED = 0`). The existing `RunRegistry` / `DataStorePort` / cockpit are the ONE authority / datastore / governance / surface (§35).

## 8. Persistence (§17/§18)

`POSTGRESQL = ENVIRONMENT-BLOCKED`; the demonstration runs on the deterministic **memory runtime** via `DataStorePort` (getRun / findRun / listRuns, all tenant-gated; `RunRow.result` stays `unknown`). **`PRODUCTION_DATA_DURABILITY = NOT_PROVEN`** and this did **not** block STATE-12 (per §18/§41 — PostgreSQL must not cause BLOCKED).

## 9. Interface (§19/§20/§21/§23/§24/§37) — no new HTML page

The production surface was **integrated into the existing Projects view** of the single canonical cockpit (`/`) — the choice that fits the existing UX, since a work belongs to exactly one project. **No `production.html` / `tasks.html` / `erp.html` was created** (§37).

- **Production region** (inside the consulted project): per-project real counters, add-work form (only backend-defined fields: title + optional detail), work list with legal transition buttons, deliverable form (label / kind / reference / optional from-work select), deliverable list.
- The `from work item` `<select>` is populated only with the project's **real** work — it never invents an option.
- **Dashboard ERP panel** gained **real** production counters (active projects / work items by status / deliverables) computed only from `/api/production/summary`; an unavailable endpoint reads as all-zero. **No static / fictitious number** (§20/§24).
- The honest `erp` HUD capability row **stays `NOT_IMPLEMENTED`** (pinned by the F36-E04 test and re-asserted in HTTP P8) — a production read model is a **data** capability, not a global posture flip (§25). All dynamic text goes through `textContent` (XSS-safe); the controller owns **no** authority.

## 10. Routes (§16) — 7 added, 0 changed

Minimal, following the PROJECT parent's convention (declared tenant + actor on mutations; tenant isolation enforced by the tenant-gated `DataStorePort`, no new scope):

```
POST /api/projects/:projectId/work-items      GET  /api/projects/:projectId/work-items
POST /api/work-items/:id/transition           GET  /api/work-items/:id
POST /api/projects/:projectId/deliverables    GET  /api/projects/:projectId/deliverables
GET  /api/production/summary
```

`CONTRACTS_ADDED = 0`, `EVENT_TYPES_ADDED = 0`, `AUTHORITIES_ADDED = 0`, `GUARDS_ADDED = 0`.

## 11. Tests (§26/§27) + Non-regression (§41)

**+33 STATE-12 tests, all green:**

- **Unit** `tests/unit/state12-production-vertical.test.mjs` (22): the pure machine table (P01–P03), the work lifecycle on a **real governed PROJECT** (W01 create→TODO→IN_PROGRESS→DONE read back; W02 `DONE→IN_PROGRESS` refused & record unchanged; W03 unknown status / missing work; W04 empty title; W05 content-addressed idempotence; W06 BLOCKED park + `BLOCKED→DONE` refused), the fail-closed project anchor + tenant isolation (A01–A04), deliverables (§29 coherence: D01 linked work, D02 default `ARTIFACT`/empty label, D03 cross-project mismatch, D04 foreign work, D05 deterministic id, D06 non-project anchor), and real tenant-gated counters (S01 aggregate, S02 all-DONE not active, S03 tenant-scoped).
- **HTTP integration** `tests/integration/state12-erp-production.test.mjs` (8): **P1** the full `project→work TODO→IN_PROGRESS→DONE→deliverable` cycle read back + real summary; **P2** illegal transition → 409, unchanged; **P3** missing/foreign anchor → 409 `WORK_PROJECT_INVALID`; **P4** empty title 400 / missing tenant 403 / missing actor 403; **P5** tenant isolation (B cannot create/read/transition/list A's work; B's summary is zero); **P6** deliverable cross-project coherence → 409; **P7** HTTP idempotence (same replay → one work); **P8** `/api/hud` `erp` stays `NOT_IMPLEMENTED`.
- **Browser demo** `tests/e2e/state12-production-browser.test.mjs` (3, Playwright on system Edge, real server, memory backend — no `page.route`, no mock): **PR-1** drives the whole journey through the actual DOM (open project → Production region → create work → `TODO` → click *Start work* → `IN_PROGRESS` → click *Mark done* → `DONE`, DONE exposes **no** action → add deliverable linked to the work → per-project counters → dashboard real counters `1 (0 / 0 / 1 / 0)`; `errors == []`. **PR-2** a directly requested `DONE→IN_PROGRESS` is refused 409 and the DONE work shows no reopen button. **PR-3** a work on a ghost project is refused 409 `WORK_PROJECT_INVALID`.

**Non-regression**: `tsc -b` exit **0**. Full suite (`node --test tests/unit tests/integration tests/e2e tests/database`) = **1423 tests / 581 suites / 1370 pass / 1 fail / 52 skipped**. Baseline STATE-11 = 1390 / 574 / 1338 / 0 / 52. The arithmetic proves **zero STATE-12 regression**: `1338 (baseline pass) + 33 (new STATE-12 pass) − 1 = 1370`. The **single** failure is `tests/integration/boot.test.mjs`, which asserts the **live Ollama** endpoint (`http://localhost:11434/api/ps`) reports **zero resident models**; a `qwen3:1.7b` model happened to be loaded in the ambient daemon at run time. This is a pre-existing **ENVIRONMENT** condition, **not** a STATE-12 code change (STATE-12 touches no model/governor/boot path), and per §41 it must **not** drive a BLOCKED verdict. Every STATE-12 test passed; the two relevant guards (14ab business-plane purity, 14af PROJECT single-consumer) stay green (architecture suite 35/35).

## 12. What this is NOT (§25/§30–§34/§39)

This is a first, deliberately **minimal** production core. KelyOS does **NOT** yet have: durable (PostgreSQL) production persistence, automatic `QUOTE LINE → WORK ITEM` generation (§11 — consciously not done), a file store / DAM / S3 / CDN / versioning / signature / CI-CD pipeline (§23), payment, accounting/ledger/VAT, HR/payroll, suppliers/purchasing/stock, or a real governed deployment. `ERP_PRODUCTION_CORE = IMPLEMENTED / RUNTIME-PROVEN`, and **NOT** `ERP = COMPLETE` / `PRODUCTION_READY` / `PAYMENT_READY` / `ACCOUNTING_READY`. No new infrastructure (no Redis / Kafka / worker / queue / ORM / GraphQL / React) was introduced (§39).

## 13. Next recommendation (post-observation only, §45)

**STOP.** Do not auto-start STATE-13, accounting, payment, purchasing, stock, suppliers, HR, Voice, Agents or RAG. The next domain must be chosen only after observing this real result. A natural, still-minimal continuation would be to persist these same production run-records onto PostgreSQL once the environment is unblocked (turning `PRODUCTION_DATA_DURABILITY` from `NOT_PROVEN` into proven) — nothing beyond that is pre-planned.

---

## Key block (§40)

```text
STATE:                    STATE-12 — ERP PRODUCTION CORE / PROJET -> TRAVAIL -> LIVRABLES
STATUS:                   COMPLETE
VERDICT:                  A

ERP_PRODUCTION_CORE:      IMPLEMENTED / RUNTIME-PROVEN (NOT "ERP = COMPLETE")

WORK_ITEM_MODEL:          governed run-record (work_<hash24>, content-addressed on tenant+trace+project+title); recordType "work"; {workId, tenantId, projectId(single), status, title, detail|null, createdAt, updatedAt}; belongs to EXACTLY ONE project; tenant-safe; idempotent (replay = one record); NO WorkItemStore

WORK_ITEM_STATE_MACHINE:  TODO -> IN_PROGRESS -> DONE, + BLOCKED. isLegalWorkTransition is the ONLY writer (backend-authoritative). DONE TERMINAL. DONE->IN_PROGRESS / TODO->DONE / IN_PROGRESS->TODO / BLOCKED->DONE / self-moves REFUSED (WORK_ILLEGAL_TRANSITION, 409, record unchanged). UI legalWorkActionsFor is a faithful PROJECTION (no second browser machine, 22); DONE renders no action

DELIVERABLE_MODEL:        structured REFERENCE (NOT a file store / DAM / S3 / CDN / versioning / signature / CI-CD) — deliv_<hash24> deterministic; {deliverableId, tenantId, projectId, workId|null, label, kind(default ARTIFACT), reference|null}; optional work link validated to the SAME project (else WORK_NOT_FOUND / DELIVERABLE_WORK_MISMATCH)

PROJECT_INTEGRATION:      REAL + FAIL-CLOSED + TENANT-BOUND — assertProjectValid reads the durable PROJECT record SHAPE via tenant-bound findRun (projectId + projectIr.irType === "PROJECT"); a foreign/unknown/non-project anchor -> WORK_PROJECT_INVALID (409). NO second project abstraction / storage. Guard 14af (single PROJECT consumer) UNTOUCHED
CLIENT_INTEGRATION:       REUSED (not rebuilt) — the STATE-10/11 CLIENT <-> PROJECT chain is kept and EXTENDED to CLIENT -> PROJECT -> WORK -> DELIVERABLE coherence (29)

ENDPOINTS_ADDED:          7 (POST/GET /api/projects/:id/work-items, POST /api/work-items/:id/transition, GET /api/work-items/:id, POST/GET /api/projects/:id/deliverables, GET /api/production/summary)
ENDPOINTS_CHANGED:        0
UI_CHANGES:               production integrated INTO the existing Projects view of the ONE cockpit (NO new HTML page) — Production region (counters + add-work + work list with legal transitions + add/view deliverable + from-work select), dashboard ERP panel gained REAL production counters, erp HUD row stays NOT_IMPLEMENTED

TESTS_ADDED:              +33 (22 unit + 8 HTTP integration incl. tenant isolation/coherence/idempotence + 3 browser); all green
FULL_SUITE:               1423 tests / 581 suites / 1370 pass / 1 fail / 52 skipped  (baseline STATE-11 = 1390 / 574 / 1338 / 0 / 52; the sole fail is boot.test live-Ollama resident-model ENVIRONMENT check, NOT a STATE-12 regression — 1338 + 33 new - 1 env = 1370)

TSC:                      exit 0

BROWSER_DEMO:             PASS — PR-1 full open-project -> create work -> TODO -> IN_PROGRESS -> DONE -> deliverable -> real per-project + dashboard counters driven from the single cockpit DOM, DONE exposes no action, errors == []; PR-2 illegal transition refused 409 + no reopen button; PR-3 ghost-project refused 409
TENANT_ISOLATION:         PROVEN — a bare project/work id can never cross a boundary (tenant-gated findRun/getRun/listRuns): B cannot create/read/transition/list A's work and B's summary is zero (unit A02/A03, HTTP P5)
CROSS_CLIENT_COHERENCE:   PROVEN — CLIENT <-> PROJECT reused (STATE-10/11); deliverable -> work -> project same-tenant + same-project enforced (unit D03/D04, HTTP P6)

AUTHORITIES_ADDED:        0 (reuses DataStorePort + RunRegistry ONLY; deterministic ops, no tool/proof/approval of its own)
CONTRACTS_ADDED:          0 (F25 business plane stays pure/unwired; production run-record shapes live only in services/api)
EVENT_TYPES_ADDED:        0 (standard run lifecycle vocabulary reused; no WORK_ITEM_* / DELIVERABLE_* type introduced)
GUARDS_ADDED:             0 (14ab business-plane purity + 14af PROJECT single-consumer stay green; architecture suite 35/35)

POSTGRESQL:               ENVIRONMENT-BLOCKED — memory runtime; DURABILITY = NOT_PROVEN (did NOT block STATE-12; per 41 PostgreSQL must not cause BLOCKED)

PAYMENT:                  NOT_IMPLEMENTED (out of scope, 31) — STATE-12 changed no money logic (30); INVOICE stays ISSUED
ACCOUNTING:               NOT_IMPLEMENTED (out of scope, 32) — no ledger/VAT/journal/period

NET_PROGRESS:             KelyOS now transforms a SOLD PROJECT into PILOTABLE PRODUCTION — real work items on a deterministic backend-enforced status machine (DONE terminal), anchored fail-closed to an existing same-tenant governed project, with structured deliverables and the extended CLIENT->PROJECT->WORK->DELIVERABLE coherence, from the ONE cockpit, on existing authorities, demonstrated in a real browser
KNOWN_LIMITATIONS:        Memory-only durability (NOT_PROVEN); no QUOTE-LINE->WORK auto-generation (11); deliverable is a reference, not a file store; no assignees/time/cost/deployment; simple ops are deterministic and NOT approval-gated; the global `erp` HUD posture intentionally stays NOT_IMPLEMENTED
NEXT_RECOMMENDATION:      STOP; choose the next domain only after observation. Minimal candidate: persist these production run-records onto PostgreSQL once unblocked (NOT_PROVEN -> proven)
STOP:                     TRUE — do NOT auto-start STATE-13 / accounting / payment / purchasing / stock / suppliers / HR / Voice / Agents / RAG
```

### Final answer

**YES** — the real path from the single cockpit proves `PROJET → TRAVAIL → (TODO→IN_PROGRESS→DONE) → LIVRABLE` with real state transitions (browser PR-1, `errors == []`; HTTP P1), a deterministic backend-authoritative machine where `DONE` is terminal and `DONE→IN_PROGRESS` is refused (unit W02 / HTTP P2 / browser PR-2), fail-closed tenant-bound project anchoring and tenant isolation (unit A02 / HTTP P5), and the extended client/project/work/deliverable coherence (unit D03 / HTTP P6). No data structure was presented as a proven feature; `ERP_PRODUCTION_CORE = IMPLEMENTED` is kept strictly distinct from `ERP = COMPLETE`; the sole full-suite failure is the ambient live-Ollama boot check, which is an environment condition and not a regression.
