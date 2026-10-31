# Specification Quality Checklist: socle Projet/Workspace gouverné

**Purpose**: valider la complétude et la qualité de la spec avant de la considérer close
**Created**: 2026-10-28
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — les exigences décrivent des garanties **observables** (statut, présence/absence de champ, indistinguabilité); l'architecture (dépôt, client, route) est renvoyée aux § Architecture/Entités.
- [x] Centrée sur la valeur — l'objet **structurant** du produit (l'espace de travail) cesse d'être le seul objet non protégé.
- [x] Lisible par un non-technicien — les histoires sont des parcours d'opérateur (« mon espace », « celui des autres »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Success Criteria, Assumptions).

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — l'ambiguïté réelle (état du journal Drizzle) a été **tranchée par mesure**, pas par discussion.
- [x] FR testables — FR-001..FR-013 ↔ assertions de `src/app/api/projects/route.test.ts`, `src/lib/projects/project-input.test.ts`, `src/lib/projectsClient.test.ts` et `scripts/verify-projects-live.ts`.
- [x] SC mesurables — 401 sans session, 0 fuite inter-tenant, 0 slug client, 1 seule ligne pour un nom recréé, 0 résidu.
- [x] SC agnostiques technologiquement — aucun framework, aucune route nommée dans les SC.
- [x] Scénarios d'acceptation définis — US1 (4), US2 (4), US3 (3).
- [x] Cas limites identifiés — session expirée/révoquée, corps non-JSON, `limit` hors bornes, cross-site, nom non latin, collision de slug, changement de session, runtime injoignable.
- [x] Périmètre borné — **exclus** : interface de gestion à l'écran, `/api/missions` et `/api/artifacts` legacy, réparation du journal, cascade de suppression.
- [x] Dépendances et hypothèses identifiées — `resolveAuth`/`requireScope`/`runGuarded`/`assertTrustedOrigin`/`mustParse`, `kernel_tenants`/`kernel_principals`, journal `drizzle.__drizzle_migrations`.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation observable (test unitaire, contrat de route ou assertion live).
- [x] Les parcours principaux sont couverts — lire, créer, recréer, supprimer, ne pas voir les autres.
- [x] Les résultats mesurables sont atteints (voir § Notes).
- [x] Aucun détail d'implémentation ne fuit dans les FR.

## Notes

- **Écart méthodologique assumé** : implémentation **avant** artefacts. La demande portait sur la fermeture d'une faille mesurée; la spec a été écrite juste après à partir des faits. Aucun FR n'a été inventé pour justifier le code : chaque FR décrit une garantie déjà tenue et déjà testée.
- **Portes passées** : `tsc --noEmit` **EXIT 0** ; vitest complet **1062 passed / 22 skipped / 0 failed** (91 fichiers) ; **40** nouveaux tests ; `scripts/verify-projects-live.ts` **27 assertions, 100 % OK** sur Neon réel (T-A…T-I + nettoyage, résidu 0) ; vif `127.0.0.1:3000` : `GET`/`POST`/`DELETE` sans cookie → **401**.
- **Fausses alertes corrigées** : `EXPECTED_TABLES` recalé sur les **19** tables réellement présentes (`kernel_mission_steps` → `kernel_orchestrated_mission_steps`, ajout de `rag_chunks`, `kernel_mission_approvals`, `kernel_projects`) ; journal qualifié `drizzle.__drizzle_migrations`. Bandeau mesuré après correctif : **Schéma 19/19**, **Migrations 9**, les deux `ok`.
- **Limite honnête sur la preuve** : le chemin authentifié a été prouvé **en process** (handlers de route importés, cookies de session réels, base Neon réelle). Le navigateur de preuve ne disposait d'**aucune** session (`reason:"no_cookie"`, démo désactivée) et aucun identifiant ne lui a été fourni : la preuve **navigateur** du parcours projet reste **NON_PROVEN**, faute de session — ce n'est pas une preuve manquante du code, c'est une preuve manquante d'écran.
- Items incomplets : aucun.
