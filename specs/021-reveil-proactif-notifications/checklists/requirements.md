# Specification Quality Checklist: Réveil borné — notifications gouvernées + Proactive Engine

**Purpose**: valider la complétude et la qualité de la spec **avant** `/speckit.plan`
**Created**: 2026-10-29
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] Pas de HOW imposé dans les FR — chaque exigence est une **garantie observable** : signal dérivé d'une ligne relue, zéro création d'exécutable par un scan, zéro redite sur le même état, source non lue **dite**, alerte lue qui ne reparaît pas, objet clos qui est **révoqué**. Le découpage en modules/fichiers est renvoyé au § Architecture.
- [x] Centrée sur la valeur — l'opérateur **n'a plus à chercher** où ça coince : une échéance passée, un livrable bloqué, une décision humaine en attente remontent d'eux-mêmes. Mesuré à l'ouverture : **7** producteurs de toasts, **0** qui lisent la base.
- [x] Lisible par un non-technicien — les histoires sont des parcours (« le cockpit me dit ce qui est dû », « signaler n'est pas exécuter », « ce que j'ai écarté ne revient pas »).
- [x] Sections obligatoires présentes (Contexte mesuré, User Scenarios, Edge Cases, Requirements, Entités, Architecture, **Décisions**, Success Criteria, Out of Scope, Assumptions).
- [x] Terrain **mesuré avant écriture** : **0** table de notification sur 28 `pgTable(`, **0** scheduler serveur sur 6 `setInterval(` (tous client), **6** lectures de domaine déjà gouvernées citées fichier+ligne, **7** colonnes d'échéance/blocage réellement en base, portées et grants épinglés par test localisés.

## Requirement Completeness

- [x] Aucun marqueur `[NEEDS CLARIFICATION]` — l'arbitrage **D7** est **tranché par mesure** et écrit au § Décisions : (a) réveil **à la demande bornée**, pas de cron (l'infrastructure fait défaut, mesuré) ; (b) le retard reste **dérivé**, la table ne persiste que le fait d'avoir signalé ; (c) portée `notification:*` nouvelle, accordée **serveur-seule**, avec les deux tests épinglés mis à jour **en même temps** ; (d) pas de diffusion hors écran (`delivery_failed` contrat non exercé, unité 022).
- [x] FR testables — FR-001..FR-017 ont chacun une acceptance câblable : égalité avec `overdueDays()` rappelée (pas recodée), comptages `kernel_missions`/`_events`/`_approvals` **identiques avant/après** scan, second scan → `created = 0` (et deux scans concurrents idem), `skippedSources` rendu sans `erp:read`, `404`/liste vide cross-tenant, `truncated: true` au plafond, `revoked_at` posé sur objet clos.
- [x] SC mesurables — 0 exécution déclenchée par un scan, 0 redite, 0 alerte orpheline non révoquée, 0 source non lue tue, 0 fuite inter-tenant, 0 contenu sensible dans un libellé, résidu zéro.
- [x] SC agnostiques technologiquement — les critères de succès ne nomment ni table ni fournisseur ; les noms de tables/colonnes vivent dans § Entités et § Architecture.
- [x] Scénarios d'acceptation définis — US1 (4), US2 (3), US3 (3), US4 (3), US5 (3), US6 (3).
- [x] Cas limites identifiés — jour qui change, `due_on` NULL, date illisible, scans simultanés (contrainte unique en base), suppression de la ligne source, portée d'écriture absente, passerelle horaire UTC, plafond dépassé, base indisponible.
- [x] Périmètre borné — **exclus** : canal de diffusion (mail/push), scheduler/cron, exécution ou approbation automatique, règles éditables par l'utilisateur, `AppId` nouvelle, preuve navigateur capturée, modification de la machine à états ou de la garde #09.
- [x] Dépendances et hypothèses identifiées — `erp/repository.listDocuments` + `deriveDocumentState`, `projects/repository.listProjects`, `production/repository.listDeliverables` + `deriveDeliverableState`, `kernel/missionstore.listForTenant`, `kernel/approvalstore.listForMission`, `kernel/orchestrated-store.listOrchestratedMissions`, `crm/repository.listDeals`, `erp/schedule` (arithmétique rappelée), `SCOPE`/`DEMO_SCOPES`/`OWNER_SCOPES`, `Notifications.tsx`/`useOS`.

## Feature Readiness

- [x] Chaque FR a un critère d'acceptation identifiable, câblable dans `tasks.md`.
- [x] Les parcours principaux sont couverts — ouvrir le centre → scanner → lire les signaux dérivés → marquer lu/écarter → relire après rechargement → voir les bornes et les sources non lues.
- [x] Les résultats mesurables sont définis (Success Criteria SC-001..SC-008).
- [x] Aucun détail d'implémentation ne fuit dans les FR.
- [x] **Honnêteté de statut** : la preuve navigateur est déclarée hors périmètre ; `#8` et `#27` ne seront relevés dans le catalogue que sur les preuves **réellement** produites ; `delivery_failed` restera **non exercé** et écrit comme limitation ; l'absence de scheduler est **dite**, non compensée par une simulation de réveil.

## Notes

- Spec **prête pour `/speckit.plan`** (plan et modèle de données **repliés** dans `spec.md`, comme 014/015/016/018/019/020). Les valeurs d'exécution mesurées seront consignées à la clôture, après preuve live `scripts/verify-notifications-live.ts` et porte suite.
- Règle d'admission FR-004 : la feature est inscrite dans `specs/REGISTRE.md` (index **P056**) **avant** `/speckit.plan`.
