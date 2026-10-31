# Tâches : 023 · P058 · G7 — un seul parcours relie les applications

**Entrée** : `spec.md` (20 FR) + `plan.md` (D1–D8). **Aucune migration.** Ordre = ordre d'exécution.

## Phase 1 — Contrat de navigation (pur)

- [x] T001 `src/lib/navigation/target.ts` : `NavTarget` (`to`, `kind`, `id`, `label`, `epoch`, `at`),
      `NAV_TARGET_KINDS` fermé, `buildNavTarget` (UUID obligatoire, libellé borné à 120, epoch entier ≥ 0),
      `navTargetApplies(target, appId, epoch)`. Aucune I/O, aucun import React. (FR-001, FR-002, D1/D4)
- [x] T002 `src/lib/navigation/target.test.ts` : liste fermée, UUID refusé si absent/malformé, libellé
      trimmé/tronqué, cible d'un autre `AppId`, cible d'un autre epoch, `at` par défaut.
- [x] T003 `src/lib/erp/lineage.ts` : `lineageOf(documents, doc)` → `{ quote, invoices }` sur
      `sourceQuoteId`, sans déduire une pièce absente de la liste. (FR-008)
- [x] T004 `src/lib/erp/lineage.test.ts` : devis d'origine trouvé, factures issues multiples, pièce
      absente → `null` (aucune invention), auto-référence ignorée.

## Phase 2 — État éphémère et hook

- [x] T005 `src/store/useOS.ts` : `navTarget: NavTarget | null`, `openApp(appId, target?)` (une seule
      fenêtre, FR-003), `consumeNavTarget(appId, epoch)` (une fois, purge si epoch différent),
      `clearNavTarget()`, purge à la fermeture de la fenêtre ciblée. `partialize` inchangé (jamais persisté).
- [x] T006 `src/store/useOS.nav.test.ts` : ouverture ciblée sans doublon de fenêtre, consommation unique,
      seconde consommation → `null`, epoch différent → `null` et cible purgée, fermeture → purge.
- [x] T007 `src/lib/navigation/useNav.ts` : hook client `{ epoch, navTarget, go(to, kind, id, label), take(appId) }`.
      `go` refuse (retour `false`) une cible invalide au lieu d'ouvrir une fenêtre sans repère.

## Phase 3 — Filtre de lecture additif `projectId`

- [x] T008 `src/lib/erp/repository.ts` : `filter.projectId` → `eq(erpDocuments.kernelProjectId, …)`,
      ajouté aux conditions existantes (tenant inchangé). (FR-006/FR-007, D3)
- [x] T009 `src/app/api/erp/documents/route.ts` : lecture de `projectId`, `UUID_RE` sinon `400`, passage au
      dépôt ; le reste des filtres et l'`asOf` inchangés.
- [x] T010 `src/app/api/erp/documents/route.test.ts` : `projectId` transmis, UUID invalide → 400 sans appel
      dépôt, combinaison `kind`+`projectId` conservée.
- [x] T011 `src/lib/erpClient.ts` : `projectId` dans `listDocuments(limit, filter)` (URL, jamais le tenant).
- [x] T012 `src/lib/erpClient.test.ts` : `projectId` présent dans l'URL, `tenantId` absent.

## Phase 4 — CRM

- [x] T013 `Crm.tsx` : bouton par contact → Facturation (`contact`), bouton par affaire → Facturation
      (contact de l'affaire, D2) ; libellés accessibles (`aria-label`).
- [x] T014 `Crm.tsx` : consommation `contact` (onglet Contacts, repère, préremplissage du formulaire
      d'affaire) et `deal` (onglet Pipeline, repère) ; bandeau nommant la cible + action de retrait ;
      `epoch` dans le chargement + purge des sélections. (FR-004, FR-011, FR-019)

## Phase 5 — Facturation

- [x] T015 `Facturation.tsx` : état de filtre issu de la cible (`contact` / `project`) ; `load` appelle
      `listDocuments` avec le filtre ; bandeau « Documents de … » + « Tout afficher » + « Nouveau document
      pour … » ; message explicite pour `deal`/`deliverable`. (FR-005, FR-012, FR-016)
- [x] T016 `Facturation.tsx` : sélecteur d'espace dans le formulaire de création (liste `/api/projects`,
      échec de lecture dit, pas masqué) et `projectId` transmis à `createDocument`. (FR-006)
- [x] T017 `Facturation.tsx` : dans le détail — lien contact → CRM, lien espace → Espaces, lignée
      `sourceQuoteId` (devis d'origine) et factures issues via `lineageOf` ; pièce absente de la liste dite
      « hors de la liste chargée ». (FR-005, FR-008)
- [x] T018 `Facturation.tsx` : cible `document` → ouverture du détail ; encours filtré annoncé comme
      partiel ; `epoch` dans le chargement + purge détail/règlements. (FR-011, FR-015, FR-020)

## Phase 6 — Espaces

- [x] T019 `Workspaces.tsx` : bouton par espace → Facturation (`project`) ; consommation `project` →
      repère + `productionFocusId` ; `epoch` dans le chargement + purge édition/confirmation. (FR-005, FR-011)
- [x] T020 `ProductionSection.tsx` : prop `initialOpen`, ouverture unique, purge des données à l'epoch.

## Phase 7 — Session sur les deux derniers écrans

- [x] T021 `MemoryPanel.tsx` : purge des résultats à l'epoch (aucun souvenir d'une identité précédente).
      (FR-011, FR-012)
- [x] T022 `MissionAudit.tsx` + `DecisionExplainer.tsx` : `epoch` dans les dépendances de lecture, contenu
      remis à zéro (un 401 est affiché tel quel).

## Phase 8 — Preuves

- [x] T023 `scripts/verify-navigation-live.ts` : contact → devis avec `projectId` → lecture filtrée par
      `contactId` et `projectId` → conversion → lignée (`sourceQuoteId`) ; refuse de conclure sans serveur.
- [x] T024 `e2e/navigation-parcours.spec.ts` : N1 CRM → Facturation (bandeau filtré), N2 Facturation → CRM
      (repère), N3 Espaces → Facturation (bandeau espace), N4 fermeture/reouverture sans doublon de fenêtre.
- [x] T025 Exécuter et consigner : `tsc --noEmit`, `vitest run` (fichiers touchés), `eslint` (fichiers
      touchés), script live si le serveur et la base répondent, E2E si le serveur répond. Ce qui n'a pas pu
      tourner est écrit comme NON EXÉCUTÉ, jamais comme réussi.
- [x] T026 `specs/REGISTRE.md` : P058 passe à « implémenté, preuves … » avec le détail exact des preuves
      exécutées ; `specs/023-parcours-unique-applications/checklists/requirements.md` reste la porte.

## Hors périmètre (rappel)

Aucune application de développement web, aucun connecteur `.env` (P061), aucune migration, aucun statut de
moteur relevé, aucun lien d'URL profond, aucun commit/push.
