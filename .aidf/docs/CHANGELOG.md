---
doc: CHANGELOG
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Documentation Change Log

All notable changes to project documents, decisions and AIDF configuration are
recorded here. Format based on Keep a Changelog; versions follow the project.

## [Unreleased]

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
