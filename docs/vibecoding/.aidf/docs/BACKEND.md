---
doc: BACKEND
status: DRAFT
version: 0.1.0
source: aidf-template
---

# BACKEND — AIDF 0.1.0 (CLI « backend » of this workspace)

## 1. Surface (16 verbs, all verified in real runs)

`install|init, update, uninstall, setup resources, resources list|inspect,
doctor, scan, skills list|validate|show|refresh|link, workflow
status|enter|exit|next|reset, validate --list|--phase|--gate, evidence
list|show|add|capture|verify, docs list|show|status, context --task, speckit
status|init|sync, config list|get|set|validate, help, version`.

## 2. State model (files are the database)

- `.aidf/config.json` — project + security config (`schemaVersion: 1`,
  `allowCommandExecution=false`, `allowNetwork=false` defaults) + document
  status records (`config.documents`).
- `.aidf/manifest.json` — ownership records (`write/copy/managedBlock/
  mergeJson/backup`), per-file SHA-256, backups, links.
- `.aidf/evidence/records/*.json` + `index.json` — hash-chained records.
- `.aidf/state/workflow.json`, `.aidf/state/context/latest.md`.
- `.aidf/registry/resources.lock.json` — reproducible resource pins
  (commit, treeHash, licence decision, retrievedAt).
- `.aidf/logs/*.jsonl` — local-only command logs (never committed).

## 3. Invariants

- Writes are atomic; paths validated by `resolveInside` (no traversal/
  absolute/reserved names).
- Unmanaged or locally-edited managed files are never overwritten
  (CONFLICT, exit 2) — verified.
- **Frozen content is never rewritten**: documents, editable registries,
  workflows and knowledge seeds — even with `--force` — verified (regression
  test + 2026-10-31 incident fix).
- Dry-run writes nothing — verified (including logs).
- Merge operations (`merge-json`, managed block) preserve user content —
  verified by tests.

## 4. Integrations

- **Qoder adapter**: file generation + hooks; verifier distinguishes
  CONTRACT-PROVEN vs NOT_PROVEN runtime.
- **Spec Kit**: `speckit status|init|sync` (qodercli, 1.2.3); generated
  constitution with source hash; mapping export `.specify/aidf/mapping.md`.
- **Resources**: local git clones + private corpus (`jeremy-web-modules`,
  321 docs) with licence gates, all under `resources/`.

## 5. No server

AIDF has no listening service; future project backends will define their own
BACKEND.md (curriculum MVC/POO conventions apply).
