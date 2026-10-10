# KelyOS vNext Engineering — Qoder-native plugin

Curated engineering skills for the **KelyOS vNext** governed TypeScript foundation.
Produced during **FOUNDATION-53** (Qoder agent-environment & skills integration).

> **Registration status: NOT REGISTERED.** These files existing does **not** mean the skills are
> active in Qoder. No `qodercli` binary was found in this environment (Qoder 1.32.2), the Qoder
> install and `~/.qoder/plugins` were **not** modified, and the live `/` panel was not observable.
> Live activation / slash-discovery is therefore **UNKNOWN**, pending a documented, verifiable
> Qoder install step. This folder is only an audited, offline-validated **candidate subset**.

## What this is

An **in-workspace, Qoder-native candidate bundle** (`.qoder-plugin/plugin.json` + `skills/<name>/SKILL.md`)
shaped by the documented `create-plugin` format. It holds a **curated, minimal, justified** subset
of skills judged relevant to the current vNext work: architecture, frontend/UI, accessibility,
testing, security, and codebase analysis.

It is **not** a copy of the whole legacy corpus, **not** a claim of activation, and **not** a
KelyOS runtime capability. Skills belong to the Qoder engineering environment only.

## Provenance (source is READ-ONLY, untouched)

- Source corpus: `OS2/OS2/.agent/skills/<name>/SKILL.md` (legacy `.agent` convention,
  ~430 skills). The original corpus was **not modified**.
- This plugin **copies out** 15 selected skills and adapts nothing but packaging
  (frontmatter already valid; relative `references/` preserved, e.g. `security-owasp`).

## Included skills (TIER 1 — activate now)

Architecture: `contract-first`, `hexagonal-architecture`, `backend-architect`,
`architecture-decision-records`
Codebase analysis: `repo-scan`
Implementation: `typescript-pro`
Frontend / UI: `frontend-patterns`, `frontend-design-direction`, `ui-ux-designer`,
`design-system`, `make-interfaces-feel-better`
Accessibility: `accessibility`
Testing / QA: `browser-qa`, `verification-loop`
Security: `security-owasp`

## Omitted on purpose

- All ~100 `kelyos-*` skills — **legacy-coupled** to the old cockpit product domains
  (CRM/facture/devis/TVA/Neon/Figma/vocal). Do **not** migrate without a rewrite against vNext.
  Includes `kelyos-a11y-wcag` (author: Kelyos; legacy reference present) → rewrite, do not migrate.
- Tech stacks not in vNext (React-specific `frontend-developer` deferred until the
  ADR OPTION C React trigger is met; Django/Rails/Laravel/Kotlin/Swift/Rust/Perl;
  blockchain/healthcare/homelab/etc.).
- **Stack-gated note (evidence-based):** `frontend-patterns` and `frontend-developer` are
  **React/Next.js-specific** (21 and 23 React/Next references respectively). vNext's *current* UI is
  **vanilla** (`home.html`@4101); React@4150 is deferred by ADR OPTION C. `frontend-patterns` is
  kept in this candidate bundle **only** as preparation for the future Home/React phase, and is
  **not** an "activate-against-current-vanilla" skill.

## Validation evidence (run in this phase)

- Qoder offline validator (`create-plugin`): `OK: no issues found` (exit 0).
- Legacy-coupling guard: `node scripts/check-legacy-coupling.mjs` →
  `checked=15 failures=0 RESULT=PASS`.

## Registration / discovery status

- Mechanism identified and proven: `qodercli plugin install --scope local|user <root>`
  then `qodercli skills list`.
- **Not observable in this environment**: `qodercli` is not installed and the IDE was not
  reloaded, so live slash-discovery/invocation is recorded as **UNKNOWN** (not claimed PROVEN).

## Legacy guard

`scripts/check-legacy-coupling.mjs` fails closed if any activated skill references legacy
OS2 paths/registries (`js/30-engine`, `server.js`, `MODULES`, `TOOL_EXECUTORS`, `schema_v16`,
`SPEC_AUTOCODE`, `OS2/OS2`). Run it after any skill is added/edited.
