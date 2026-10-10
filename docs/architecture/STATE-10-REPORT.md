# STATE-10 — ERP CORE / CRM–PROJECT INTEGRATION

## Report

- **STATE**: STATE-10
- **STATUS**: COMPLETE
- **VERDICT**: A — ERP CORE 0.1 implemented, tested, authenticated, tenant-safe and demonstrated from the single canonical surface.

> **FINAL QUESTION** — *"Does KelyOS now possess a real first ERP core connecting its commercial relationship to its project execution?"*
> **YES.** `CRM → CLIENT → PROJECT` is executable end to end, tested, authenticated (real governed pipeline), tenant-safe (a client id never traverses a tenant), and demonstrated from the ONE canonical cockpit over real HTTP and in a real browser. It is **ERP_CORE = IMPLEMENTED / PROVEN**, and explicitly **NOT** `ERP = COMPLETE`.

---

## 1. Mission

STATE-09 consolidated the product surface (verdict A). STATE-10 begins the real ERP product by establishing the **first transversal business flow** on top of the capabilities that already exist and are already proven — the CRM (STATE-07), PROJECT (F41) and DOCUMENT (F50) authorities — rather than rebuilding them or abstracting a "universal ERP".

The guiding rule applied throughout was **INTÉGRER AVANT D'ABSTRAIRE** (§5): no `UniversalERPManager`, no second CRM, no new domain framework. The one allowed capability was **CLIENT ↔ PROJECT INTEGRATION** (§10) — an integration, not a second independent business capability.

## 2. What a CLIENT is (minimum necessary, no new entity)

Inspection showed the CRM already represents the target object honestly: **a CLIENT is the same CRM record that reached stage `CLIENT` through the approval-gated conversion** (`crm.convert_to_client`). Its **canonical, stable identifier is the content-addressed `leadId`** (`lead_<hash24>`, already the durable `runId`), and the conversion already yields a deterministic `contractRef`.

So STATE-10 added **no Client entity, no ClientStore and no 40-field CRM** (§7). It exposes exactly the minimum read model a project association needs:

```
ClientSummary = { clientId (= leadId), tenantId, company, email, contractRef }
```

## 3. How PROJECT ↔ CLIENT is bound (typed, verifiable, hash-bound)

The relation is carried at the service layer as an explicit, stable identifier — **never a free-text client name** (§8/§15):

- `ProjectCreateInput.clientId?: string`
- `ProjectRecord.clientId?: string | null`
- `ProjectView.clientId: string | null`

Before any governance runs, the association is **validated fail-closed** against the caller's own tenant CRM records via the generic, tenant-bound `DataStorePort.findRun(tenantId, clientId)`: the referenced run must exist, be a `crm-lead`, and be at stage `CLIENT`. Anything else → `CLIENT_NOT_FOUND`. Because `findRun` is tenant-scoped and non-throwing, **a client id from another tenant simply is not found** — cross-tenant association is impossible by construction (§18).

The association is then embedded into the **existing, hash-bound `metadata.clientId`** of the PROJECT IR. This is deliberate:

- **`CONTRACTS_ADDED = 0`** — `metadata` is already part of `hashableProjectCore`, so the relation is cryptographically traceable to the project content hash without a new contract field/type.
- **Zero content-hash regression** for client-less projects: their metadata stays byte-identical (no `clientId` key is added).

## 4. DataStore (§16)

`DataStorePort` remains the only persistence abstraction. **No `ClientStore`/`CRMStore`/`ProjectStore`/`ERPStore`.** `RunRow.result` is `unknown`, so every projection reuses `findRun` / `getRun` / `listRuns` (all tenant-gated). **`DATASTORE_CHANGES = 0`.**

## 5. Governance preserved (§17–§20)

- CRM → Client conversion keeps the existing approval workflow untouched (the approval is NOT moved into PROJECT).
- The PROJECT lifecycle (requirement → governed IR → human VALIDATION → approve → materialize → artifact → ExecutionProof) is unchanged; the client association is orthogonal to it.
- **No new authority** is constructed: the association logic lives entirely inside `project-vertical.ts`, the single sanctioned PROJECT consumer (guard 14af), and reaches the tool plane only via `operator.execute`.
- **No new ExecutionProof type**: the link reuses the standard proof the PROJECT materialization already produces (§20).
- LLM and frontend are never a business authority. The cockpit owns NO authority — every client, project and relation is read back from a real HTTP response.

## 6. Interface (§11/§12/§13/§14/§24)

No new HTML page. The single STATE-09 canonical cockpit (`/`) was extended with business **views** inside the one shell (ONE APP / ONE SHELL / MULTIPLE BUSINESS VIEWS):

- **Clients** view (`clients-view`): lists the tenant's real CLIENTS (stage `CLIENT`) with their stable ids, contract refs, and the projects linked to each (§13).
- **PROJECT drive**: an optional "Associate client" control whose **value is the stable client id, never a name** (§8); the backend validates it fail-closed.
- **Project detail**: shows its resolved **Associated client** block when the project carries a `clientId` and the client resolves (§14).
- **This tenant's governed work**: the read-only PROJECT list, surfacing each project's client association.
- **Dashboard ERP panel**: **live, real counts** (Clients / Projects / Projects linked to a client) read from `/api/crm/clients` + `/api/projects` — never an invented "42 clients" (§12/§23). An empty read model reads as `0`.

The honest `erp` HUD capability row is **unchanged (`NOT_IMPLEMENTED`)** and pinned by three existing tests. Proving ERP core is a **data** read model, not a capability-state flip — the report never upgrades the server posture.

## 7. Endpoints (§9 target path)

Two read-only routes added and one existing route extended; all reuse the declared-tenant / edge-identity policy of their neighbours:

- `GET /api/projects` — the tenant's governed PROJECT list (declared tenant, tenant-gated).
- `GET /api/crm/clients` — the tenant's CLIENTS joined with their projects (`crm:read` scope when the edge is ON).
- `GET /api/projects/:id` — **extended** to resolve and attach its `client` when a `clientId` is present and resolvable.
- `POST /api/projects` — **already existed**; now accepts `clientId` (routed through the existing `spec` passthrough).

## 8. Tests (§21) + Non-regression (§28)

New STATE-10 coverage (13 tests, all green):

- **Integration** `tests/integration/state10-erp-core.test.mjs` (5): the full `LEAD → QUALIFIED → OPPORTUNITY → APPROVE → CLIENT → PROJECT → artifact + proof` traversal with the relation asserted from both sides; a client-less project stays byte-clean; **fail-closed** on an unknown id and on a non-client CRM record (`400 CLIENT_NOT_FOUND`); **tenant isolation** (B cannot associate A's client, and A's client never appears in B's list).
- **Unit** `tests/unit/state10-erp-view-model.test.mjs` (6): the pure cockpit projections never invent a client/project/relation, use stable ids as option values, degrade gracefully on absent sources, and report real counts only.
- **Browser** `tests/e2e/state10-erp-core-browser.test.mjs` (2): the ERP-core journey on the single canonical surface (create → convert → associate via the drive → approve → client shown on the project, project shown on the client, real dashboard counts, `erp` capability NOT flipped) and an in-browser fail-closed association.

Non-regression on the changed cockpit (BR15 a11y heading) was caught and fixed by renaming the added sub-heading so it no longer collides with the `/Projects/i` role query.

## 9. Environment

`POSTGRESQL = ENVIRONMENT-BLOCKED` — unchanged and expected. The demonstration runs on the deterministic **memory runtime**; durability is never claimed. The 52 PostgreSQL tests remain skipped.

## 10. What this is NOT (§26/§30)

This is **ERP CORE 0.1** — CRM + CLIENT + PROJECT and their real relation. It is deliberately small. KelyOS does **NOT** yet have: invoicing, accounting, purchasing, stock, suppliers, payroll/HR, or production. The report does **NOT** claim `ERP = COMPLETE`.

## 11. Next recommendation (post-observation only, §33)

The next ERP domain should be chosen **after observing what was actually built**, not pre-planned. A natural, still-minimal candidate would be to make the CLIENT → PROJECT relation navigable bidirectionally from the Clients view (open an existing client → create a project for it) and to persist the same projections onto PostgreSQL once the environment is unblocked. **STOP here** — do not start purchasing / invoicing / stock / a second vertical / Voice / Agents.

---

## Key block (§29)

```text
STATE-10:                 ERP CORE / CRM-PROJECT INTEGRATION
STATUS:                   COMPLETE
VERDICT:                  A
ERP_CORE_STATUS:          IMPLEMENTED / PROVEN (NOT "ERP = COMPLETE")
CRM_STATUS:               RUNTIME-PROVEN (unchanged; reused, not rebuilt)
CLIENT_STATUS:            PROVEN as the CRM record at stage CLIENT (stable id = leadId); no new entity
PROJECT_STATUS:           RUNTIME-PROVEN (unchanged lifecycle; now carries an optional client association)
CRM_PROJECT_INTEGRATION:  REAL + TYPED + HASH-BOUND (metadata.clientId) + FAIL-CLOSED + TENANT-SAFE + TESTED + DEMONSTRATED
ENDPOINTS_ADDED:          2 read routes (GET /api/projects, GET /api/crm/clients) + extended GET /api/projects/:id (client resolution); POST /api/projects now accepts clientId
CONTRACTS_ADDED:          0 (association rides the existing hash-bound PROJECT metadata channel)
EVENT_TYPES_ADDED:        0 (standard run/tool/approval lifecycle reused)
AUTHORITIES_ADDED:        0 (logic confined to project-vertical.ts + crm-vertical.ts read projections; tool plane reached only via operator.execute)
GUARDS_ADDED:             0 (reuses 14af/14ag — no new PROJECT symbol reached server.ts)
DATASTORE_CHANGES:        0 (DataStorePort only: findRun / getRun / listRuns, all tenant-gated)
AUTHORIZATION:            Preserved — CRM/DOCUMENT routes use the edge docGuard + crm/document scopes; PROJECT uses declared tenant (unchanged); CLIENT list is crm:read
TENANT_ISOLATION:         Enforced by construction — association validated via tenant-bound findRun; B can never associate A's client (tested)
EXECUTION_PROOF:          Reused — no new proof type; PROJECT materialization proof already covers the association; CRM conversion proof unchanged
BROWSER_DEMONSTRATION:    ERP-core journey proven in a real (headless Edge) browser on the single canonical "/" surface; fail-closed path also demonstrated
TESTS:                    +13 STATE-10 (5 integration + 6 unit + 2 browser); all green
REGRESSION:               tsc -b = 0; full suite --test-concurrency=1 = 1372 tests / 1320 pass / 0 fail / 52 skipped (baseline 1359/1307/0/52; +13 new, zero regressions)
POSTGRESQL:               ENVIRONMENT-BLOCKED (memory runtime; durability not claimed; 52 PG tests skipped)
NET_PROGRESS:             First transversal ERP flow LEAD->QUALIFIED->OPPORTUNITY->CLIENT->PROJECT is real, integrated, tested and demonstrated
LIMITATIONS:              Memory-only durability; CLIENT is minimal (identity + contractRef, no invoicing/VAT/address); association is one-directional per project; `erp` HUD posture intentionally NOT upgraded; ERP beyond core is out of scope
NEXT_RECOMMENDATION:      Stop. Choose the next ERP domain only after observing what was built; a minimal candidate is bidirectional client->project creation from the Clients view + PG persistence when unblocked
STOP:                     TRUE — do not auto-start a second domain
```
