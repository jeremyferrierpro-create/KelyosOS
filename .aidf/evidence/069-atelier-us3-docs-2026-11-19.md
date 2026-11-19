# Evidence — specs/069 P097 · US3 (T025–T029) : documents complets — 19/11/2026

## Mesures jouées

- **`npx tsc --noEmit`** : EXIT 0.
- **`npx eslint`** sur `src/lib/atelier`, `atelier/*` : 0 erreur.
- **`npx vitest run src/lib/atelier`** : **326 passed / 0 failed**.
- **Preuve live** `npx tsx scripts/check-atelier-docs.ts` contre :3777 +
  Neon + Ollama (`lfm3:1.7b`) : **51 PASS / 0 FAIL** —
  steps `specify`/`plan`/`tasks` → done ; regen à la demande de
  `docs/spec.md`, `docs/devis.md`, `docs/mcd-mld.md`, `docs/schema-sql.md`,
  `docs/mentions-legales.md`, `README.md` → 200 ;
  les **10 docs FR-003** présents (2 085–4 178 car.), `provenance.stage`
  conforme (`specify`/`plan`/`tasks`/`generate`/`deliver`),
  `generated_by` honnête (`llm:converse` ×9, `template` ×1 pour les
  mentions légales) ; `mcd-mld.md` contient un `erDiagram` Mermaid,
  `schema-sql.md` du DDL ```sql CREATE TABLE, mentions légales = gabarit
  à champs à compléter ;
  édition `cdc.md` → v2/`user`, puis regen `planning.md` → **édition
  préservée** (version et note intactes) ;
  **PUT avec `sk-…` → 422, rien persisté** (garde T028) ;
  tenant voisin → 404 sur GET doc et POST regen.

## Décisions d'implémentation

- **`devis` standalone** : le modèle de données n'a pas de lien deal
  CRM/ERP (brief seul) → généré par `converse` en contenu INDICATIF,
  prompt l'interdisant explicitement (jamais contractuel).
- **`mentions-legales` template déterministe** (D-2 : la structure ne se
  génère pas) — gabarit KelyOS avec champs `[à compléter]`.
- **Garde anti-secret au store** (`assertNoSecret` dans `upsertDoc` +
  nouveau `upsertFile` borné) : défense en profondeur — le scan
  `findSecretLike` (5 motifs) s'applique à TOUTE écriture doc/fichier,
  LLM comme humaine → 422 `secret_detected`.
- **`upsertFile` ajouté** (chemin validé, `MAX_FILE_CHARS`,
  `MAX_PROJECT_FILES`, upsert par `(project,path)`) — US4 le consommera.

## Honnêteté — NON prouvé / partiel

- **T027 partiel, laissé non coché** : les docs associés à `generate`
  (mcd-mld, schema-sql) et `deliver` (README, mentions-legales) ont
  générateur + provenance, mais le câblage dans les étapes attend US4/US5
  — un `generate` marqué `done` avec seulement des docs mentirait sur
  FR-005 (code 100%). Ils sont produisibles à la demande via
  `POST …/docs/<path>/regen` (preuve live ci-dessus).
- **T030 non entamé** : il appartient à US4 (phase 6), pas à US3.
- La garde fichiers (`upsertFile`) est testée par conception, pas encore
  exercée en live — aucun fichier projet n'existe avant US4.
- `docs/verification.md` (étape `verify`) toujours non jouable en live :
  `generate` doit être `done` d'abord (US4).
