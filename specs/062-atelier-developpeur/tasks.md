# Tasks: Suite d'applications de dev web (062 / P086)

**Input** : `spec.md` (8 FR), `plan.md` (audit mesuré + 4 phases).
**Corpus** : `D:\FORMATION\` = 20 modules / 45 279 fichiers.
**Existant** : Production web (042) hub · atelier #25 · specs/039 sandbox ·
`dwwm_modules` 11/11 · `dwwm_chunks` vide · `lib/apps/actions.ts` registre.

## Phase 1 — Inventaire & socle données (bloquant)

- [x] **T001** Migration `drizzle/0039_dwwm_module_catalog.sql` : table
  `dwwm_module_catalog` (`id`, `tenant_id` NULL=référentiel global,
  `module_slug` unique, `title`, `domain`, `file_count`,
  `competency_codes text[]` → AT1-C*/AT2-C*/MET-C1, `app_candidate`,
  `priority`, `ingested_at`, `created_at`). Patron `apply-0039.mjs`.
- [x] **T002** `src/lib/dwwm/module-catalog.ts` (pur) : les 20 modules
  mesurés → slugs, domaines, codes compétences, app candidate, priorité.
  Source de vérité unique lue par seed + UI.
- [x] **T003** Seed `scripts/seed-dwwm-catalog.ts` : upsert des 21 lignes
  depuis T002 en base réelle ; idempotent (rejeu = même état).
- [x] **T004** `scripts/ingest-dwwm-chunks.ts` : ingestion **bornée et
  priorisée** des modules GIT/DOCKER/SQL/CONCEPTION/html_css/JAVASCRIPT
  dans `dwwm_chunks` (module_code = slug catalogue ou code AT le plus
  proche) — chunking texte simple, token_count, pas d'embedding v1
  (embeddingLocal plus tard), hygiène secrets avant stockage.
- [x] **T005** Route `GET /api/dwwm/catalog` (`runtime:read`) : liste les
  modules + statut d'ingestion ; `POST /api/dwwm/catalog/reindex`
  (`tool:execute`) pour rejouer T003/T004.

## Phase 2 — Noyau suite (premières apps prouvables)

- [x] **T006** Groupe dock « Développement » dans `apps.ts` (AppId
  `dev` unique, composant `DevPanel` git+SQL) + alias vocaux FR — fait
  le 16/11 : une fenêtre « Dev » sobre plutôt qu'une app par outil.
- [x] **T007** `dev.git` : route `GET /api/dev/git/status` (`project:read`)
  → `src/lib/dev/workspace-tools.ts` (gitStatus lecture seule, racine
  résolue via `resolveRootForMission` specs/039) ; UI `DevPanel`.
  Prouvé live : branche/dirty/untracked réels (9/9 checks).
- [x] **T008** `dev.db` : route `GET /api/dev/db/schema` (`project:read`)
  → inventaire des tables des .sql du workspace — **pas de connexion
  base, aucune exécution DDL** ; prouvé live (3 tables détectées).
- [x] **T009** Intents `dev.git.status` + `dev.db.schema` dans
  `lib/apps/actions.ts` (read auto `project:read`) + handlers
  `app-actions.ts` + patterns vocaux dans `VoicePanel` (« statut git »,
  « tables/base de données ») + alias app « dev ».

### P1.5 — Extraction PDF (fait le 16/11)

- [x] `src/lib/dwwm/pdf-extract.ts` (pdfjs-dist) branché dans
  `scripts/ingest-dwwm-chunks.ts` ; ingestion réelle : **127 fichiers,
  1 289 chunks** (docker=400, javascript=399, html_css=209,
  conception=132, git=84, sql=65). Avertissements polices pdfjs
  non bloquants consignés ; modules non prioritaires restants = suite.

## Phase 3 — Approfondissement

- [x] **T010** `dev.envs` : `GET/POST /api/dev/envs` — statut
  (docker dispo via env `DOCKER_HOST`, compose files, conteneurs
  kelyos/projet) + `compose up|down|restart` borné (`os:execute`,
  compose du workspace uniquement, args fixes). Prouvé live : vrai
  `nginx:alpine` up/down.
- [x] **T010b** `dev.editor` → onglet « Fichiers » de `DevPanel` +
  `GET /api/dev/files` (liste/lecture bornée 256 Ko, traversal refusé).
- [x] **T012** `dev.sandbox` : `POST /api/dev/sandbox` — vm isolé
  (pas de fs/réseau/process, timeout 100 ms–30 s, `tool:execute`).
  Prouvé : `require('fs')` refusé, `6*7`→42.
- [x] **T013** `dev.ops` : `GET /api/dev/ops` — git + stats fichiers +
  compose + docker, lecture seule (`project:read`).
- Intents `dev.files.list`/`dev.envs.status`/`dev.ops.status` (read) +
  `dev.envs.action`/`dev.sandbox.run` (write → #09) au registre ;
  handlers parlés pour les lectures ; `DevPanel` 6 onglets.

## Phase 4 — Intégration hub Production web

- [x] **T014** Section « Développement » dans `Production.tsx` : quand le
  deal porte `projectId` (kernel_projects, même ID que le workspace),
  le hub affiche git + environnements + taille workspace via
  `/api/dev/*` (lecture seule) + bouton « Ouvrir Dev ».
- [x] **T015** Voix de bout en bout : patterns dev.* (git/tables) déjà
  livrés P2 ; **ajout P4** : « lance/démarre/arrête/relance les
  environnements (du projet X) » → `resolveProjectId` (nom parlé →
  UUID via /api/projects) → proposition **#09** `dev.envs.action`
  (up/down/restart) — jamais d'exécution sans « oui ».
- [x] **T016** Preuves : `check-dev-isolation.ts` **7/7** — tenant B
  refusé sur les 5 routes dev du projet de A (`project_not_found`),
  scope manquant → 403 ; sandbox `require('fs')` refusé (vitest) ;
  tsc 0 ; vitest 97/97 ; evidence AIDF.

## Dépendances

T001→T002→T003 (catalogue d'abord) · T004 après T002 · T005 après T003 ·
T006→T007/T008 (noyau) · T009 après T007/T008 · T010–T013 parallélisables
après T009 · T014–T016 en dernier.
