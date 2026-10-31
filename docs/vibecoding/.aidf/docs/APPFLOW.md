---
doc: APPFLOW
status: DRAFT
version: 0.1.0
source: aidf-template
---

# APPFLOW — governed workflows in this workspace

## Flow 1 — Governed session start (human or agent)

1. `node .aidf/bin/aidf.mjs doctor` → expect only `NOT_PROVEN` runtime items.
2. `aidf workflow status` → current phase.
3. `aidf context --task "<request>"` → the reading contract (documents +
   skills; BLOCKED + exit 2 if a contradiction-sensitive document is
   BLOCKED/OUTDATED).

## Flow 2 — Quality path of a change (now the reference flow)

intake → discovery → specification → planning → implementation → testing →
security → release; each transition runs its entry/exit gate:
`aidf workflow enter <phase>` / `aidf workflow exit <phase>`, or a single gate
via `aidf validate --gate <gate-id>`. Command-type checks need `--allow-exec`
or configured `security.allowCommandExecution`.

## Flow 3 — New web project (future, under governance)

1. Create the project directory under `projets/`.
2. `node aidf/bin/aidf.mjs install --target <dir> --adapter qoder --with-hooks`.
3. In Qoder: `/skills` (verify `aidf-*` + `speckit-*`), set `aidf-00-core` and
   `aidf-10-security` to Always Apply (manual, then record evidence).
4. Fill the PRD from a curriculum-style cahier des charges (personas,
   requirements) — the `resources/MODULES/CAHIER DES CHARGES/` material is
   the owner's reference.
5. Feature work: `aidf speckit status` then Spec Kit commands
   (`/speckit-specify`, `/speckit-plan`, `/speckit-tasks`) referencing
   `.aidf/docs/PRD.md` requirement IDs.
6. Gates + evidence throughout; release gate requires CHANGELOG + human
   approval.

## Flow 4 — Conflict path (verified behaviour)

Any local edit of an AIDF-managed file → `CONFLICT`, exit 2, file preserved.
Resolution is human: merge manually or `--force` with automatic backup.
Project documents are frozen (never rewritten by install/update) — verified
by regression test.
Spec Kit constitution is external → `aidf speckit sync` blocks until manually
merged/adopted.

## Flow 5 — Resource intake

External clones and private corpus live in `resources/`. `aidf resources
list|inspect` → `aidf setup resources` (local pin) → `resources.lock.json`
regenerated with tree hashes. Network fetches require explicit
authorization; unknown licence ⇒ BLOCKED index-only.
