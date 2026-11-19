---
doc: DECISIONS
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Decision Log

Architecture, security and product decisions are recorded here. A decision is
never deleted; it is superseded.

## Decision template

```markdown
## ADR-000 — Title

- Status: proposed | accepted | superseded | rejected | BLOCKED
- Date: YYYY-MM-DD
- Deciders: names/roles
- Related: PRD FR-xxx, TRD section, SECURITY T-xxx, Spec Kit feature

### Context
What is the real situation and constraint? What evidence supports it?

### Options considered
1. Option A — pros / cons
2. Option B — pros / cons

### Decision
What was decided, precisely.

### Consequences
Positive, negative, follow-up work, migration impact.

### Evidence
Commands, links, reviews, approvals.
```

## ADR-001 — Adopt AIDF as the development governance layer

- Status: accepted (installed)
- Date: 2026-11-13
- Deciders: jerem (owner), Devin (agent)

### Context
AI-assisted changes need explicit context, reproducible controls and evidence.
The project already has its own architecture and interface (Spec Kit canonical).

### Decision
AIDF installed as governance layer under `.aidf/` (adapter: qoder). It does not
impose an application architecture and does not replace Spec Kit, which remains
the canonical specification system.

### Consequences
- Documents and gates become part of the delivery process.
- Team must keep document statuses honest and record evidence.
- AIDF updates are explicit and conflict-aware.

### Evidence
`.aidf/manifest.json`, `.aidf/config.json`, install report
(created=131, updated=1, conflicts=0).

## ADR-002 — Remove legacy voice/chatbot/agent-dialogue system entirely

- Status: accepted
- Date: 2026-11-13
- Deciders: jerem (owner)

### Context
Legacy voice stack (Speaches/Pocket/Signature/OS2 sidecars, voice API routes,
Assistant/Agents UI, specs 057-058) was nonfunctional, launched external
project terminals, and conflicted with the target architecture.

### Decision
Delete all of it: `src/lib/voice/`, `src/app/api/voice/`, voice UI components,
sidecar launchers, vendor/os2, specs 057/058. `voice-engine` catalogue entry
kept as DEPRECATED. New dedicated voice/conversation engine deferred to a
separately specified chantier.

### Consequences
- Clean base; no cross-project terminal launches.
- Voice capability absent until new chantier — accepted by owner.
- Persisted `voice*` client state removed from useOS.

### Evidence
`tsc --noEmit` exit 0; vitest suites green; specs/REGISTRE.md update.

## ADR-003 — MCP application connector catalogue with honest probe states

- Status: accepted
- Date: 2026-11-13
- Deciders: jerem (owner)
- Related: PRD FR-004, SECURITY T-004/T-006, spec 059

### Context
Adapted from Jarvis audit: users need addable application connectors. Honest
states required — never claim connected without evidence.

### Decision
`src/lib/appconnectors/` catalogue (14 connectors) + `mcp-probe.ts` (HTTP and
stdio JSON-RPC `initialize`, 5 s timeout, child cleanup, `--no-install`),
`/api/appconnectors` + `/custom` routes, Settings UI with add-custom form.
States: integrated/connected/auth-required/unavailable/declared.

### Consequences
- Custom connectors validated (https / loopback http, no embedded creds),
  secrets encrypted at rest, tenant-namespaced.
- Stdio probes bounded; heavy external commands stay `declared`.

### Evidence
mcp-probe tests, route tests, AppConnectorsSection UI.

## ADR-004 — Integrate UI/UX Pro Max design skills for interface quality

- Status: accepted
- Date: 2026-11-13
- Deciders: jerem (owner)
- Related: UI-UX.md, PRD goals

### Context
Owner requested world-class interface design capability. Repo
`nextlevelbuilder/ui-ux-pro-max-skill` (MIT) provides 7 Claude-format skills:
ui-ux-pro-max (80 styles, 192 palettes, 74 font pairings, 120 UX rules,
searchable via Python), ui-styling, design-system, design, brand, slides,
banner-design.

### Options considered
1. Install all 7 skills into `.qoder/skills/` — full coverage, ~10 MB, MIT.
2. Install only ui-ux-pro-max — smaller but loses brand/slides/banner coverage.

### Decision
Option 1: all 7 copied to `.qoder/skills/` (AIDF-external, status AVAILABLE).
Adaptations: `${CLAUDE_PLUGIN_ROOT}` rewritten to repo-relative paths;
`activation-map.yaml` (framework copy — the one `aidf context` actually reads)
extended with byKeyword rules for ui/design/brand/slide/banner domains;
`context.maxSkills` raised 5→8; provenance recorded in `sources.yaml`.

### Consequences
- Design tasks auto-select the right skill via `aidf context`.
- search.py requires Python 3.x (present: Python314).
- Framework copy of activation-map.yaml is managed — re-apply on `aidf update`
  or move rules to project registry if AIDF adds project-level override.

### Evidence
`aidf skills list` → 42 AVAILABLE/0 BLOCKED; `aidf context --task "design…"`
selects ui-ux-pro-max/ui-styling/design-system; search.py smoke test PASS;
commit 6ae86f61f520d6ca229d2f40e070410638c908c5.
