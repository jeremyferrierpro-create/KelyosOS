---
doc: CHANGELOG
status: VALIDATED
version: 0.3.0
source: kelyos-repo-audit + audit-remediation-2026-11-29
updated: 2026-11-29
validated_by: jerem
---

# Documentation Change Log

All notable changes to project documents, decisions and AIDF configuration are
recorded here. Format based on Keep a Changelog; versions follow the project.

## [Unreleased]

### Added (2026-11-29 — audit remediation)
- framework-aidf upgraded 0.1.0 → **0.4.2** (ADR-005) ; `.aidf/workflows/pipeline.yaml`
  (security-audit → lint → test → build) — `aidf ops run` 4/4 PASS.
- `securityAudit` command configured; `next` 16.2.6 → **16.4.6** (critical
  Windows RCE fix) ; `npm audit` : 26 vulns → 4 moderate residual
  (esbuild via drizzle-kit, documented).
- DOMPurify 3.4.18 (`src/lib/mail/sanitize-html.ts`) for mail HTML bodies.
- `src/lib/kernel/approval-vocab.ts` — client-safe approval vocabulary
  (node:crypto removed from client bundle).
- ADR-005 (framework 0.4.2 + ops pipeline), ADR-006 (deep engines N/A by
  design), ADR-007 (qoder adapter + Devin bridge), ADR-008 (declared
  approvals accepted risk).
- Audit-remediation evidence: `audit-ffc2bef6`, `test-run-6c67f724`,
  `verification-a7813fc4`, `verification-1b3e38fe`, `verification-96a761e0`,
  `gate-run-56c4c228` ; 16/16 release gates PASS.

### Changed (2026-11-29)
- Secrets untracked from git (`cj.txt`, `log/v5-cookies.txt`,
  `logs/os-agent.token`, `kelyos-launch.log`) + `.gitignore` hardened —
  **history purge = owner decision pending (RR-005)**.
- `config.json` `currentPhase` intake → implementation (sync fix).
- ESLint: 56 errors → 0 (vendored dirs ignored; brainRouter require→dynamic
  import; JSX entities; simEngine typing).
- Docs PRD/TRD/PLAN/SECURITY/DECISIONS/CHANGELOG refreshed to 0.3.0 —
  **pending jerem re-validation** ; USECASES/WIREFRAMES/VERSIONS →
  NOT_APPLICABLE (Spec Kit canonical).
- Phase E : secret revocation executed — **770 kernel_sessions révoquées**
  en Neon (0 active restantes), `logs/os-agent.token` supprimé ; owner a
  décidé de ne PAS purger l'historique git (RR-005 closed).
- `contrib/aidf-adapter-devin/` : contribution upstream framework-aidf
  (adaptateur `devin` — `devin.mjs` + PATCHES.md + PR.md) ; aucun repo
  public upstream identifié, patch prêt à appliquer (ADR-007).

### Added
- AIDF governance layer installed (`.aidf/`, adapter qoder) — 131 files,
  0 conflicts.
- Devin-native skill `.devin/skills/aidf/SKILL.md` — auto-invoked governance.
- 7 external design skills from `ui-ux-pro-max-skill` (MIT, commit 6ae86f6):
  ui-ux-pro-max, ui-styling, design-system, design, brand, slides,
  banner-design → `.qoder/skills/`, registered in activation-map + sources.yaml
  (ADR-004). `${CLAUDE_PLUGIN_ROOT}` paths adapted to repo-relative.
- Project documents grounded in repo audit: PRD, TRD, SECURITY validated
  2026-11-13; APPFLOW, BACKEND, CONVENTIONS, UI-UX, PLAN, constitution,
  DECISIONS, CHANGELOG filled from verified code.
- ADR-001 (AIDF adoption), ADR-002 (voice system removal), ADR-003 (MCP
  connector catalogue) in DECISIONS.md.

### Changed
- `.aidf/docs/*` from empty templates to repo-grounded content (v0.1.0 → 0.2.0).

### Removed
- Legacy voice/chatbot system (specs 057/058, voice APIs/UI, sidecar
  launchers, vendor/os2) — ADR-002.

### Decisions
- See `DECISIONS.md`.

### Evidence
- Installation report: `.aidf/reports/install.md`
- `aidf doctor` output; `aidf docs list` showing VALIDATED transitions.
