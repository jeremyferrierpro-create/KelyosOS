# Specification Quality Checklist: CRM gouverné (contacts, affaires, pipeline) + mini-application

**Purpose**: valider la complétude et la qualité de la spec avant de la considérer close
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences décrivent des garanties **observables** (statut, indistinguabilité, unicité, total, horodatage) ; l'architecture (modules purs, dépôt, routes, client, UI) est renvoyée au § Architecture.
- [x] Centrée sur la valeur — un opérateur peut suivre ses contacts et son pipeline **dans son espace**, et ce que son CRM produit appartient à son tenant. Le moteur existait sur le papier seulement.
- [x] Lisible par un non-technicien — les histoires sont des parcours d'opérateur (« mes contacts », « une affaire ne recule pas », « le contact de l'autre »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Architecture, Défaut corrigé, Success Criteria, Assumptions, Limites).
- [x] Le **défaut réel** découvert en preuve live est documenté dans une section dédiée, avec sa cause et son verrou — pas dissimulé dans les notes.

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — les deux ambiguïtés réelles ont été **tranchées par mesure et par décision** : (a) le moteur `#14` n'existe pas, donc il faut le créer ; (b) la chaîne dit « 015 » mais `specs/015` est pris, donc le CRM est **016 / P051 / 0017** avec l'ordre de dépendance inchangé.
- [x] FR testables — FR-001..FR-023 ↔ `pipeline.test.ts` (21), `crm-input.test.ts` (15), `contacts/route.test.ts` (17), `deals/route.test.ts` (14), `crmClient.test.ts` (11), `repository.test.ts` (6) et `scripts/verify-crm-live.ts` (67 assertions).
- [x] SC mesurables — 401 sans session, 0 fuite inter-tenant, 0 lien cross-tenant (même en contournant le dépôt), 0 doublon intra-tenant, 0 recul d'étape, 0 mélange de devises, 0 résidu.
- [x] SC agnostiques technologiquement — aucun framework, aucune route nommée dans les SC.
- [x] Scénarios d'acceptation définis — US1 (5), US2 (4), US3 (4), US4 (6), US5 (3), US6 (3), US7 (6).
- [x] Cas limites identifiés — session expirée, filtre inconnu, `limit` hors bornes, cross-site, e-mail vide/invalide, jour inexistant, montant flottant/négatif/hors borne, mise à jour vide, étape inconnue en base, espace étranger, course d'unicité, double soumission.
- [x] Périmètre borné — **exclus** : ERP, import/export CSV, déduplication floue, tâches et relances, mail, preuve navigateur.
- [x] Dépendances et hypothèses identifiées — `runGuarded`/`resolveAuth`/`requireScope`/`assertTrustedOrigin`/`mustParse`/`PaginationSchema`, `kernel_tenants`/`kernel_projects`/`kernel_principals`, portées `crm:*` accordées par la migration, base sans données CRM préexistantes.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation observable (test unitaire, contrat de route ou assertion live).
- [x] Les parcours principaux sont couverts — créer un contact, le relire, ne pas voir ceux des autres, créer une affaire, la faire avancer, refuser un recul, supprimer un contact libre, lire le pipeline.
- [x] Les résultats mesurables sont atteints (voir § Notes).
- [x] Aucun détail d'implémentation ne fuit dans les FR.
- [x] L'**honnêteté de statut** est respectée : la preuve navigateur manquante est déclarée `NON_PROVEN`, la course d'unicité n'est pas prétendue chronométrée, et le défaut corrigé est nommé.

## Notes (exécution mesurée, 2026-10-29)

- **Migration** : `0017_crm_governed.sql`, **12** instructions, journal **10 → 11**. FK composite, index partiel d'unicité et `CHECK` **vérifiés en base** après application.
- **Portées** : `crm:read`, `crm:write` ajoutées aux principaux portant `project:write` (idempotent).
- **Types** : `tsc --noEmit` → **EXIT 0**.
- **Tests** : **84** tests CRM ; suite complète **1209 passés / 22 ignorés / 0 échec** (101 fichiers), soit le socle **1125** + **84** — aucune régression hors CRM. Porte intermédiaire avant le verrou du défaut : 1203 (socle + 78).
- **Preuve live** : `scripts/verify-crm-live.ts` → **67** assertions, **100 % OK**, exécutée **deux fois**, **0** résidu de tenants éphémères.
- **Défaut réel trouvé par la preuve live** : un doublon d'e-mail rendait `500` au lieu de `409` (code `23505` cherché à la racine alors que Drizzle l'emballe dans `.cause`). Corrigé par `pgErrorCode` et **verrouillé** par `repository.test.ts`.
- **Attentes erronées corrigées de mon fait** : le pondéré du pipeline (10000 et non 35000) et le compte de contacts après un refus cross-site (1 et non 2). Corrigées dans le script, sans toucher au code de production — l'écart venait de mon calcul, pas du produit.
- **Reste NON_PROVEN** : preuve **navigateur** du parcours CRM (aucun écran capturé).
- **Catalogue** : l'entrée `#14` (`crm-engine`) est passée de `SCAFFOLDED`/`CONTRACT-PROVEN` (preuves **fantômes**, artefacts inexistants) à `PROVEN`/`PROVEN-LIVE` avec ses preuves réelles. **Même correction appliquée à `#23` (`project-workspace`)** : ses preuves `project-vertical.ts` et `contracts/project.ts` n'existent pas non plus, alors que la feature 014 l'a livré. Catalogue **73** tests verts après correction.
