---
doc: BACKEND
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Backend Specification

> **Status: DRAFT → pending VALIDATED.** Contracts extracted from real code.

## 1. Services and boundaries

| Service | Responsibility | Owns data | Depends on | Source path |
|---|---|---|---|---|
| Kernel | auth, sessions, approvals, audit, missions, credentials, secrets | kernel_* tables | Neon DB | src/lib/kernel |
| Domain services | CRM, ERP, production, mail, calendar, memory, rag, search, notifications | domain tables | kernel auth context, Neon | src/lib/<domain> |
| API layer | HTTP routes, scope enforcement, governance logging | none | kernel + domains | src/app/api |
| Brain router | local LLM routing (Ollama), closed model catalogue | none | Ollama HTTP | src/lib/brainRouter.ts |
| App connectors | MCP catalogue, probes (HTTP/stdio), custom tenant config | encrypted settings | kernel secrets, child_process | src/lib/appconnectors |
| Catalogue | engines registry with honest statuses | none (code) | — | src/lib/catalogue |
| Persistence | Neon connection, schema, migrations | all tables | drizzle-orm | src/lib/db, drizzle/ |

## 2. API contracts

| ID | Method | Path | Auth | Request | Response | Errors | Status |
|---|---|---|---|---|---|---|---|
| API-001 | POST | /api/auth/login | none | credentials | session cookie | 401 non-enumerating | existing |
| API-002 | POST | /api/auth/logout | session | — | revoked session | 401 | existing |
| API-003 | GET | /api/session | partial | — | session state | — | existing |
| API-004 | GET/POST | /api/missions | scope | mission payload | mission state | 401/403 | existing |
| API-005 | GET | /api/artifacts | scope | query | artifact list | 401/403 | existing |
| API-006 | GET | /api/appconnectors | connector:read | — | connector states | 401/403 | existing |
| API-007 | POST | /api/appconnectors/custom | settings:write | {name,url,token?} | created connector | 400/401/403 | existing |
| API-008 | POST | /api/brain/ollama | session | {prompt,model?} | completion/stream | 400 invalid model | existing |

Representative families also exist under `/api/crm`, `/api/erp`, `/api/mail`,
`/api/calendar`, `/api/production`, `/api/rag`, `/api/memory`, `/api/search`,
`/api/notifications`, `/api/projects`, `/api/company`, `/api/planner`,
`/api/atelier`, `/api/cockpit`, `/api/settings`, `/api/storage`, `/api/image`,
`/api/weather`, `/api/cognitive`, `/api/connectors`, `/api/runtime`.

### Contract rules

- Validation at the boundary: zod schemas + domain validators; closed catalogues
  for enums (e.g. brain models).
- Error envelope: route-specific JSON errors; governance refusals logged with
  `[governance] refus route=… code=… correlationId=…`.
- Idempotency: mission approval bound to fingerprint — replay mismatch rejected.
- Pagination: `?limit=`/`?cursor` patterns on list routes (e.g. missions,
  artifacts, crmClient.pagination tests).
- Versioning: internal API, no formal versioning; breaking changes gated by
  Spec Kit + tests.

## 3. Data model

Primary stores (Neon PostgreSQL, Drizzle):

| Entity | Key fields | Constraints | Owner | Migration |
|---|---|---|---|---|
| kernel_sessions | token hash, principal, tenant, revoked_at | revocation flag | kernel | 0012_real_auth_us1.sql |
| kernel approvals/missions | fingerprint, scopes, status, audit | atomic transitions | kernel | 0002–0011 |
| rag_chunks | embeddings, source refs | pgvector verified | rag | 0013_rag_chunks.sql |
| domain entities (crm/erp/production/…) | tenant-scoped rows | per-domain invariants | domain libs | drizzle/*.sql |

### Data rules

- Transactions: mission transitions designed atomic (governance rule).
- Deletion/retention: logout revokes, never deletes (US2/FR-009).
- Indexing: schema tests enforce frozen-table invariants.
- Sensitive fields: secrets encrypted via `encryptSecret`; never serialized
  to clients (see SECURITY.md).

## 4. Business logic

| Rule ID | Rule | Inputs | Outputs | Failure behaviour | Test |
|---|---|---|---|---|---|
| BR-001 | Approval grants no scope widening | approval + principal scopes | execution allowed/denied | 403 via requireScope | approval-binding.test.ts |
| BR-002 | Connector probe honesty | probe result | connected/auth-required/unavailable/declared | never fake success | mcp-probe tests |
| BR-003 | Custom connector URL policy | url | accept/reject | 400 named error | appconnectors route tests |
| BR-004 | Brain model closed catalogue | requested model | routed/400 | invalid → 400 | brainRouter/useOS.brain tests |

## 5. Background jobs and integrations

| Job / integration | Trigger | Retry policy | Idempotent | Owner | Evidence |
|---|---|---|---|---|---|
| MCP stdio probe | GET /api/appconnectors | none (bounded 5 s, child killed) | yes | appconnectors | mcp-probe.ts |
| MCP HTTP probe | GET /api/appconnectors | none | yes | appconnectors | mcp-probe.ts |
| Ollama inference | API call | client-side | n/a | brainRouter | route tests |
| Neon migrations | launch.ts startup | drizzle-kit migrate | yes | launch | launch logs |

No cron/queue infrastructure exists today — jobs are request-scoped.

## 6. Observability

- Logs: Next.js request logs + `[governance]` refusal lines + launch.ts steps.
- Metrics: none formal.
- Traces: correlationId on governance events.
- Alerts: none (local deployment).

## 7. Validation record

| Field | Value |
|---|---|
| Validated by | pending — requires `aidf docs status BACKEND VALIDATED --by <name>` |
| Date | pending |
| Contract tests | vitest suites under src/lib/kernel, appconnectors, brainRouter, api tests |
