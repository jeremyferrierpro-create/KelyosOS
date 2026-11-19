---
doc: PRD
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Product Requirements Document (PRD)

> **Status: DRAFT → pending VALIDATED.** Content grounded in the repository,
> specs (`specs/REGISTRE.md`) and AGENTS.md governance rules.

## 1. Product context

- Product name: **Kelyos** (`package.json` name: `kelyos`, v1.0.0) — « the AI
  operating system in your browser ».
- Problem statement: provide a local-first, governed AI work OS that executes
  real business tasks (CRM → ERP → production, documents, invoicing) through a
  kernel-enforced mission/approval pipeline, instead of a stateless chatbot.
- Target users and segments: single operator today (owner), architected for
  multi-tenant / multi-principal use (tenant isolation is a hard requirement).
- Current alternatives: generic chatbots and assistant tools without governed
  execution, tenant isolation, or business lifecycle integration.

## 2. Goals and non-goals

### Goals
- Governed autonomous task execution: proposals → explicit human consent →
  kernel-enforced execution with audit trail.
- Business lifecycle support: clients/companies, projects, mandatory Kelyos
  documents, quotations, staged invoices, payment schedules, reminders,
  prospecting, CRM search, CRM → ERP → production delivery.
- Local-first AI: Ollama-backed brain routing and local model catalogue;
  no mandatory cloud dependency for core flows.
- Extensibility via an honest MCP application connector catalogue
  (spec 059 / spec 028 phases 2-3).

### Non-goals
- A general-purpose consumer chatbot (explicitly rejected by the owner).
- The voice/conversation engine — intentionally removed; will be a dedicated,
  separately specified chantier.
- Public multi-tenant SaaS launch (tenancy exists as isolation, not as a
  commercial offering yet).

## 3. Personas and jobs to be done

| Persona | Job to be done | Pain today | Evidence |
|---|---|---|---|
| Operator (owner) | Run business missions end-to-end with AI assistance while keeping control | Chatbots execute without governance or audit | specs/REGISTRE.md, kernel approval tests |
| Future tenant principal | Access only own scoped data and capabilities | — | kernel AuthContext {tenantId, principalId, scopes} |

## 4. User journeys (summary)

1. Operator opens Kelyos → session auth → desktop shell with 14 governed apps.
2. Operator issues a business request → governed mission proposal → explicit
   approval → kernel executes tools within scopes → audit recorded.
3. Operator configures connectors/models in Settings → probes report honest
   states (integrated/connected/auth-required/unavailable/declared).

## 5. Functional requirements

| ID | Requirement | Priority | Acceptance criterion | Verification |
|---|---|---|---|---|
| FR-001 | Governed mission execution | must | No consequential action runs without recorded human approval bound to request fingerprint | kernel approval tests (`src/lib/kernel/approval*.test.ts`) |
| FR-002 | Tenant/principal isolation | must | Every governed route rejects cross-tenant access; scopes enforced server-side via `requireScope` | session-gate, approval tests |
| FR-003 | Real session auth | must | Argon2-hashed credentials, HttpOnly cookie, server-side revocation (`kernel_sessions.revoked_at`) | `src/app/api/auth/*`, `src/lib/kernel/session*` |
| FR-004 | MCP connector catalogue | must | Declared connectors with honest probe states; custom per-tenant connectors validated (https / loopback-only http, no embedded credentials), secrets encrypted at rest | `src/lib/appconnectors/`, `/api/appconnectors`, mcp-probe tests |
| FR-005 | Business apps (CRM/ERP/production/docs) | must | Entities persisted in Neon via Drizzle; UI apps wired to real APIs | `src/lib/crm`, `src/lib/erp` (via catalogue), API routes |
| FR-006 | Local AI brain routing | should | Model selection persisted per role (conversation/tools/code) and honored by `/api/brain/ollama` closed catalogue | `useOS.brainModels`, brainRouter tests |
| FR-007 | Audit trail | must | Governance decisions and refusals logged with correlation IDs | `src/lib/kernel/audit*.ts` |

## 6. Non-functional requirements

| ID | Category | Requirement | Target | Verification |
|---|---|---|---|---|
| NFR-001 | security | See `SECURITY.md` | deny-by-default | kernel tests |
| NFR-002 | reliability | Honest failure states — never report an integration as connected without probe evidence | 100% of connector states evidence-backed | mcp-probe tests |
| NFR-003 | performance | Local dev startup and page loads usable on consumer hardware | documented in launch logs | manual / launch.ts checks |
| NFR-004 | maintainability | Spec Kit is canonical: every work unit born as a feature spec registered in `specs/REGISTRE.md` | process rule | AGENTS.md |

## 7. Success metrics

| Metric | Definition | Baseline | Target | Source of truth |
|---|---|---|---|---|
| Test suite green | vitest run exit 0 | ~3868 tests | all green (known flake: image.analyze timeout) | `npm test` |
| Type safety | `tsc --noEmit` exit 0 | clean | clean | CI/manual |
| Governance refusals | unauthorized requests rejected with correlation ID | enforced | 100% | server logs |

## 8. Constraints and dependencies

- Neon PostgreSQL (remote) required for persistence; migrations via Drizzle.
- Local dev only on `127.0.0.1:3777` via `kelyos.bat` / `scripts/launch.ts`.
- No external project paths may be launched or referenced.
- No commits/pushes without explicit owner request.

## 9. Open questions

| ID | Question | Owner | Needed by | Status |
|---|---|---|---|---|
| Q-001 | Dedicated voice/conversation engine architecture | owner + agent | next chantier | open — explicitly deferred |
| Q-002 | Custom connector deletion/list UI beyond add | owner | phase 3+ | open |

## 10. Traceability

- Spec Kit feature specs: `specs/REGISTRE.md` (canonical index), e.g. spec 028/059 connectors.
- Architecture: `TRD.md`
- Security: `SECURITY.md`
- Decisions: `DECISIONS.md` (AIDF) + Spec Kit constitution (`.specify/`).

## 11. Validation record

| Field | Value |
|---|---|
| Validated by | pending — requires `aidf docs status PRD VALIDATED --by <name>` |
| Date | pending |
| Evidence reviewed | package.json, specs/REGISTRE.md, src/lib/kernel, src/app/api |
