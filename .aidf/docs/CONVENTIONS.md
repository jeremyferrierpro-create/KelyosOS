---
doc: CONVENTIONS
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Development Conventions

> **Status: DRAFT → pending VALIDATED.** Reflects actual repo tooling.

## 1. Repository structure

```text
aria/                    # repo root (Kelyos)
├── src/app/             # Next.js App Router pages + api routes
├── src/components/      # desktop shell UI (apps/, os/, ui/)
├── src/lib/             # domain logic: kernel, crm, erp, catalogue,
│                        #   appconnectors, db, crypto, brainRouter…
├── src/store/           # zustand client stores (useKelyos, useOS…)
├── drizzle/             # SQL migrations + meta
├── specs/               # Spec Kit canonical specs + REGISTRE.md + CHANTIERS.md
├── .specify/            # Spec Kit templates/workflows/memory
├── .aidf/               # AIDF governance (docs, evidence, registry, framework)
├── .qoder/              # Qoder adapter skills/rules (AIDF-managed + external)
├── docs/                # audits, reports, vibecoding/aidf source
├── scripts/             # launch.ts, tooling, tests helpers
└── e2e/                 # Playwright specs
```

Rules:
- New code goes in the module that owns the concern; do not create parallel trees.
- Generated artefacts (`.next/`, `drizzle/meta` snapshots) are not hand-edited.
- `src/lib/<domain>` holds server logic; `src/app/api/<domain>` exposes it;
  `src/components/apps` renders it. Follow that triad.
- Specs are born in `specs/<NNN>-<slug>/` and registered in `specs/REGISTRE.md`
  before planning (FR-004 admission rule).

## 2. Naming

| Element | Convention | Example | Enforced by |
|---|---|---|---|
| Files | kebab-case for routes/docs, camelCase for libs | `appconnectors/route.ts`, `mcp-probe.ts` | convention |
| Directories | kebab-case domain names | `src/lib/appconnectors/` | convention |
| Types/interfaces | PascalCase | `AuthContext`, `ConnectorState` | TS convention |
| Functions/variables | camelCase | `requireScope`, `probeMcp` | TS convention |
| Tests | `*.test.ts` colocated | `approval-binding.test.ts` | vitest |
| Branches | not formalized (local-first) | — | — |

## 3. Language and framework rules

### TypeScript / JavaScript
- strict mode: check `tsconfig.json` (Next.js default strict).
- Module system: ESM, `@/` path alias to `src/`.
- Forbidden patterns: `any` without justification; secrets in code/logs;
  fabricated success states ("connected" without probe evidence).
- Error handling: honest states — errors surface named codes, never swallowed
  into fake success. Boundary validation with zod.

### Other languages
- Python only for archived/experimental scripts — none in active launch path.

## 4. API and database conventions

- Endpoint naming: `/api/<domain>[/<action>]` lowercase kebab.
- Status codes: 401 unauthenticated, 403 scope denial, 400 validation,
  503 dependency unavailable. Governance refusals logged w/ correlationId.
- Migrations: numbered `drizzle/NNNN_*.sql` via drizzle-kit; applied at launch.
- Query review: schema.test.ts enforces frozen-table invariants; pagination
  via limit/cursor on list routes.

## 5. Testing conventions

- Test levels: unit (vitest, colocated `*.test.ts`), integration (route tests),
  e2e (Playwright `e2e/`).
- Location: colocated with source under `src/`.
- Naming: `<module>.<aspect>.test.ts` or `<module>.test.ts`.
- Determinism: no network/clock dependence unless mocked.
- Required coverage: behaviour changes need tests; a test not executed is
  `NOT_PROVEN`, never `PASS` (AIDF Article I).
- Test command: `npm test` (vitest run); type gate `tsc --noEmit` (via
  `npx tsc --noEmit`).

## 6. Git conventions

- Branch model: not formalized — work happens on working tree; **no commits
  or pushes without explicit owner request** (AGENTS.md governance).
- Commit format: conventional-ish, French/English mix observed; Devin trailer
  when agent commits.
- Review: owner review; Spec Kit traceability required.
- Never commit secrets, `.env.local`, generated credentials.

## 7. Documentation conventions

- Documents carry status frontmatter (`DRAFT`, `VALIDATED`, `BLOCKED`,
  `OUTDATED`, `NOT_APPLICABLE`) — AIDF docs in `.aidf/docs/`.
- Decisions recorded in `.aidf/docs/DECISIONS.md` (ADR format) and Spec Kit
  feature folders; changes logged in `.aidf/docs/CHANGELOG.md`.
- Claims link to evidence (command output, test, file, decision).
- Spec Kit remains canonical for feature work; AIDF governs the process.

## 8. Definition of Done

A change is done when:
1. behaviour is specified (Spec Kit spec/tasks) and accepted;
2. implementation is complete and reviewed;
3. `npx tsc --noEmit` exits 0 and relevant `vitest` suites pass — commands recorded;
4. security implications reviewed (scopes, secrets, tenant isolation);
5. documentation and changelog updated;
6. evidence stored via `aidf evidence add` when a phase gate requires it;
7. Spec Kit registry (`specs/REGISTRE.md`) updated.

## 9. Tooling

| Tool | Purpose | Command | Config |
|---|---|---|---|
| TypeScript | typecheck | `npx tsc --noEmit` | tsconfig.json |
| ESLint | lint | `npm run lint` | eslint.config (next) |
| Vitest | unit/integration tests | `npm test` | vitest config |
| Playwright | e2e | `npm run e2e` / `npx playwright test` | playwright.config |
| Drizzle Kit | migrations | `npm run db:generate` / `migrate` | drizzle.config.ts |
| AIDF | governance CLI | `node .aidf/bin/aidf.mjs <cmd>` | .aidf/config.json |
| Spec Kit | specs | `/speckit.*` workflows | .specify/, specs/ |
| tsx | TS script runner | `npx tsx scripts/…` | — |
