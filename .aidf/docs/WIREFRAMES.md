---
doc: WIREFRAMES
status: NOT_APPLICABLE
version: 1.0.0
source: aidf-template
updated: 2026-11-29
validated_by: jerem
---

# Zonings, Wireframes & Mockups — Kelyos

> **NOT_APPLICABLE — decision recorded 2026-11-29.**

Kelyos is a single-operator cockpit whose interface already exists and
evolves through Spec Kit features. The design system (tokens, components,
states) is governed by `UI-UX.md` (VALIDATED) and the ui-ux-pro-max skill
set (ADR-004). No wireframe pipeline (`.aidf/wireframes/`, `.aidf/mockups/`)
has been produced, and creating one retroactively would document the past
rather than guide the future — documentation is not implementation
(constitution, Article I).

- Design tokens & components: `UI-UX.md`
- Screen inventory (de facto): `src/components/apps/*` + `src/app/*`
- Future surfaces: born as Spec Kit features, mockups added per feature if
  needed (e.g. spec 069 atelier delivery UI).

Revisit trigger: a major new surface (e.g. multi-tenant portal) where
low-fi validation before code is worthwhile.
