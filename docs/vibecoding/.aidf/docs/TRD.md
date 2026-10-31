---
doc: TRD
status: DRAFT
version: 0.1.0
source: aidf-template
---

# TRD — vibecoding workspace (AIDF 0.1.0)

## 1. Technological choices (real, verified)

- **Runtime**: Node.js ESM ≥ 20.11, validated on Node v24.21.0 (Windows 11
  build 26200, x64). Zero runtime dependencies — the host policy blocks
  `npm.ps1`, so `node` alone must suffice (verified).
- **Data formats**: YAML subset parser/dumper (`src/util/yaml.mjs`, tested
  roundtrip incl. `|`/`|-` block scalars) for human registries; JSON for all
  machine state (manifest, evidence, locks, workflow state).
- **Hashing**: SHA-256 (`crypto`) for manifest records, backups, evidence
  chain (`previous → hash`), resource tree hashes.
- **Processes**: `spawn` with `shell: false`; shell operators rejected;
  junctions on Windows (no privilege required).

## 2. Repository / workspace layout (real, after 2026-10-31 reorganization)

```
vibecoding/
  aidf/            framework distribution (src/, assets/, tests/, bin/, docs/aidf/)
  resources/       external reference material (git clones + private corpus)
    spec-kit/        GitHub Spec Kit clone 1.2.6.dev0 (ba7894d)
    skills/          mattpocock skills clone (v1.3.2)
    superpowers/     obra superpowers clone (v7.0.1)
    agent-rules-books/ rules summaries clone (a7d7649)
    dictionary-of-ai-coding/ clone WITHOUT licence → BLOCKED index-only
    owasp-asvs/      OWASP ASVS pinned clone (5.0.0, 9ccce0e)
    MODULES/         private curriculum corpus (321 course docs indexed)
  projets/         projects governed by AIDF (ex. taskflow)
  .aidf/           AIDF install for this workspace (governance of the workspace itself)
```

## 3. Install topology (verified)

- `.aidf/framework/`: self-contained copy (docs incl. `docs/aidf/` + user guides).
- `.aidf/bin/aidf.mjs`: launcher.
- Adapter `qoder`: `.qoder/rules/aidf-{00-core,10-security,20-context}.md`,
  `.qoder/skills/aidf-*/SKILL.md` (13), `.qoder/agents/aidf-orchestrator.md`,
  hooks merged in `.qoder/settings.json` (existing keys preserved).
- `.aidf/config.json` (schemaVersion 1), `.aidf/manifest.json` (ownership +
  hashes + history + backups).
- Frozen categories (never rewritten by update): `documents`, `(workflows
  phases/gates`, `registry` copies, `knowledge`.

## 4. Interfaces

- **CLI contract**: 0 success / 1 failure-blocked / 2 conflict-contradiction;
  `--json` on every command (observable in validation runs).
- **Resource resolution**: candidates `project root → parent → framework
  parent → framework root` (fixed 2026-10-31 to stop `.aidf/skills` shadowing
  `resources/` clones).
- **Spec Kit**: `specify` CLI 1.2.3 (qodercli integration, 10 `speckit-*`
  skills); AIDF constitution generated copy carries an `AIDF:SOURCE-HASH`
  marker; conflicts never overwritten.

## 5. Constraints and known technical limits

- YAML subset only (no anchors/aliases/flow maps) — fails loudly by design.
- Qoder activation type is a UI setting → runtime checks stay NOT_PROVEN.
- Windows-first (junctions, reserved names); Node portability is by
  construction, not yet exercised on POSIX.
- Evidence proves execution/approval, not artefact quality; no cryptographic
  signing in 0.1.0.

## 6. Decisions of record

Framework-level: `aidf/docs/aidf/DECISIONS.md` (DEC-001…DEC-014). Workspace
level: `.aidf/docs/DECISIONS.md` (this project).
