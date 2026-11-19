# Evidence — specs/069 P097 · US4 (T030–T035) : code 100% + build réel — 19/11/2026

## Mesures jouées

- **`npx tsc --noEmit`** : EXIT 0.
- **`npx eslint`** sur `src/lib/atelier`, `atelier/*`, routes : 0 erreur.
- **`npx vitest run src/lib/atelier`** : **336 passed / 0 failed** (25
  fichiers) — generate.test.ts : stackFor, extractSqlBlock,
  deriveDrizzleSchema (varchar(120)→`{length}`, timestamptz→`{withTimezone}`,
  type inconnu→text, DDL vide→refus), siteContentSchema, scaffoldFiles
  sans secret ; pipeline.test.ts : dispatch `generate` → done/files:N/verify.
- **Preuve live** `npx tsx scripts/check-atelier-code.ts` contre :3777 +
  Neon + Ollama (`lfm3:1.7b`) : **26 PASS / 0 FAIL** —
  steps specify/plan/tasks → done ; **`generate` → done en 52 s**,
  `artifact_ref=files:16` ; 16 fichiers produits et relus avec contenu ;
  les 14 fichiers clés présents (package.json, next.config.ts, tsconfig,
  postcss, layout/page/globals, api/health+lead, site-content.ts,
  SiteSections.tsx, drizzle/0001_init.sql, src/db/schema.ts, README.md,
  .env.example) ; `docs/plan-stack.md` produit ;
  **re-scan secret côté preuve : 0 occurrence** ;
  **`npm install` → 0 puis `npm run build` → 0 DANS le projet extrait**
  (`%TEMP%/atelier-build-mwnpdpnz`) — build Next.js 16 réel vert.

## Décisions d'implémentation

- **T031 hybride assumé** : le LLM produit le CONTENU métier en JSON
  strict (zod `siteContentSchema` : title/tagline/2-8 sections bornées) ;
  le CODE qui le rend est un template déterministe
  (`site-content.ts` + `SiteSections.tsx` + `page.tsx`). Un modèle 1.7B
  ne peut pas émettre du TSX compilable de façon fiable — D-2 du research
  (structure déterministe, contenu créatif) s'applique ici. Chaque
  fichier reste une écriture `upsertFile` séparée et idempotente.
- **T033 réel** : `docs/schema-sql.md` (LLM) → extraction du bloc
  ```sql → `drizzle/0001_init.sql` ; `src/db/schema.ts` dérivé par
  **parseur DDL déterministe** (`deriveDrizzleSchema` : CREATE TABLE →
  pgTable, mapping de types fermé, NOT NULL/PK/DEFAULT now() honorés,
  inconnu→text). Corrigé en test : `varchar(120)` et `timestamptz`.
- **T032 honnête** : `stackFor` nomme le choix et sa justification
  (`docs/plan-stack.md`, template) ; la règle `astro` est documentée
  comme non implémentée — un seul scaffold existe.
- **Route** `GET …/files/[...path]` (contenu, scope read) pour
  CodePanel + preuve ; `getFile`/`upsertFile` dans le store.

## Honnêteté — NON prouvé / limites

- Le build prouve la **compilation**, pas la justesse métier du contenu
  (sections génériques mais cohérentes avec le brief).
- `src/db/schema.ts` dérivé du DDL peut diverger des tables exactes si
  le DDL LLM est exotique (contraintes complexes non parsées → colonnes
  dégradées, jamais de code cassé).
- `api/lead` est un stub validé (202) — le branchement base réelle est
  laissé au projet généré, pas simulé.
- Un seul projet/stack testé ; `astro` non implémenté (documenté).
- `deliver` reste le seul sans générateur (US5).
