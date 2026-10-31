# Specification Quality Checklist: Production gouvernée — livrables, temps, avancement

**Purpose**: valider la complétude et la qualité de la spec **avant** `/speckit.plan`
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences décrivent des garanties **observables** (rattachement tenant+projet, avancement dérivé, durée entière, 404 indistinguable, liste tronquée dite) ; l'architecture (modules purs, dépôt, routes, client, vue additive) est renvoyée au § Architecture.
- [x] Centrée sur la valeur — un opérateur voit **l'avancement réel** et le **temps réellement passé** de ses espaces, rattachés à son tenant, branchés sur les artefacts déjà prouvés (#25). Le moteur `#16` n'existait que sur le papier (preuves fantômes levées en feature 017).
- [x] Lisible par un non-technicien — les histoires sont des parcours d'opérateur (« mon livrable », « mon avancement se calcule tout seul », « je ne vois pas le travail de l'autre », « une heure, c'est 60 minutes entières »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Architecture, Success Criteria, Out of Scope, Assumptions).
- [x] Le terrain est **mesuré avant écriture** (routes/tables/portées/ dépendances #23 et #25), pas supposé.

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — les choix structurants ont été **tranchés par mesure et par le mandat** : (a) `#16` n'a ni fichier ni route, donc il faut le **construire** ; (b) la production **n'est pas** une mini-app nouvelle (§8 du mandat ne la liste pas) mais une **vue additive d'Espaces** ; (c) l'avancement et le cumul sont **dérivés**, jamais stockés ; (d) le temps est en **minutes entières**.
- [x] FR testables — FR-001..FR-017 auront chacun une acceptance observable (test unitaire pur, contrat de route ou assertion live) au moment de `tasks.md`.
- [x] SC mesurables — 401 sans session, 403 cross-site, 0 fuite inter-tenant, 0 pourcentage stocké, 0 durée non entière, avancement 0-livrable = 0 % (jamais `NaN`), 0 plafond de pagination dépassé, 0 résidu.
- [x] SC agnostiques technologiquement — aucune table ni framework nommés dans les SC.
- [x] Scénarios d'acceptation définis — US1 (3), US2 (3), US3 (3), US4 (3), US5 (3), US6 (3).
- [x] Cas limites identifiés — session expirée, cross-site, `state` inconnu, échéance non ISO, durée `0`/négative/non entière/hors borne, projet sans livrable, livrable sans projet, artefact d'un autre tenant, suppression d'un artefact lié, `limit` hors borne, liste tronquée.
- [x] Périmètre borné — **exclus** : BOM/ordres de fabrication, Gantt à dépendances, imputation de coûts (dépend #15+#16), relances/notifs (#27/#8), preuve navigateur.
- [x] Dépendances et hypothèses identifiées — `runGoverned`/`resolveAuth`/`requireScope`/`assertTrustedOrigin`/`mustParse`/`PaginationSchema`/`PAGINATION_MAX_LIMIT`, `kernel_projects` (#23), `artifacts` (#25), `kernel_tenants`/`kernel_principals`, portées `production:*` accordées par la migration, `Workspaces.tsx` comme surface de montage additive.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation observable identifiable (à câbler dans `tasks.md`).
- [x] Les parcours principaux sont couverts — créer un livrable rattaché à mon espace, le faire progresser, lire un avancement calculé, logger du temps, pointer un artefact, ne pas voir le travail des autres.
- [x] Les résultats mesurables sont définis (Success Criteria).
- [x] Aucun détail d'implémentation ne fuit dans les FR.
- [x] L'**honnêteté de statut** est respectée : la preuve navigateur est déclarée hors périmètre/`NON_PROVEN` ; `#23`/`#25` sont réutilisés tels que prouvés, pas re-redéclarés.

## Notes

- Spec **prête pour `/speckit.plan`**. Les valeurs **mesurées** d'exécution seront consignées dans une section § Notes au moment de la clôture (comme en 016/018), après preuve live et porte suite.
- Règle d'admission FR-004 : la feature est inscrite dans `specs/REGISTRE.md` (index P054) **avant** `/speckit.plan`.
