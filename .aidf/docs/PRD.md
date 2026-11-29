---
doc: PRD
status: VALIDATED
version: 0.3.0
source: kelyos-repo-audit + audit-remediation-2026-11-29
updated: 2026-11-29
validated_by: jerem
---

# Product Requirements Document (PRD)

> **Status: DRAFT — refreshed 2026-11-29, pending human re-validation.**
> Content grounded in the repository, specs (`specs/REGISTRE.md`, 63 features)
> and AGENTS.md governance rules.

## 1. Product context

- Product name: **Kelyos** (`package.json` name: `kelyos`, v1.0.0) — « the AI
  operating system in your browser », cockpit gouverné + kernel d'exécution
  de missions pour un AGI de développement web.
- Problem statement: provide a local-first, governed AI work OS that executes
  real business tasks (CRM → ERP → production, documents, invoicing) through a
  kernel-enforced mission/approval pipeline, and delivers complete web projects
  (brief → CDC → code → docs → PDF → ZIP, spec 069), instead of a stateless
  chatbot.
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
- Local-first AI: Ollama-backed brain routing (3-level: Ollama → OpenRouter →
  simulation) and local model catalogue; no mandatory cloud dependency for
  core flows.
- Web project atelier (spec 069): governed pipeline from client brief to
  deliverable site + documentation + PDF + ZIP.
- Governed mail (Gmail) with sanitized HTML rendering (DOMPurify).
- Embedded AIDF governance harness (`/api/aidf/*`, `src/lib/aidf/`): real
  document/gate/skill inspection of product workspaces behind dedicated
  scopes (`aidf:read`, `aidf:write`) and the #09 approval portal.
- Extensibility via an honest MCP application connector catalogue
  (spec 059 / spec 028 phases 2-3).

### Non-goals
- A general-purpose consumer chatbot (explicitly rejected by the owner).
- A standalone voice product — the legacy voice stack was removed (ADR-002)
  and is being rebuilt as governed chantiers (specs 067, 070–072), not as a
  conversational chatbot.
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
4. Operator launches the web atelier (spec 069): brief → generated site →
   CDC/docs → PDF → ZIP delivery, each step governed and evidenced.
5. Operator (or agent) inspects AIDF governance state of a product workspace
   via `/api/aidf/*` → documents, gates and skills returned; writes go through
   the #09 approval portal.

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
| FR-008 | AIDF governance harness | must | Read AIDF docs/gates/skills of workspaces; writes only via #09 approval; scopes `aidf:read`/`aidf:write` | `src/lib/aidf/`, `src/app/api/aidf/`, aidf harness tests |
| FR-009 | Web project atelier | must | Brief → site → docs → PDF → ZIP pipeline with per-step evidence (spec 069, sc-001..006) | `src/lib/atelier/`, `/api/atelier/`, e2e |
| FR-010 | Governed mail | should | Gmail accounts, sanitized HTML body rendering, reply drafts behind approval | `src/lib/mail/`, `Mail.tsx`, `sanitize-html.ts` |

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
| Test suite green | vitest run exit 0 | ~3868 tests | 4056 passed / 22 skipped / 0 failed (2026-11-29) | `npm test`, aidf ops pipeline |
| Type safety | `tsc --noEmit` exit 0 | clean | clean | CI/manual |
| Governance refusals | unauthorized requests rejected with correlation ID | enforced | 100% | server logs |
| Supply chain | `npm audit --audit-level=high` in ops pipeline | no gate | 0 high/critical; 4 moderate residual (esbuild via drizzle-kit) | `.aidf/workflows/pipeline.yaml` |

## 8. Constraints and dependencies

- Neon PostgreSQL (remote) required for persistence; migrations via Drizzle.
- Local dev only on `127.0.0.1:3777` via `kelyos.bat` / `scripts/launch.ts`.
- No external project paths may be launched or referenced.
- No commits/pushes without explicit owner request.

## 9. Open questions

| ID | Question | Owner | Needed by | Status |
|---|---|---|---|---|
| Q-001 | Voice reconstruction scope (specs 067, 070–072 vs legacy ADR-002) | owner | active chantiers | open — in progress |
| Q-002 | Custom connector deletion/list UI beyond add | owner | phase 3+ | open |
| Q-003 | AIDF authenticated approvals — framework 0.4.2 cannot produce `authenticated:true`; upstream feature needed | owner + framework-aidf | next framework release | open |

## 10. Traceability

- Spec Kit feature specs: `specs/REGISTRE.md` (canonical index), e.g. spec 028/059 connectors.
- Architecture: `TRD.md`
- Security: `SECURITY.md`
- Decisions: `DECISIONS.md` (AIDF) + Spec Kit constitution (`.specify/`).

## 11. Validation record

| Field | Value |
|---|---|
| Validated by | jerem — 2026-11-13 (v0.2.0) ; **re-validation pending** after 2026-11-29 refresh |
| Date | 2026-11-29 (content refresh) |
| Evidence reviewed | package.json, specs/REGISTRE.md, src/lib/kernel, src/app/api, src/lib/aidf, src/lib/atelier, vitest run 4056/0 |
