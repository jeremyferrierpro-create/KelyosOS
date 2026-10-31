# Feature Specification : Production gouvernée — livrables, temps passé, avancement (mini-vue additive dans Espaces)

**Feature Branch**: `019-production-gouvernee`
**Created**: 2026-10-29
**Status**: spécifiée — voir `specs/REGISTRE.md` § P054
**Input**: User description : « Production #16 — suivi de production : livrables, temps, progression, adossé aux Projets (#23, livré) et aux Artefacts (#25, prouvé en vif), isolé par tenant, rendu à l'écran. »
**Déclencheur** : chaîne de dépendances G3 (`docs/kelyos-transformation/PLAN-IMPLEMENTATION-GLOBAL.md` §4). Le moteur `#16 production-engine` est déclaré `PLANNED` / `NOT_PROVEN` avec `evidence: []` depuis la récitation de G1 : ses preuves d'inventaire du 28/10 (`production-vertical.ts`, `/api/production/summary`) étaient des **fantômes mesurés**, levés en feature 017. Cette unité le **construit**, elle ne le rebranche pas.

## Contexte et terrain mesuré (2026-10-29)

| Mesure | Valeur constatée |
|--------|------------------|
| Routes `/api/production/*` | **aucune** : 20 groupes de routes dans `src/app/api` (`artifacts`, `auth`, `chat`, `cockpit`, `cognitive`, `crm`, `dwwm`, `erp`, `image`, `memory`, `missions`, `planner`, `projects`, `rag`, `runtime`, `search`, `session`, `settings`, `storage`), aucun `production` |
| Tables de production | **aucune** : `pgTable(` dans `src/lib/db/schema.ts` = 25 tables, zéro domaine production (`prd_*` = 0 occurrence) |
| Preuves catalogue du moteur `#16` | `evidence: []` — `production-vertical.ts` et `/api/production/summary` n'existent pas |
| Dépendance `#23 project-workspace` | **livrée** (P049) : table `kernel_projects`, portées `project:read`/`project:write`, `src/lib/projects/repository.ts`, `scripts/verify-projects-live.ts` (27/27) |
| Dépendance `#25 artifact-document` | **PROUVÉE EN VIF** (P050 + relevé G1) : table `artifacts` avec `tenant_id` + `kernel_project_id` composites, cycle de vie gouverné, intégrité SHA-256, `scripts/verify-persistence-live.ts` (34/34) |
| Application ARIA cible | « Espaces » (`src/components/apps/Workspaces.tsx`) **existe déjà** et est `PROVEN-LIVE` (P049/P050) — la production y entre comme **vue additive**, pas comme mini-app nouvelle |
| Portées existantes | `SCOPE.projectRead/Write`, `crmRead/Write`, `erpRead/Write` — rien de `production:*` |
| Temps/durée dans le dépôt | **jamais manipulés** : la discipline « entier, jamais de flottant » de l'ERP (`centimes`, `centièmes`) s'applique ici aux **minutes entières** |

## User Scenarios

### US1 — Un livrable rattaché à mon espace, daté, avec un état (P1)

1. **Given** un projet (`kernel_projects`) de mon tenant, **When** je crée un livrable (titre, échéance facultative, état initial `à faire`), **Then** il est enregistré **rattaché à ce projet et à mon tenant**, avec un identifiant, et ne porte **aucun** pourcentage d'avancement saisi.
2. **Given** deux projets de deux tenants différents, **When** je tente de rattacher un livrable au projet de l'autre, **Then** c'est **inreprésentable en base** (clé étrangère composite `(tenant_id, project_id)`) et refusé `404` avant écriture.
3. **Given** un livrable, **When** j'en change l'état (`à faire` → `en cours` → `terminé`, ou `bloqué`), **Then** la transition est validée par une **fonction pure** appliquée à l'état réellement en base, et l'historique d'états porte l'horodatage.

### US2 — L'avancement se **calcule**, il ne s'affirme pas (P1)

1. **Given** un projet à 4 livrables dont 1 `terminé`, 1 `en cours`, 2 `à faire`, **When** je lis l'avancement, **Then** il vaut **25 %** — déduit des **états des livrables**, jamais stocké ni saisi.
2. **Given** un projet sans aucun livrable, **When** je lis l'avancement, **Then** il vaut **0 %** (et non une erreur ni un `NaN` : diviser par zéro livrable est un cas défini, pas un plantage).
3. **Given** un livrable qui passe `terminé` → `en cours` (reprise), **When** je relis l'avancement, **Then** il **redescend** — un avancement figé en base mentirait après un retour arrière.

### US3 — Le temps passé se **totalise** depuis des entrées entières (P1)

1. **Given** un projet, **When** j'enregistre une entrée de temps (durée en **minutes entières**, date, rattachée à un livrable ou au projet seul), **Then** le cumul lu est la **somme des entrées**, en minutes, sans flottant.
2. **Given** une durée négative, nulle ou non entière en minutes, **When** j'enregistre, **Then** `400` — on ne compte pas un temps absent ni un demi-minute flottant qui ne recalcularait pas pareil.
3. **Given** une entrée de temps rattachée à un livrable d'**un autre projet**, **When** le dépôt écrit, **Then** la cohérence composite `(tenant_id, project_id, deliverable_id)` refuse (`23503` remonté en `404`, pas en `500`).

### US4 — Un livrable peut pointer un artefact réel, pas un artefact d'un autre (P1)

1. **Given** un artefact de mission (#25) de mon tenant, **When** j'attache cet artefact comme preuve de livraison d'un livrable, **Then** le lien est accepté et relu, et l'artefact garde son intégrité propre (SHA-256 côté #25, inchangé ici).
2. **Given** un artefact appartenant à un autre tenant, **When** je tente de l'attacher, **Then** `404` — **indistinguable** d'un artefact inexistant, et aucune jointure inter-tenant ne se forme.
3. **Given** un livrable attaché à un artefact, **When** l'artefact est supprimé, **Then** le lien est **mis à `null`** (le livrable survit, son état propre n'est pas effacé par le nettoyage d'un stockage).

### US5 — Rien de ce qui est production ne fuit hors de son tenant (P1)

1. **Given** deux tenants avec des livrables et des temps, **When** chacun liste, **Then** nul ne voit le projet, le livrable ou la durée de l'autre, et l'export JSON ne porte **ni** `tenantId` **ni** `createdBy`.
2. **Given** un livrable d'un autre tenant, **When** je le cible par son identifiant en `PATCH`/`DELETE`, **Then** `404` — indistinguable d'un livrable inexistant.
3. **Given** une lecture d'avancement **sans session**, **When** elle arrive, **Then** `401` ; une écriture **cross-site** → `403` **avant** toute résolution de session.

### US6 — Production lisible à l'écran, dans Espaces (P1)

1. **Given** une session ouverte, **When** j'ouvre la vue « Production » d'un espace, **Then** je vois ses livrables, leurs états, son avancement **calculé** et son temps cumulé — lus par les routes gouvernées.
2. **Given** un refus serveur (rattachement cross-tenant, durée invalide, transition interdite), **When** il arrive, **Then** l'écran affiche le **message du serveur tel quel**, et non un succès silencieux.
3. **Given** l'écran, **When** il affiche un avancement ou un cumul, **Then** il utilise la **même fonction pure** que le serveur — aucune arithmétique d'avancement ou de temps n'est réécrite côté navigateur.

## Edge Cases

- corps non JSON → `400` ; `state` inconnu → `400` ; échéance non ISO → `400`.
- avancement d'un projet à **0 livrable** → `0 %` défini, jamais `NaN` ni erreur.
- durée `0`, négative, ou non entière en minutes → `400` ; durée > borne (une journée de travail raisonnable) → `400` : un « temps » de 100 000 minutes est une saisie erronée, pas une donnée.
- livrable sans projet → `400` (un livrable n'existe que rattaché à un espace) ; projet d'un autre tenant → `404`.
- `?id=` non UUID → `400` ; cross-site sur écriture → `403` **avant** session ; sans session → `401`.
- liste sans limite respectée → `400` ; liste **tronquée** (borne atteinte) → **dite** (`limit`, `truncated`), l'avancement affiché ne couvre alors que la liste servie.
- suppression d'un projet portant des livrables → **cascade** maîtrisée côté dépôt (les livrables et entrées de temps du projet suivent), cohérente avec `kernel_projects` (P049).

## Requirements

### Fonctionnelles

- **FR-001** — Un livrable appartient à exactement un tenant **et** à un projet gouverné de ce tenant (`kernel_projects`) ; il porte un titre, un état parmi un **cycle défini**, une échéance facultative, et éventuellement un lien vers un artefact (#25) du **même tenant**.
- **FR-002** — Une entrée de temps appartient à un tenant et à un projet ; elle porte une **durée en minutes entières positives**, une date, et peut être rattachée à un livrable de ce projet.
- **FR-003** — Tout temps est manipulé en **entiers de minutes**. Aucun flottant n'entre dans un cumul ; la comparaison des calculs server↔écran se fait sur la **même fonction pure**.
- **FR-004** — L'**avancement** d'un projet (`0 %`..`100 %`) est **dérivé** des états de ses livrables à la lecture ; aucun pourcentage n'est stocké ni accepté d'un client. Un projet sans livrable est à `0 %` (cas défini).
- **FR-005** — Le cycle de vie d'un livrable (`à faire` → `en cours` → `terminé`, `bloqué` à tout moment, reprise autorisée) est décidé par une **fonction pure de transition** appliquée à la valeur réellement en base.
- **FR-006** — Le lien livrable → artefact (#25) est **optionnel** et contraint au **même tenant** ; la suppression de l'artefact met le lien à `null` sans supprimer le livrable.
- **FR-007** — Un agrégat de production (avancement + temps cumulé + compte par état) est lisible par projet, calculé par la **même fonction pure** côté serveur et côté écran.
- **FR-008** — Les portées `production:read`/`production:write` sont exigées **côté serveur**, distinctes de `project:*`, `crm:*`, `erp:*`, accordées par la migration uniquement aux principaux portant déjà `project:write`.
- **FR-009** — Le tenant est le **premier paramètre** de chaque fonction du dépôt, et les clés étrangères `(tenant_id, …)` composées rendent un rattachement inter-tenant (projet, livrable, artefact) **inreprésentable**.
- **FR-010** — Lecture d'un livrable/entrée : `404` pour un objet absent **comme** pour un objet d'autrui ; l'enveloppe et la projection ne divulguent aucun identifiant de tenant.
- **FR-011** — La vue « Production » est **additive** : rendue dans l'application « Espaces » existante (`Workspaces.tsx`), aucune nouvelle coquille d'OS, aucun nouveau thème, aucune `AppId` nouvelle.
- **FR-012** — Une liste tronquée est **dite** : si le nombre de lignes servies atteint la borne de pagination, l'écran annonce que l'avancement/le cumul ne couvrent que cette liste.

### Non fonctionnelles

- **FR-013** — La pagination demandée par un client **ne peut pas** dépasser la borne de la route : la borne est exprimée à un seul endroit (`PAGINATION_MAX_LIMIT`), et un test **compare** les deux et rougit si elles divergent (patron hérité du défaut CRM corrigé en 018).
- **FR-014** — La migration est **additive et idempotente**, écrite à la main ; `drizzle/meta/_journal.json` n'est pas touché ; aucun objet existant n'est modifié ni supprimé.
- **FR-015** — Aucun LLM dans le domaine (`ADR-0001`) : durées, cumul, avancement et transitions sont des fonctions pures et déterministes.
- **FR-016** — La preuve live est exécutée contre **Neon réel**, avec tenants éphémères, assertions étiquetées, nettoyage et **résidu zéro vérifié**.
- **FR-017** — Aucune régression : `runGovernedOrchestrated`, `state-machine.ts`, le journal LOT 16, et les cycles `#23`/`#25` déjà `PROVEN-LIVE` restent intacts ; l'ajout de la vue est strictement additif dans `Workspaces.tsx`.

## Entités

`prd_deliverables` (tenant_id, project_id → `kernel_projects`, title, state `todo|doing|done|blocked`, due_on facultatif, artifact_id → `artifacts` **même tenant** facultatif, created_at/updated_at) · `prd_time_entries` (tenant_id, project_id, deliverable_id **facultatif et cohérent**, minutes `int > 0`, logged_on, note) · `prd_deliverable_events` (tenant_id, deliverable_id, from_state, to_state, at — historique d'état horodaté). L'**avancement** et le **cumul** ne sont **pas** des colonnes : ce sont des projections calculées.

## Architecture (repliée sur le patron en vigueur — les cinq étages)

module **PUR** (`src/lib/production/{states,progress,time,production-input}.ts`) → dépôt **tenant-first** (`src/lib/production/repository.ts`) → routes **gouvernées** (`/api/production/projects/[id]/deliverables`, `…/time-entries`, `…/summary`) → **client pur** (`src/lib/productionClient.ts`) → **vue additive** rendue dans `src/components/apps/Workspaces.tsx` (onglet/section « Production »). Le tenant vient de la session ; `mustParse` supprime les clés inconnues ; la pagination est bornée à `PAGINATION_MAX_LIMIT`.

## Success Criteria

- `tsc --noEmit` ⇒ **EXIT 0** ; suite Vitest ⇒ **0 échec**, aucune régression hors production (socle 1385 maintenu + apports production).
- Preuve live `scripts/verify-production-live.ts` : **100 % d'assertions OK**, rejouable, **résidu zéro**.
- **0** livrable lisible entre tenants ; **0** rattachement inter-tenant (projet, livrable, artefact) ; **0** pourcentage stocké ; **0** durée non entière ; **0** plafond de pagination dépassé par un client ; avancement d'un projet à 0 livrable = **0 %** (jamais `NaN`).
- Le moteur `#16` du catalogue passe de `PLANNED`/`NOT_PROVEN`/`evidence: []` à un statut **mesuré** (`PROVEN`/`PROVEN-LIVE`) avec ses preuves réelles — et l'invariant G1 (`evidence.test.ts`) doit rester vert, la liste épinglée `withoutExactProof` amputée de `#16`.

## Out of Scope

Facturation et encaissements (`#15`, livré 018) · ordres de production manufacturière, nomenclatures (BOM), planification à contraintes · Gantt interactif et dépendances inter-livrables (aucune donnée de production ne les justifie avant ce socle) · imputation de coûts et rentabilité (dépend de #15 + #16 réunis, traité plus tard) · relances automatiques et notifications d'échéance (`#27`/`#8`, feature 021) · **preuve navigateur** de la vue Production (aucun écran capturé — déclarée `NON_PROVEN`, comme en 016/018) · i18n autre que français.

## Assumptions

- Un livrable n'existe que **rattaché à un projet gouverné** (`kernel_projects`) : la production est une **vue du travail d'un espace**, pas un registre flottant. C'est ce que le mandat attache à « Espaces » (PLAN §4).
- Le temps est compté en **minutes entières** : granularité réellement saisissable par une agence, et qui garde toute l'arithmétique en entiers (aucun `0.5 h` flottant).
- L'avancement est **purement dérivé** des états : aucun effort de synchronisation, aucun risque d'un pourcentage qui ment le lendemain.
- Le lien livrable → artefact **réutilise** #25 sans le redéfinir : #25 gère stockage et intégrité, #16 ne fait que **pointer** une preuve de livraison du même tenant.
- La production **n'est pas** une mini-application nouvelle (§8 du mandat ne la liste pas) : elle est une **section additive** d'« Espaces », montée dans `Workspaces.tsx`.
