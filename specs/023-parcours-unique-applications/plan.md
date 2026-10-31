# Plan d'implémentation : 023 · P058 · G7 — un seul parcours relie les applications

**Branche** : aucune (dépôt local, pas de branche créée par Spec Kit) · **Date** : 2026-10-29 · **Spec** : `specs/023-parcours-unique-applications/spec.md`

**Entrée** : spécification 023 (20 FR, 8 SC, D1–D8), registre `specs/REGISTRE.md` (P058 admise).

## Résumé

Relier les applications DÉJÀ présentes par un **contrat de navigation fermé et éphémère** (une cible typée,
consommée une seule fois, invalidée quand l'identité change), puis combler les **quatre discontinuités
mesurées** : aucun lien CRM → Facturation, aucun `projectId` envoyé par l'écran Facturation, aucune liste
de documents par espace, aucune lignée devis → facture affichée. Aucune migration, aucune table nouvelle,
aucune `AppId` nouvelle, aucun moteur nouveau : la chaîne `contact → document → espace → lignée` est déjà
représentable en base (feature 018).

## Contexte technique

- **Langage** : TypeScript strict, React 19 / Next 16 (App Router), Zustand 5.
- **Dépendances** : aucune ajoutée (ni routeur, ni lib de navigation).
- **Stockage** : PostgreSQL existant — `erp_documents.contact_id` (NOT NULL), `kernel_project_id` (nullable),
  `source_quote_id` (+ index partiel unique). **Aucune migration.**
- **Tests** : Vitest (unitaires/contrat, `fetch` et dépôt mockés), Playwright (parcours navigateur réel),
  script `verify-navigation-live.ts` (preuve live par HTTP + cookie de session).
- **Contraintes** : additif uniquement ; `tenant_id` premier argument du dépôt ; refus serveur rendu tel
  quel ; aucun calcul d'écran qui doublerait une fonction pure du domaine ; aucun commit/push.

## Contrôle de constitution

| Exigence | Application |
|---|---|
| VII — preuve avant affirmation | chaque affirmation de la spec porte une mesure (fichier:ligne) ; les preuves de sortie sont listées §8 |
| Isolation tenant par construction | la cible ne porte qu'un UUID opaque ; les routes existantes bornent au tenant ; un document/espace d'un autre tenant répond `introuvable` |
| Additif | un état éphémère dans `useOS`, un filtre de lecture, des boutons/panneaux dans les écrans existants |
| Pas de relance / pas d'écriture par navigation | FR-013 : aucun `go()` n'écrit ; les mutations restent les boutons existants |
| Catalogue non maquillé | FR-017 : aucun statut de moteur relevé par cette unité |
| Pas de commit/push sans demande | respecté |

**Verdict** : aucune violation à justifier.

## Structure (fichiers touchés)

```text
src/lib/navigation/
├── target.ts                 # contrat pur : NavTarget, buildNavTarget, navTargetApplies
├── target.test.ts            # liste fermée, UUID, libellé borné, epoch
├── useNav.ts                 # hook : go() / take() / epoch (client)
src/lib/erp/
├── lineage.ts                # lignée pure : devis d'origine + factures issues
├── lineage.test.ts
src/store/useOS.ts            # navTarget éphémère + openApp(appId, cible?) + consume + purge
src/store/useOS.nav.test.ts
src/app/api/erp/documents/route.ts        # filtre additif `projectId` (UUID validé)
src/app/api/erp/documents/route.test.ts   # contrat du filtre
src/lib/erp/repository.ts                 # conditions `kernel_project_id`
src/lib/erpClient.ts                      # `projectId` dans les paramètres de lecture
src/lib/erpClient.test.ts                 # le filtre voyage dans l'URL
src/components/apps/Crm.tsx               # liens vers Facturation + consommation (contact/affaire)
src/components/apps/Facturation.tsx       # consommation (contact/espace/pièce), filtre, sélecteur d'espace,
                                          #   lignée devis ↔ facture, liens vers CRM/Espaces
src/components/apps/Workspaces.tsx        # lien vers Facturation + consommation (espace)
src/components/apps/ProductionSection.tsx # ouverture ciblée + purge à l'epoch
src/components/apps/Notes.tsx | MemoryPanel.tsx | MissionAudit.tsx | DecisionExplainer.tsx # epoch
scripts/verify-navigation-live.ts         # preuve live de la chaîne
e2e/navigation-parcours.spec.ts           # parcours navigateur exigé
```

## Décisions d'implémentation (D1–D8 de la spec, rendues exécutables)

1. **D1 — contrat, pas routeur.** `NavTarget = { to: AppId; kind; id; label; epoch; at }`. `kind` ∈
   `contact | deal | project | document | deliverable` (liste fermée). `id` doit être un UUID.
   `label` est un texte d'affichage borné (120) — jamais une donnée de calcul.
2. **D2 — le contact est la clé.** Les liens CRM → Facturation visent `contact` ; une affaire vise son
   contact. Aucune colonne `deal_id` n'est ajoutée.
3. **D3 — l'espace se borne côté serveur.** `GET /api/erp/documents?projectId=<uuid>` : condition
   `kernel_project_id = $1` ajoutée aux conditions existantes. L'écran n'élague jamais une liste tronquée.
4. **D4 — l'epoch est l'unique invalidation.** `take(appId)` refuse une cible dont `epoch` diffère de
   l'epoch courant et la supprime. Les cinq écrans porteurs de données ajoutent `epoch` aux dépendances de
   leur chargement et vident leurs sélections (aucune donnée d'une identité précédente).
5. **D5 — la navigation n'écrit rien.** `go()` et `take()` ne touchent que l'état de fenêtres/zustand.
6. **D6 — pas d'`AppId` nouvelle.** Les liens utilisent `workspaces`, `crm`, `erp`.
7. **D7 — aucun statut de catalogue relevé.**
8. **D8 — les refus serveur restent verbatim** (`Document introuvable.`, `Espace introuvable.`, 401).

## Détails par écran

- **CRM** : bouton par contact « Ouvrir la facturation pour X » → `go("erp","contact",id,name)` ; bouton par
  affaire → même cible sur `contactId` (D2). Consommation : `contact` → onglet Contacts + repère visuel +
  préremplissage du formulaire d'affaire ; `deal` → onglet Pipeline + repère. Bandeau « Ciblé depuis une
  autre application » avec retrait du repère. Aucun filtre inventé.
- **Facturation** : consommation `contact` → liste **filtrée côté serveur** par `contactId` + bandeau
  « Documents de X » (actions « Tout afficher » / « Nouveau document pour X ») ; `project` → filtre
  `projectId` + bandeau « Documents de l'espace X » ; `document` → ouverture du détail si la pièce est dans
  la liste, sinon mention honnête « hors de la liste chargée » ; `deal`/`deliverable` → refus explicite.
  Formulaire : sélecteur d'espace (facultatif) qui envoie `projectId` (servi par `/api/projects`).
  Détail : lien contact vers le CRM, lien espace vers Espaces, lignée `sourceQuoteId` (devis d'origine) et
  factures issues. Encours : quand un filtre est actif, l'onglet DIT qu'il ne couvre que la portion filtrée.
- **Espaces** : bouton par espace « Voir la facturation de l'espace » → `go("erp","project",id,name)`.
  Consommation `project` → repère + ouverture de la section Production de cet espace (déjà additive).
- **Notes / Mémoire, Code / audit / décision** : l'epoch purge les résultats de recherche et relance/refuse
  la lecture — jamais de résultat d'une identité précédente.

## Plan de test

| Niveau | Preuve |
|---|---|
| Unitaire | `target.test.ts` (liste fermée, UUID, libellé, epoch) ; `lineage.test.ts` ; `useOS.nav.test.ts` (une seule fenêtre, consommation unique, cible d'un autre epoch refusée) |
| Contrat HTTP | `route.test.ts` : `projectId` transmis au dépôt, UUID invalide → 400 sans appel dépôt |
| Client | `erpClient.test.ts` : `projectId` dans l'URL, jamais `tenantId` |
| Live | `scripts/verify-navigation-live.ts` : contact → devis (projectId) → lecture filtrée → conversion → lignée |
| Navigateur | `e2e/navigation-parcours.spec.ts` : CRM → Facturation, Facturation → CRM, Espaces → Facturation |
| Statique | `tsc --noEmit`, `eslint` sur les fichiers touchés |

## Suivi de complexité

Aucune violation de constitution. Aucune dépendance nouvelle. Le seul ajout d'API est un paramètre de
lecture facultatif (`projectId`), sans effet sur les appels existants.
