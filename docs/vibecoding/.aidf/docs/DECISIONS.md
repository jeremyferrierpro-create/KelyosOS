---
doc: DECISIONS
status: DRAFT
version: 0.1.0
source: aidf-template
---

# DECISIONS — vibecoding workspace (host-level)

Format: id, status, date, decision, rationale. Framework-level decisions live
in `aidf/docs/aidf/DECISIONS.md` (DEC-001…DEC-014) — referenced, not repeated.

## HOST-0001 — AIDF governs this workspace
- Status: ACCEPTED (2026-10-31, owner instruction)
- AIDF 0.1.0 installed at the workspace root (qoder adapter, hooks); the
  workspace is governed like any future project.

## HOST-0002 — MODULES is an index-only private corpus
- Status: ACCEPTED (2026-10-31, owner instruction "100% de mes cours… comme
  skills + documentation + règles")
- Registered as `jeremy-web-modules` (kind corpus). Only course documents
  (md/txt/pdf/docx/pptx/odt) are indexed (321 files, tree hash pinned).
  Exclusions: `STAGE/**`, node_modules/vendor, `.env*`, `*.pem`, `*.crt`,
  `*.key`, `db/**` — lab secrets observed and never read.
- Consequence: knowledge seeds and activation rules (RGPD/CNIL, SEO, Merise,
  curriculum stacks) target future projects; nothing from MODULES is copied.

## HOST-0003 — Resource resolution order fixed
- Status: ACCEPTED (2026-10-31, maintainer, verified by re-lock)
- `setup resources` candidate order is `project → parent → framework parent →
  framework root` to stop the empty `.aidf/skills` shadowing the real
  `skills/` clone (observed: mattpocock-skills resolved wrong, files=0 → now
  PRESENT files=61).

## HOST-0004 — OWASP ASVS pinned locally
- Status: ACCEPTED (2026-10-31, owner authorized "cloner/épingler OWASP ASVS")
- Shallow clone + pinned commit registered in `sources.yaml` (licence
  CC-BY-SA-4.0, attribution respected), lock updated.

## HOST-0005 — Publication of AIDF remains BLOCKED
- Status: ACCEPTED (2026-10-31)
- No npm publish / GitHub push without a recorded owner authorization.

## HOST-0006 — External material regrouped in `resources/`
- Status: ACCEPTED (2026-10-31, owner choice "Tout regrouper dans /resources/")
- Moved: spec-kit, skills, superpowers, agent-rules-books,
  dictionary-of-ai-coding, MODULES, owasp-asvs → `resources/`.
- Sources registry paths updated; re-lock verified with identical tree
  hashes (content untouched); INVENTORY/knowledge docs repointed.

## HOST-0007 — Frozen content is never rewritten (incident fix)
- Status: ACCEPTED (2026-10-31, maintainer, after real incident)
- Incident: `aidf update` silently replaced VALIDATED project documents by
  fresh templates (no CONFLICT) because `aidf docs status` re-synced the
  manifest hash; the trusted doctor counted statuses from config only and
  kept reporting PASS.
- Decision: documents, editable registries, workflows and knowledge become
  `frozen` — never rewritten by install/update (even `--force`); new
  regression test; doctor cross-checks file frontmatter against config
  statuses (mismatch ⇒ FAIL); contents restored from the analysis of record.
- Lesson codified: a status stored in config must always be re-earned by the
  file itself.
