# PR — feat(adapters): add Devin adapter

## Summary

Adds a `devin` adapter so `aidf install --adapter devin` wires AIDF into
projects developed with **Devin** (Cognition Devin CLI / Devin Desktop).

## Motivation

Devin is increasingly used as the development agent (this contribution
originates from a real Kelyos/ARIA installation running Devin CLI on
Windows). Today the closest options are `generic` (AGENTS.md + `.aidf/skills/`)
or `qoder` — neither matches Devin's actual surfaces:

- Devin injects **`AGENTS.md` as always-on rules** (managed block compatible).
- Devin discovers project skills in **`.devin/skills/<name>/SKILL.md`** and
  global skills under `~/.agents/skills/`.
- Devin has **no separate rules/hooks file surface** — governance rules ride
  inside AGENTS.md (documented as a limitation, same honesty level as the
  opencode adapter's git-worktree caveat).

## Changes

- `src/core/adapters/devin.mjs` — new adapter (capabilities:
  `agents-md`, `skills`; detect/plan/verify mirroring the opencode adapter).
- `src/core/adapters/index.mjs` — register `devin` factory.
- `src/core/adapters/base.mjs` — `skillTargetPath('devin', …)` →
  `.devin/skills/<name>/SKILL.md`.
- `src/core/skills.mjs` — add `.devin/skills` to `defaultSkillRoots`.
- `src/core/detect.mjs` — detect `devin` binary + config dir
  (`%APPDATA%/devin` on Windows, `~/.config/devin` elsewhere); expose
  `ide.devin` and `aiConfig.devin*`.
- `assets/registry/skills.yaml` — add `devin` to builtin skill `ide` lists
  (optional cleanup; `generic` fallback already covers compatibility).
- Docs: INSTALLATION.md / README.md adapter list.

## Test plan

- [ ] `aidf install --adapter devin --dry-run` produces ONLY `AGENTS.md`
      managed block + `.devin/skills/*/SKILL.md` writes.
- [ ] `aidf doctor` on a Devin project reports adapter-devin checks;
      `agents-md-block` + `skill-files` PASS; runtime checks NOT_PROVEN.
- [ ] Real Devin session invokes `aidf-project-context` → runtime check can
      be promoted from NOT_PROVEN.

## Notes

Honest-status convention preserved: file presence is CONTRACT-PROVEN;
runtime skill discovery stays NOT_PROVEN until observed in a live session.
