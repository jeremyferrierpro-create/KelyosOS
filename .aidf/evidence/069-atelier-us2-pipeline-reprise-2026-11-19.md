# Evidence — specs/069 P097 · US2 (T019–T024) : pipeline + reprise — 19/11/2026

## Mesures jouées

- **`npx tsc --noEmit`** : EXIT 0.
- **`npx eslint`** sur `src/lib/atelier`, `src/components/apps/atelier`,
  `Atelier.tsx`, routes `api/atelier` : 0 erreur.
- **`npx vitest run src/lib/atelier`** : **326 passed / 0 failed** (24
  fichiers) — pipeline.test.ts couvre désormais plan/tasks/verify
  (dispatch, artefact_ref multi-docs, stage, échec → failed sans stage ni
  mémoire) ; secrets.test.ts verrouille les 5 motifs + position sans
  fuite de valeur.
- **Preuve live SC-002** `npx tsx scripts/check-atelier-pipeline.ts`
  puis `--after` autour d'un **restart réel** du serveur Next (:3777,
  Neon, Ollama `lfm3:1.7b`) : **17 PASS / 0 FAIL** —
  phase A : projet → `specify` done (docs/cdc.md produit) → `plan`
  observé `running` → état gelé ;
  **kill + relance** → `instrumentation.ts` logue
  `[atelier] 1 étape(s) running bloquée(s) au redémarrage.` ;
  phase B : `GET …/steps` → 6 étapes, `plan=blocked` +
  `blocked_reason=stale_step_at_restart`, `specify` reste `done`,
  cdc.md intact (v1, `llm:converse`), compteurs exacts 1/6 étapes · 1 doc ;
  reprise gouvernée `POST plan/run` → `done` → planning.md +
  architecture.md (artifact_ref `docs/planning.md,docs/architecture.md`) ;
  `POST tasks/run` → `done` → tasks.md ; compteurs finaux **3/6 étapes ·
  4 docs**, `stage=generate` ; tenant voisin → **404** sur `…/steps`.

## Correctifs mesurés pendant la preuve

- **Sortie LLM refusée à la reprise** (`unprocessable`, tentative 1) :
  `lfm3:1.7b` émet `## Objectifs` sans titre `# ` → la garde zod
  (`^#\s+\S`) refusait une sortie par ailleurs valide. Correctif :
  `normalizeDocBody` préfixe `# <titre>` quand le modèle n'en a pas mis —
  le titre est une métadonnée serveur, pas une invention de contenu.
  Rejeu complet phase A + restart + phase B → 17/17.

## Honnêteté — NON prouvé / hors scope

- `verify` a son générateur (rapport template `docs/verification.md` avec
  checks réels + secrets scan) mais **ne peut pas être joué** tant que
  `generate` (US4) n'a pas de générateur : l'ordre canonique
  `specify→plan→tasks→generate→verify→deliver` l'exige. Testé en unitaire
  (dispatch + stage → deliver), pas en live.
- `generate`/`deliver` restent 422 `no_generator` — US3/US4/US5.
- SC-002 mesuré sur un restart manuel du dev server ; pas de test de
  charge ni de restart en production.
- Le rapport `verification.md` n'a jamais été produit en live (cf. ci-
  dessus) — son contenu est couvert par tests unitaires du dispatch,
  pas par un doc réel en base.
