# Evidence — specs/069 P097 · MVP US1 (T001–T018) : brief → CDC — 19/11/2026

## Mesures jouées

- **Migration `drizzle/0050_atelier_projects.sql`** appliquée sur Neon réel
  (`scripts/apply-0050.mjs` → `APPLY … RECORDED hash=571212f5d416`). Vérifié
  en base : 4 tables `prd_projects`, `prd_project_steps`, `prd_project_docs`,
  `prd_project_files` + index (unique partiel `prd_project_steps_running_uq`
  une-seule-étape-running, `*_slug_uq`, `*_path_uq`, owner_idx) ; FK composites
  vers `kernel_principals(tenant_id,id)` et `prd_projects(tenant_id,id)` ;
  portées `atelier:read`/`atelier:write` accordées par `array_append` aux
  porteurs de `project:write` (3 principals mesurés dotés).
- **`npx tsc --noEmit`** : EXIT 0.
- **`npx eslint`** sur `src/lib/atelier`, routes `api/atelier`, `Atelier.tsx`,
  `atelier/*`, `instrumentation.ts` : 0 erreur.
- **`npx vitest run`** ciblé : `src/lib/atelier` + `kernel/scopes-governance`
  + `kernel/session-lifecycle` + `src/lib/planner` → **376 passed / 0 failed**
  (dont store.test.ts faithful-fake : WHERE tenant+principal, UPDATE atomique
  `state IN … RETURNING`, 409/404 ; pipeline.test.ts : gardes 400/422/404/409,
  transitions running→done/failed, stage projet, mémoire).
- **Preuve live SC-001** `npx tsx scripts/check-atelier-cdc.ts` contre
  serveur `:3777` + Neon + Ollama (`lfm3:1.7b`, rôle `converse`) :
  **17 PASS / 0 FAIL** —
  `POST /api/atelier/projects` → projet `stage=brief` ;
  `POST …/steps/specify/run` → `done`, `artifact_ref=docs/cdc.md`,
  **25,7 s** (< 5 min) ; `GET …/docs/docs/cdc.md` → CDC 2 965 car.,
  sections Vision/Périmètre/Fonctionnalités/Critères d'acceptation,
  couleurs+style du brief reflétés, `generated_by='llm:converse'`,
  `provenance={model:'lfm3:1.7b',stage:'specify',at}` ;
  `PUT` édition → `version=2`, `generated_by='user'` ;
  tenant voisin → **404** sur projet, doc et run ;
  re-run `specify` → **409** (done terminal).

## Correctifs mesurés pendant la preuve

- `db().transaction` **non supporté** par neon-http (« No transactions
  support in neon-http driver », 500 live) → `createProject` = insert projet
  + insert 6 étapes avec **compensation** (delete projet si étapes KO).
- Fichier parasite `nul` (0 octet, non suivi) à la racine faisait paniquer
  Turbopack via le scan Tailwind — supprimé, serveur redevenu 200.
- `generateText` provider étendu (`maxChars`/`numPredict` optionnels,
  défauts 2000/150 inchangés) pour le CDC long.

## Honnêteté — NON prouvé / hors MVP

- US2–US6 non implémentées : étapes `plan/tasks/generate/verify/deliver`
  répondent 422 `no_generator` ; `reconcileOnBoot` câblé mais non rejoué
  sur un vrai restart (US2/T020) ; PDF, scaffold code, livraison #09, voix
  `atelier.*` absents par construction.
- `e2e/atelier.spec.ts` (T049) non écrit — phase US6.
- 7 tests de gardes de surface (`ecran-*-surface`, `navigation`) échouent
  **pré-existants** sur le working tree : l'app `dev` (feature 062 non
  commitée) porte APPS à 15 alors que les gardes attendent 14 — vérifié par
  stash/rejeu sur HEAD (17/17 verts sans les changements non commités).
  Aucun de ces échecs ne vient du renommage 069 ; la garde `production →
  <Atelier` a été mise à jour dans `ecran-maquettes-surface.test.ts`.
- Le CDC de 2 965 car. est court pour un « cahier des charges complet » :
  la borne `numPredict=4096` et le modèle `converse` local fixent le
  plafond ; suffisant pour SC-001, à réévaluer en US2 si les sections
  s'appauvrissent.
