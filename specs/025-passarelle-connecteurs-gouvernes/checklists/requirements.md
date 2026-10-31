# Specification Quality Checklist: 025 · P061 — Les connecteurs sortent du dépôt sans quitter la garde

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details leak as *requirements* (les chemins de fichiers n'apparaissent que
      dans § 1 « Terrain mesuré », comme **preuve**, jamais comme prescription de conception)
- [x] Focused on user value and business needs (US1–US6 : session, refus, `BLOCKED`, inatteignable,
      honnêteté d'écran)
- [x] Written for non-technical stakeholders (chaque exigence est énoncée en comportement observé)
- [x] All mandatory sections completed (§ 1‑10)

## Requirement Completeness

- [x] No `[NEEDS CLARIFICATION]` markers remain (0)
- [x] Requirements are testable and unambiguous (FR‑001 à FR‑020 portent chacune une vérification)
- [x] Success criteria are measurable (SC‑001 à SC‑007 : 401, 403, `blocked`, 0 sortie réseau,
      11 clés soldées, 0 secret)
- [x] Success criteria are technology-agnostic dans leur énoncé (comportements, pas de framework)
- [x] All acceptance scenarios are defined (US1 : 3, US2 : 2, US3 : 3, US4 : 2, US5 : 3, US6 : 2)
- [x] Edge cases identified (clé absente, clé d'appelant, hôte non déclaré, délai, corps trop gros,
      erreur upstream, identifiant forgé)
- [x] Scope is clearly bounded (§ 9 : pas d'atelier, pas de mutant, pas d'OAuth, pas de persistance)
- [x] Dependencies and assumptions identified (§ 10 A1–A5)

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows (session → connecteur → résultat ; refus ; `blocked`)
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation detail leaks into the requirement text

## Notes

- **Aucune clarification requise avant `/speckit.plan`.** Les trois choix qui auraient pu en demander
  sont **tranchés et écrits** en § 6 : D1 (serrure avant porte), D4 (le BYOK du chat change de statut
  — rupture **assumée**, motivée par la mesure § 1), D8 (portée `connector:read`, `SCOPE` 18 → 19).
- **Deux points sont des décisions du propriétaire, pas des détails techniques** : D4 et D8. Ils sont
  réversibles avant `/speckit.plan` ; après, ils seraient des ruptures.
- **Aucune affirmation du spec n'est non mesurée** : chaque chiffre de § 1 a été obtenu le 29/10/2026
  par une commande rejouable (comptages `Select-String`, lecture des routes, lecture de `.env.local`
  sans afficher aucune valeur).
- La preuve navigateur et la preuve live **ne sont pas encore exécutées** : elles sont listées § 8 et
  seront cochées **une par une** avec leur sortie mesurée.
