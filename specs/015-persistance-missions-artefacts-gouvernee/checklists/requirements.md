# Specification Quality Checklist: persistance Missions/Artefacts gouvernée + espace éditable

**Purpose**: valider la complétude et la qualité de la spec avant de la considérer close
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences décrivent des garanties **observables** (statut, présence/absence de champ, indistinguabilité, intégrité de contenu) ; l'architecture (dépôts, routes, client, UI) est renvoyée au § Architecture.
- [x] Centrée sur la valeur — la **production** du travail de l'opérateur (missions et artefacts) cesse d'être la dernière donnée lisible et écrite par tout le monde ; l'espace de travail devient éditable.
- [x] Lisible par un non-technicien — les histoires sont des parcours d'opérateur (« ma mission », « mon espace », « celui des autres »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Architecture, Success Criteria, Assumptions, Limites).

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — l'ambiguïté réelle (les colonnes `project_id` sont-elles réutilisables ?) a été **tranchée par mesure** : la FK pointe vers la table legacy `projects`, donc non.
- [x] FR testables — FR-001..FR-020 ↔ `src/app/api/missions/route.test.ts` (14), `src/app/api/artifacts/route.test.ts` (15), `src/lib/persistenceClient.test.ts` (15), `src/lib/projects/projects-view.test.ts` (11), `src/app/api/projects/route.test.ts` (22) et `scripts/verify-persistence-live.ts`.
- [x] SC mesurables — 401 sans session, 0 fuite inter-tenant, 0 écriture legacy, contenu intégral + checksum conforme, 0 résidu.
- [x] SC agnostiques technologiquement — aucun framework, aucune route nommée dans les SC.
- [x] Scénarios d'acceptation définis — US1 (5), US2 (5), US3 (6).
- [x] Cas limites identifiés — session expirée, filtre non-UUID, `limit` hors bornes, cross-site, mission sans espace, gros artefact, purge objet, hydratation dégradée, renommage à l'identique, double soumission.
- [x] Périmètre borné — **exclus** : synchronisation temps réel du miroir objet, cascade applicative de suppression, réparation du journal `0009`/`0010`/`0012`, preuve navigateur.
- [x] Dépendances et hypothèses identifiées — `resolveAuth`/`requireScope`/`runGuarded`/`assertTrustedOrigin`/`mustParse`, `kernel_tenants`/`kernel_projects`, portées `mission:*` déjà accordées.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation observable (test unitaire, contrat de route ou assertion live).
- [x] Les parcours principaux sont couverts — créer une mission dans un espace, enregistrer sa production, la relire, ne pas voir les autres, éditer son espace.
- [x] Les résultats mesurables sont atteints (voir § Notes).
- [x] Aucun détail d'implémentation ne fuit dans les FR.

## Notes

- **Écart méthodologique assumé** : implémentation **avant** artefacts. La demande portait sur la fermeture d'une faille mesurée et le premier geste imposé était la mesure du terrain ; la spec a été écrite juste après à partir des faits. Aucun FR n'a été inventé pour justifier le code : chaque FR décrit une garantie déjà tenue et déjà testée.
- **Découverte par la mesure** : la feature 014 avait introduit une **régression réelle** — les identifiants de `kernel_projects` ne satisfont pas la FK legacy de `missions.project_id`, donc l'insertion d'une mission aurait été **refusée**. Le gel de `project_id` au profit de `kernel_project_id` corrige la panne en même temps qu'il ferme la faille.
- **Portes passées** : `tsc --noEmit` **EXIT 0** ; vitest complet **1125 passed / 22 skipped / 0 failed** (91 fichiers) ; **63** nouveaux tests ; migration **0016** appliquée (10 instructions, journal 10, `tenant_id` `NOT NULL`) ; `scripts/verify-persistence-live.ts` **34 assertions, 100 % OK** sur Neon réel (T-A…T-I + NET, 3 tenants éphémères supprimés, résidu 0).
- **Limite honnête sur la preuve** : le chemin authentifié est prouvé **en process** (handlers importés, cookies de session réels, base Neon réelle). La preuve **navigateur** du parcours « Espaces » reste **NON_PROVEN** — aucune session navigateur ne m'a été fournie. Ce n'est pas une preuve manquante du code, c'est une preuve manquante d'écran.
- **Refus prouvé sur le fil** (serveur de dev réel `127.0.0.1:3000`, sans cookie) : `GET`/`POST` missions, `GET`/`POST`/`DELETE` artefacts, `GET` projets → **401** `unauthorized` ; `POST` cross-site → **403** `forbidden` **avant** résolution d'identité.
- Items incomplets : aucun.
