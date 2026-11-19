---
doc: TRD
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Technical Requirements Document (TRD)

> **Status: DRAFT → pending VALIDATED.** Describes the architecture that
> exists today; proposed designs are marked as such.

## 1. System overview

- System purpose: governed AI work OS — web desktop shell + kernel-enforced
  mission execution + business apps + honest external connectors.
- Runtime/deployment model: Next.js 16.2.6 (App Router, Turbopack) dev server
  on `127.0.0.1:3777`, launched by `kelyos.bat` → `scripts/launch.ts`
  (env check, Neon connectivity, Drizzle migrations, corpus check, then
  `next dev`). No external sidecars are spawned.
- Repository layout: `src/app` (routes/API), `src/components` (desktop shell),
  `src/lib` (kernel, business domains, catalogue, connectors), `src/store`
  (Zustand), `drizzle/` (migrations), `specs/` (Spec Kit), `.aidf/` (AIDF
  governance), `scripts/` (launch/tooling).

## 2. Technology stack (detected vs decided)

| Layer | Technology | Version | Evidence (file) | Status |
|---|---|---|---|---|
| Language | TypeScript | ^5 | package.json, tsconfig | detected |
| Framework | Next.js App Router + React | 16.2.6 / 19.2.4 | package.json | decided |
| Database | Neon PostgreSQL + Drizzle ORM | neon serverless ^1.2 / drizzle-orm ^0.45 | package.json, drizzle.config.ts | decided |
| Auth crypto | @node-rs/argon2 | ^2.2.2 | package.json, src/lib/kernel/auth | decided |
| State (client) | Zustand | ^5.0.14 | package.json, src/store | detected |
| Validation | zod | ^4.6.7 | package.json | detected |
| Local AI | Ollama (brain router) + @mlc-ai/web-llm | ollama / ^0.2.84 | package.json, src/lib/brainRouter.ts | decided |
| Tests | Vitest + Playwright | ^4.1.7 / ^1.64.1 | package.json | decided |
| Voice engine | **none — intentionally removed** | — | specs/REGISTRE.md | decided (deferred chantier) |

## 3. Architecture

```text
Browser (desktop shell, 14 apps)
  │  same-origin fetch, session cookie
  ▼
Next.js route handlers (src/app/api/*)
  │  requireScope / session gate / governance refusals (correlationId)
  ▼
src/lib/kernel  ── auth, sessions, approvals, audit, missions, credentials
src/lib/<domain> ── crm, erp, production, mail, calendar, rag, memory, ...
src/lib/catalogue ── engines registry (honest statuses, DEPRECATED allowed)
src/lib/appconnectors ── MCP connector catalogue + mcp-probe (HTTP/stdio)
  │
  ▼
Neon PostgreSQL (Drizzle schema src/lib/db/schema.ts, drizzle/*.sql)
Local AI: Ollama HTTP (model catalogue closed, validated server-side)
```

### Components and responsibilities

| Component | Responsibility | Owns data? | Interfaces | Source path |
|---|---|---|---|---|
| Kernel | auth, sessions, approvals, audit, missions, credentials | yes (kernel_* tables) | internal lib + API routes | src/lib/kernel |
| API routes | HTTP surface, scope enforcement, governance logging | no | HTTP | src/app/api |
| Desktop shell | windowing, apps, dock, settings UI | client state | React | src/components, src/app |
| Stores | client state (zustand), brain model prefs | localStorage persist | React hooks | src/store |
| App connectors | MCP catalogue, probes, custom tenant config | encrypted settings | HTTP + stdio probe | src/lib/appconnectors |
| DB layer | schema, queries, migrations | Neon | drizzle-orm | src/lib/db, drizzle |

## 4. Data architecture

- Primary data stores: Neon PostgreSQL via `@neondatabase/serverless`;
  schema in `src/lib/db/schema.ts`; migrations `drizzle/*.sql` applied by
  `scripts/launch.ts` at startup (drizzle-kit migrate).
- Ownership and boundaries: tenant-scoped rows; kernel tables (`kernel_sessions`,
  approvals, audit) owned by kernel; business domains own their tables.
- Migrations strategy: numbered SQL files, applied on launch; frozen-table
  invariants tested in `schema.test.ts`.
- Retention and deletion: logout revokes sessions (never deletes);
  retention policy per-domain — not yet formally specified.

## 5. Interfaces and contracts

| Interface | Type | Producer | Consumer | Contract location | Versioning |
|---|---|---|---|---|---|
| `/api/*` route handlers | HTTP | src/app/api | browser client | route.ts + tests | implicit (internal) |
| `/api/brain/ollama` | HTTP SSE/JSON | brainRouter | useOS think() | closed model catalogue | n/a |
| `/api/appconnectors` (+`/custom`) | HTTP | appconnectors routes | Settings UI | mcp-probe contract | n/a |
| MCP probe | JSON-RPC `initialize` | external servers | mcp-probe.ts | MCP spec | n/a |
| Drizzle schema | DB | src/lib/db/schema.ts | all domains | schema.ts | migrations |

## 6. Cross-cutting concerns

- Configuration: `.env.local` (injected by launch), `src/lib/env.ts`;
  DATABASE_URL required.
- Logging/observability: governance refusals logged with correlationId;
  `[governance] refus route=… code=…` pattern; Next.js request logs.
- Error handling: honest failure states; API errors surface to UI, never
  silently degrade to fake success.
- Build/release: `npm run build` (Next), `kelyos.bat` for dev; no CI pipeline
  configured yet.
- i18n: French-first UI; no formal i18n framework.

## 7. Technical risks

| ID | Risk | Impact | Likelihood | Mitigation | Owner | Status |
|---|---|---|---|---|---|---|
| R-001 | Neon remote DB required — no offline mode | med | certain (by design) | local-first AI still works; document | owner | accepted |
| R-002 | Large refactors corrupt shared store files | high | med | Spec Kit + tests + tsc gate before done | agent | open |
| R-003 | Legacy voice removal left dead persisted state | low | low | cleaned in useOS; residual fields audited | agent | mitigated |
| R-004 | No CI — regressions caught only locally | med | med | run vitest+tsc before each deliverable | agent | open |

## 8. Architecture decisions

See `DECISIONS.md` (AIDF) and Spec Kit constitution (`.specify/`). Key standing
decisions: Spec Kit is canonical truth; governance constraints (atomic
transitions, no auto-relaunch, tenant isolation, no secrets in logs) are
supreme; voice engine deferred to dedicated chantier.

## 9. Validation record

| Field | Value |
|---|---|
| Validated by | pending — requires `aidf docs status TRD VALIDATED --by <name>` |
| Date | pending |
| Evidence reviewed | package.json, scripts/launch.ts, src/lib/kernel, src/lib/db, drizzle/, src/app/api |
