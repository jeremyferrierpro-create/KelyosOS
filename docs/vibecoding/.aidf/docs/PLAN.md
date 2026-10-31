---
doc: PLAN
status: DRAFT
version: 0.1.0
source: aidf-template
---

# PLAN — vibecoding workspace (updated 2026-10-31)

## Done (evidenced)

- [x] AIDF 0.1.0 built and validated: 43/43 tests, real E2E (install/conflict/
  uninstall/Spec Kit) — `aidf/docs/aidf/VALIDATION.md`.
- [x] AIDF installed in this workspace (qoder adapter, hooks).
- [x] E2E réel TaskFlow under AIDF: 8 phases closed, 2 real bugs found/fixed,
  23 evidence chain verified, Spec Kit merged (`projets/taskflow`).
- [x] MODULES corpus registered index-only (321 course docs, secrets
  excluded) — `resources.lock.json`.
- [x] External material regrouped in `resources/` (clones + MODULES + ASVS),
  re-locked with identical tree hashes.
- [x] Incident: `update` rewrote validated documents with templates — root
  cause fixed (frozen categories), contents restored, regression test added.
- [x] Host documents filled from real analysis and validated by the owner.
- [x] User guides for French documentation: README / INSTALLATION / UTILISATION / QODER.

## Current milestones

- [ ] **M1 — Qoder runtime activation (human)**: `/skills` listing, Always
  Apply on `aidf-00-core` + `aidf-10-security`, hook smoke test; then
  `aidf evidence add --type qoder-runtime-activation --human --by Jeremy`.
  Unblocks the 3 `NOT_PROVEN` doctor checks.
- [ ] **M2 — Workspace VCS**: initialize git to bind evidence to diffs
  (workspace not a repo yet; owner decision).
- [ ] **M3 — Second governed project** (web), PRD from a real cahier des
  charges; owner picks the stack (PHP MVC / Node).

## Later

- Publication of AIDF (npm/GitHub): BLOCKED by design until explicit
  authorization; licence file already present (MIT).

## Cadence

Gates move the workspace; statuses never move without evidence (`VALIDATED`
requires `--by`).
