---
doc: TRD
status: VALIDATED
version: 0.3.0
source: kelyos-repo-audit + audit-remediation-2026-11-29
updated: 2026-11-29
validated_by: jerem
---

# Technical Requirements Document (TRD)

> **Status: DRAFT — refreshed 2026-11-29, pending human re-validation.**
> Describes the architecture that exists today; proposed designs are marked
> as such.

## 1. System overview

- System purpose: governed AI work OS — web desktop shell + kernel-enforced
  mission execution + business apps + honest external connectors.
- Runtime/deployment model: Next.js 16.4.6 (App Router; `next dev` Turbopack,
  `next build --webpack` for proven builds — Turbopack build needs ~4.4 GB
  contiguous memory, webpack is the CI/proof path) dev server on
  `127.0.0.1:3777`, launched by `kelyos.bat` → `scripts/launch.ts`
  (env check, Neon connectivity, Drizzle migrations, corpus check, then
  `next dev`). No external sidecars are spawned for the core app.
- Governance layer: **framework-aidf 0.4.2** under `.aidf/` (docs, gates,
  evidence chain, ops pipeline `.aidf/workflows/pipeline.yaml`) + Spec Kit
  (`.specify/`, `specs/` = canonical WHAT).
- Repository layout: `src/app` (routes/API), `src/components` (desktop shell),
  `src/lib` (kernel, business domains, catalogue, connectors), `src/store`
  (Zustand), `drizzle/` (migrations), `specs/` (Spec Kit), `.aidf/` (AIDF
  governance), `scripts/` (launch/tooling).

## 2. Technology stack (detected vs decided)

| Layer | Technology | Version | Evidence (file) | Status |
|---|---|---|---|---|
| Language | TypeScript | ^5 | package.json, tsconfig | detected |
| Framework | Next.js App Router + React | 16.4.6 / 19.2.4 | package.json | decided |
| Governance | framework-aidf | 0.4.2 | `.aidf/manifest.json` | decided (ADR-005) |
| Database | Neon PostgreSQL + Drizzle ORM | neon serverless ^1.2 / drizzle-orm ^0.45 | package.json, drizzle.config.ts | decided |
| Auth crypto | @node-rs/argon2 | ^2.2.2 | package.json, src/lib/kernel/auth | decided |
| State (client) | Zustand | ^5.0.14 | package.json, src/store | detected |
| Validation | zod | ^4.6.7 | package.json | detected |
| Local AI | Ollama (brain router) + @mlc-ai/web-llm | ollama / ^0.2.84 | package.json, src/lib/brainRouter.ts | decided |
| Tests | Vitest + Playwright | ^4.1.12 / ^1.64.1 | package.json | decided |
| HTML sanitize | DOMPurify | 3.4.18 | package.json, `src/lib/mail/sanitize-html.ts` | decided (ADR-002 follow-up, Phase C) |
| Voice engine | reconstruction chantiers (specs 067, 070–072) | — | specs/REGISTRE.md | in progress |

## 3. Architecture

```text
Browser (desktop shell, 14 apps)
  │  same-origin fetch, session cookie
  ▼
Next.js route handlers (src/app/api/*)
  │  requireScope / session gate / governance refusals (correlationId)
  ▼
src/lib/kernel  ── auth, sessions, approvals, audit, missions, credentials
src/lib/<domain> ── crm, erp, production, mail, calendar, rag, memory, atelier...
src/lib/catalogue ── engines registry (honest statuses, DEPRECATED allowed)
src/lib/appconnectors ── MCP connector catalogue + mcp-probe (HTTP/stdio)
src/lib/aidf    ── harnais AIDF embarqué (docs/gates/skills des workspaces)
.aidf/           ── framework-aidf 0.4.2 : gouvernance du COMMENT (phases,
                  gates, evidence hash-chain, ops pipeline, skills)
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
| AIDF harness | read AIDF docs/gates/skills of product workspaces; writes via #09 approval | bounded 256 Kio reads | HTTP `/api/aidf/*` | src/lib/aidf, src/app/api/aidf |
| AIDF framework | governance engine (phases, gates, evidence, ops) | `.aidf/` state | CLI `node .aidf/bin/aidf.mjs` | .aidf/framework (framework-aidf 0.4.2) |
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
| `/api/aidf/*` | HTTP | src/app/api/aidf | cockpit / agents | route.ts + tests; scopes `aidf:read`/`aidf:write` | implicit (internal) |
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
- Build/release: `npm run build` (webpack proven; Turbopack OOM below ~4.4 GB
  free RAM), `kelyos.bat` for dev; **ops pipeline** `.aidf/workflows/pipeline.yaml`
  runs security-audit → lint → vitest → build via `aidf ops run --allow-exec`
  (added 2026-11-29, all 4 steps PASS). No external CI yet.
- i18n: French-first UI; no formal i18n framework.
- Lint gate: `eslint .` = 0 errors / ~234 warnings (vendored dirs ignored in
  `eslint.config.mjs`).

## 7. Technical risks

| ID | Risk | Impact | Likelihood | Mitigation | Owner | Status |
|---|---|---|---|---|---|---|
| R-001 | Neon remote DB required — no offline mode | med | certain (by design) | local-first AI still works; document | owner | accepted |
| R-002 | Large refactors corrupt shared store files | high | med | Spec Kit + tests + tsc gate before done | agent | open |
| R-003 | Legacy voice removal left dead persisted state | low | low | cleaned in useOS; residual fields audited | agent | mitigated |
| R-004 | No external CI — regressions caught by local gates (vitest+tsc+eslint+ops pipeline) | med | med | aidf ops pipeline added 2026-11-29; still no hosted CI | agent | mitigated |
| R-005 | Turbopack build OOM on memory-constrained machines | med | certain on this host | `next build --webpack` is the proven path; document | agent | accepted |

## 8. Architecture decisions

See `DECISIONS.md` (AIDF) and Spec Kit constitution (`.specify/`). Key standing
decisions: Spec Kit is canonical truth; governance constraints (atomic
transitions, no auto-relaunch, tenant isolation, no secrets in logs) are
supreme; voice engine deferred to dedicated chantier.

## 9. Validation record

| Field | Value |
|---|---|
| Validated by | jerem — 2026-11-13 (v0.2.0) ; **re-validation pending** after 2026-11-29 refresh |
| Date | 2026-11-29 (content refresh) |
| Evidence reviewed | package.json, scripts/launch.ts, src/lib/kernel, src/lib/db, drizzle/, src/app/api, .aidf/, .aidf/workflows/pipeline.yaml, aidf ops run report |
