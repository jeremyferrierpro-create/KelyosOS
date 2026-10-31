---
doc: CONVENTIONS
status: DRAFT
version: 0.1.0
source: aidf-template
---

# CONVENTIONS — vibecoding workspace

## Governance conventions (AIDF, binding)

- Status vocabularies: documents `DRAFT/VALIDATED/BLOCKED/OUTDATED/
  NOT_APPLICABLE`; gates `PASS/BLOCKED/FAIL/NOT_PROVEN/NOT_APPLICABLE`;
  skills `DISCOVERED/VALIDATED/REGISTERED/AVAILABLE/BLOCKED/INCOMPATIBLE`;
  final reports `PROVEN/CONTRACT-PROVEN/BLOCKED/NOT_PROVEN/NOT_APPLICABLE`.
- Exit contract: 0 / 1 / 2 (conflict-contradiction).
- `VALIDATED` needs `--by "<human>"`; `NOT_APPLICABLE` needs `--note`.
- Managed-file rule: never edit inside the `AIDF:BEGIN/END` block; never edit
  `aidf-*` adapter files — edit `.aidf/docs/*` and config instead.
- Frozen files (documents, `.aidf/workflows/*`, `.aidf/registry/
  {sources,activation-map,dependencies}.yaml`, knowledge): project-owned
  after install; AIDF never rewrites them — verified.
- English for code, identifiers and CLI messages; French acceptable for
  reports, documents and human communication.

## Code conventions (for projects in this workspace)

- Node SDK code: ESM, zero-dependency, tested with `node --test` (44 tests
  today); deterministic behaviour; no fake success.
- Web projects (owner's curriculum standards): semantic HTML/front-end
  (SASS/Bootstrap as taught), JS/PHP POO-MVC separation, SQL with schema-
  first modelling (Merise MCD/MLD), RGPD treatment of personal data.
- Naming: `aidf-*` is reserved for the framework; project artefacts never
  squat that prefix.

## Docs conventions

- Every substantive change updates `CHANGELOG.md` and, when architectural,
  `DECISIONS.md` (one record per decision, immutable rationale).
- No document is invented: templates must be filled from real analysis or
  explicitly marked `NOT_APPLICABLE`.

## Resource conventions

- External material stays where it is cloned (`resources/`; index/reference,
  no duplication).
- Private corpus (`resources/MODULES/`) is never copied into projects or
  reports.
