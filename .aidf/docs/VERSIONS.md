---
doc: VERSIONS
status: NOT_APPLICABLE
version: 1.0.0
source: aidf-template
updated: 2026-11-29
validated_by: jerem
---

# Version Lock — Kelyos

> **NOT_APPLICABLE — decision recorded 2026-11-29 (ADR-006).**

The version-lock model (per-version IN/OUT scope files under `versions/`)
duplicates what Spec Kit already provides: `specs/REGISTRE.md` tracks every
feature's status (À spécifier → Livré / BLOCKED), `specs/CHANTIERS.md`
tracks construction steps, and the product ships as a continuously
deployed local app (`package.json` v1.0.0, no release trains).

- Scope/status per unit: `specs/REGISTRE.md` + `CHANTIERS.md` (canonical)
- Release notes: `CHANGELOG.md` (this file, [Unreleased])
- Dependency versions: `package.json` / `package-lock.json` + SECURITY §5

Revisit trigger: if Kelyos moves to versioned releases or parallel product
lines, adopt `versions/V<n>.md` locks at that point.
