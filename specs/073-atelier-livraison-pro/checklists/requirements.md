# Specification Quality Checklist: Atelier — livraison professionnelle complète

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-11-20
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- « 50-100 pages A4 » est converti en SC-001 en équivalent
  pagination PDF mesurable — le plan devra fixer le seuil exact
  (proposition : ≥ 50 pages).
- FR-009 : la licence de ui-ux-pro-max-skill doit être vérifiée à
  l'installation (Article IX) — la spec exige provenance + licence,
  pas de copie aveugle.
- FR-006 preview : le mécanisme exact (iframe vs navigateur
  externe vs sandbox) est laissé au plan — la spec exige le
  comportement (tester comme le client, environnement correct).
- Les 11 documents « obligatoires » = la liste existante de
  `docs.ts`/`REGENERABLE_DOCS` — la spec la fige comme canonique.

Voici leCycle de développement cible (AIDF):
1. Intake — Comprendre la demande
   
   Livrables : classification, objectifs, contraintes, questions ouvertes.
2. Discovery — Étudier le contexte
   
   Livrables : inventaire, analyse métier, contraintes techniques et risques.
3. Specification — Définir le produit
   
   Livrables : PRD, parcours, exigences fonctionnelles, critères d'acceptation.
4. Architecture & Technology Decision
   
   Livrables : comparaison technologique, TRD, ADR, modèle de données, contrats API.
5. UX/UI Design
   
   Livrables : direction artistique, wireframes, mockups, design system, validation humaine.
6. Planning
   
   Livrables : découpage des tâches, dépendances, risques, stratégie de tests et rollback.
7. Implementation
   
   Livrables : code de production, tests associés, revues et preuves de modifications.
8. Testing & Security
   
   Livrables : rapports unitaires, intégration, E2E, accessibilité, performance et sécurité.
9. Release & Deployment
   
   Livrables : build, configuration, migrations approuvées, déploiement et vérifications post-déploiement.
10. Operations & Maintenance
    
    Livrables : monitoring, sauvegardes, incidents, mises à jour, dette technique et retours d'expérience.

La question essentielle : comment prouver que l'IA a bien travaillé ?
C'est ici que je pense qu'AIDF peut se distinguer.

Je mettrais en place une traçabilité de bout en bout :
Besoin utilisateur

« Je veux une application de gestion de stages. »


Décision technologique

Pourquoi Laravel ? Pourquoi PostgreSQL ? Quelles alternatives ?


Décision UX/UI

Mockup, parcours, composants, responsive et validation.


Architecture et code

ADR, MCD/MLD, API, fichiers modifiés et dépendances.


Tests et contrôles

Résultats réels, rapports, captures, tests de sécurité et E2E.


Dossier de preuves du projet
PROVEN lorsque les contrôles correspondants ont réellement réussi
Chaque résultat est associé à une décision, un artefact, une commande, une date et une empreinte.


Je ferais également produire un rapport de conception visuelle comparant le mockup approuvé et les captures de l'application exécutée.