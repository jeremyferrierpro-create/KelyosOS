# Implementation Plan: 079 — Atelier : moteur documentaire multi-moteurs

**Branch**: `079-atelier-moteur-doc` | **Date**: 2026-11-29 | **Spec**: [spec.md](./spec.md) · **Parent**: specs/073 (décomposé)

**Input**: Feature specification from `specs/079-atelier-moteur-doc/spec.md`

## Summary

Remplacer la génération documentaire « un appel LLM par document » par un **moteur documentaire multi-moteurs** : CDC construit en plusieurs passes (squelette → sections détaillées → assemblage → relecture de cohérence) ciblant 50-100 p. A4, découpage déclaratif journalisé, catalogue de skills déclaratif injecté dans les prompts, 11 documents canoniques vérifiés par `verify`, budgets par section (dépassement → `blocked` nommé), provenance complète par artefact. La machine à états `pipeline.ts` et les transitions PROVEN ne sont **pas** modifiées — seul le contenu des handlers `specify`/`plan`/`tasks`/`verify` est enrichi.

## Technical Context

**Language/Version**: TypeScript 5 / Next.js 16.4.6

**Primary Dependencies**: `createOllamaProvider` + `modelForRole`/`plannerConfig` (`src/lib/planner`) ; `upsertDoc`/`getDoc`/`listDocsMeta` (`./store`) ; `findSecretLike` (`./secrets`) ; `markdownToHtml` + `page.pdf()` (`./pdf.ts`, gabarit A4 existant) ; AIDF skills index (`@/lib/aidf/skills-index`, `/api/skills` GET/POST existants).

**Storage**: Neon Postgres — tables `prd_*` existantes (`prd_docs`, `prd_project_steps`) ; **aucune migration** : les sections/squelettes sont des artefacts `prd_docs` intermédiaires (paths `docs/.engine/cdc/skeleton.md`, `docs/.engine/cdc/sec-NN.md`) ou un journal JSON en metadata — tranché en R-2.

**Testing**: vitest (moteur pur + store mocké), tests existants `docs.test.ts`/`pipeline.test.ts` à préserver, sonde live `scripts/check-atelier-doc-engine.ts`, E2E existant atelier à rejouer.

**Target Platform**: Node.js serveur (Next.js routes) — génération LLM locale Ollama.

**Constraints**: `MAX_DOC_CHARS=60_000` par document persisté (bornes existantes) — le CDC « 50-100 p. A4 » est mesuré en **pagination PDF**, pas en une seule chaîne : le moteur écrit des sections persistées séparément puis assemble ; budget par appel `numPredict`/timeout ; jamais de doc tronqué (dépassement → `blocked`).

**Scale/Scope**: 1 moteur, ~15 sections CDC cibles, 11 docs canoniques, 3-4 passes LLM/doc majeur.

## Constitution Check

*GATE: Must pass before Phase 0 research.*

- **Machine à états inchangée** : `runStep`/`transitionStep`/`reconcileOnBoot` intacts — le moteur vit dans les handlers, jamais dans la FSM. ✅
- **Honnêteté** : sections = artefacts réels persistés ; relecture = checks nommés dans `verification.md` ; échec → `blocked_reason` borné. ✅
- **Aucun secret** : `findSecretLike` appliqué à chaque section ET à l'assemblage. ✅
- **Brief = donnée** : `<brief>` jamais instruction — conservé. ✅
- **Injection prompts** : catalogue skills = données déclaratives validées (zod), pas de code distant. ✅
- **Budgets** : chaque appel borné (maxChars, numPredict, timeoutMs) ; dépassement → `KernelError` → `failed`/`blocked` avec raison. ✅

**Écarts identifiés** :

| Écart | Justification |
|---|---|
| Nouveaux chemins `docs/.engine/*` dans prd_docs | Sections/squelettes doivent être persistés pour reprise et audit — alternative « mémoire process » rejetée : un redémarrage perdrait le travail (étapes `blocked` non reprenables proprement). Restent des artefacts internes, exclus du ZIP (filtre `.engine/` dans deliver — à vérifier 082). |

## Project Structure

### Documentation (this feature)

```text
specs/079-atelier-moteur-doc/
├── spec.md  plan.md  research.md  data-model.md  quickstart.md
├── contracts/doc-engine.md
└── tasks.md             # /speckit.tasks
```

### Source Code (repository root)

```text
src/lib/atelier/
├── doc-engine.ts          # NOUVEAU — moteur : plan→sections→assemblage→relecture (pur logique + deps injectées)
├── doc-engine.test.ts     # NOUVEAU
├── doc-sections.ts        # NOUVEAU — plans de sections déclaratifs (CDC 15 sections, autres docs)
├── doc-budget.ts          # NOUVEAU — budgets par appel/section (maxChars, numPredict, timeout, nb appels)
├── skills-catalog.ts      # NOUVEAU — catalogue déclaratif de skills doc (données zod)
├── docs.ts                # MODIFIÉ — generateCdc délègue au moteur ; verify étendu 11 docs ; provenance enrichie
├── pipeline.ts            # MODIFIÉ minimal — handlers spec docs via moteur (dispatch inchangé)
└── store.ts               # inchangé (réutilise upsertDoc/getDoc/listDocsMeta)
src/lib/planner/config.ts  # rôle "doc" optionnel (modèle par famille — FR-010 volet doc)
scripts/check-atelier-doc-engine.ts  # NOUVEAU — sonde live
```

**Structure Decision** : un seul projet existant ; le moteur est un module `src/lib/atelier` à deps injectées (pattern `GenerateDocDeps` existant — tests sans Ollama) ; aucune route API nouvelle (les routes existantes `/api/atelier/projects/[id]/steps/[key]/run` et `/regen` appellent les mêmes fonctions).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Artefacts internes `docs/.engine/*` | Reprise/audit des passes partielles | État process-only : un `blocked` ne pourrait pas reprendre à la section près |
