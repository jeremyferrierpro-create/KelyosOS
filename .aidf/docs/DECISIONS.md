---
doc: DECISIONS
status: VALIDATED
version: 0.3.0
source: kelyos-repo-audit + audit-remediation-2026-11-29
updated: 2026-11-29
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

## ADR-005 — Upgrade framework-aidf 0.1.0 → 0.4.2 and wire the ops pipeline

- Status: accepted
- Date: 2026-11-29
- Deciders: jerem (owner), Devin (agent)
- Related: TRD, SECURITY §5, audit report 2026-11-29

### Context
Deep audit found AIDF installed at 0.1.0 with 61 uncommitted `.aidf/` files,
no `pipeline.yaml`, `securityAudit: null`, and release gates NOT_PROVEN.
npm `aidf@0.7.1` is a *different product* — the correct package is
`framework-aidf` (0.4.2 published 2026-11-28).

### Options considered
1. Stay on 0.1.0 — keeps stale framework, gates remain cosmetic.
2. Upgrade to framework-aidf 0.4.2 + configure commands + ops pipeline —
   real gates (security-audit, lint, test, build) executable via
   `aidf ops run --allow-exec`.

### Decision
Option 2. framework-aidf bumped to 0.4.2 (already latest), `securityAudit`
configured (`cmd.exe /c npm audit --audit-level=moderate` — `spawn npm`
fails ENOENT on Windows), `.aidf/workflows/pipeline.yaml` created with steps
security-audit → lint → test → build. Ops run 2026-11-29: **4/4 PASS**.

### Consequences
- Supply-chain gate is now executable and recurring.
- `next` upgraded 16.2.6 → 16.4.6 (critical Windows RCE fix); webpack build
  is the proven build path (Turbopack OOMs under ~4.4 GB free RAM).
- ESLint debt surfaced and fixed: 56 errors → 0 (vendored dirs ignored,
  real errors repaired).

### Evidence
Commits `70be912`, `4f57e38`, `7d9dc9f` ; `.aidf/reports/OPS-2026-11-29-*.md` ;
evidence `verification-96a761e0`, `gate-run-56c4c228`.

## ADR-006 — AIDF deep engines (requirements/artefacts/traceability) stay NOT_APPLICABLE by design

- Status: accepted
- Date: 2026-11-29
- Deciders: jerem (owner), Devin (agent)
- Related: PRD traceability, Article VIII (proportionality)

### Context
Audit found `aidf requirements` = 0 requirements, `aidf artefacts` = 1 DRAFT
threat model, `aidf traceability` = 0 % coverage — the L1–L3 engines are
installed but unused while Spec Kit already carries FRs and per-feature
traceability.

### Options considered
1. Adopt AIDF requirements/traceability — duplicates Spec Kit's canonical
   FR/traceability role (second source of truth, constitution risk).
2. Keep engines available but unused; revisit only if Spec Kit gaps appear.

### Decision
Option 2: Spec Kit remains the single source of truth for WHAT and
requirement traceability. AIDF engines remain installed for optional use;
no dual bookkeeping. Revisit trigger: a Spec Kit gap that AIDF engines fill
without duplication.

### Consequences
- No duplicated registries; proportionality preserved.
- `aidf traceability`/`requirements` outputs stay empty — documented, not a
  defect.

### Evidence
`aidf requirements` / `aidf artefacts` / `aidf traceability` outputs
(2026-11-29 audit); AGENTS.md Spec Kit supremacy rule.

## ADR-007 — Keep qoder adapter; Devin consumes AIDF via skill + CLI

- Status: accepted
- Date: 2026-11-29
- Deciders: jerem (owner), Devin (agent)

### Context
`aidf doctor` WARNs: adapter=qoder, runtime rules (`aidf-00-core`,
`aidf-10-security`) can never activate under Devin. Actual agent is Devin.

### Options considered
1. Contribute a `devin` adapter upstream to framework-aidf — correct long-term,
   requires upstream PR.
2. Document the bridge: `.devin/skills/aidf` skill + `aidf context` CLI
   selection already delivers documents/skills to Devin sessions.

### Decision
Option 2 now + upstream adapter as follow-up (Phase E candidate). The
`.devin/skills/aidf/SKILL.md` always-on rule + `aidf context --task` output
constitute the effective Devin-side governance path; Qoder warnings are
accepted as adapter mismatch, not a functional gap for this host.

### Consequences
- Governance depends on agent compliance with the skill — weaker than native
  rules; mitigated by evidence/gates being CLI-verifiable regardless of agent.
- Upstream `devin` adapter: **contribution package prepared 2026-11-29** at
  `contrib/aidf-adapter-devin/` (`devin.mjs` + `PATCHES.md` + `PR.md`) —
  no public upstream repo could be identified for `framework-aidf`
  (npm-only distribution), so the patch is ready to apply wherever the
  framework source lives.

### Evidence
`aidf doctor` WARN runtime-skill-discovery/runtime-rule-activation;
`.devin/skills/aidf/SKILL.md`; context selection verified 2026-11-29;
`contrib/aidf-adapter-devin/` (syntax-checked `devin.mjs`).

## ADR-008 — Accept declared-only AIDF approvals pending upstream auth mechanism

- Status: accepted (risk accepted)
- Date: 2026-11-29
- Deciders: jerem (owner), Devin (agent)
- Related: SECURITY T-010, RR-004

### Context
`security.requireAuthenticatedApproval` exists in framework-aidf 0.4.2 but
**no code path can produce `authenticated:true`** — `evidence add --human`
always records `method:'declared'`. Enabling the flag would make every
human-approval gate permanently NOT_PROVEN.

### Options considered
1. Enable `requireAuthenticatedApproval=true` — bricks all approval gates.
2. Keep `false`, document limitation, request upstream signing mechanism
   (keyId/method fields already exist in schema — forward-compatible).

### Decision
Option 2. Kernel #09 approvals (the actual product governance) ARE
authenticated (session + scopes + tenant + `decidedBy`). The gap concerns
only AIDF *evidence* records. Upstream feature requested; revisit on next
framework-aidf release.

### Consequences
- `doctor` WARN `approvals` persists — expected until upstream ships auth.
- An agent can still *declare* `--human --by` approvals; mitigated by the
  fact that release/security decisions also require owner session approval
  recorded in chat + evidence chain integrity (hash-chained).

### Evidence
`.aidf/framework/src/commands/evidence.mjs` (no auth path);
`.aidf/framework/src/core/workflow.mjs:214-252`; kernel decision route
`src/app/api/cockpit/missions/orchestrated/[id]/approvals/[approvalId]/decision/route.ts`.
