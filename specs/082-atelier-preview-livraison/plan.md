# Implementation Plan: 082 — Atelier : preview navigateur + livraison installable (ex-073d)

**Branch**: `082-atelier-preview-livraison` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md) · **Parent**: specs/073 (décomposé) · **Dépend de** : 081 (livré)

**Input**: Feature specification from `specs/082-atelier-preview-livraison/spec.md`

## Summary

Deux chantiers complémentaires :

1. **Preview navigateur** — après `generate`, l'utilisateur lance le projet généré dans un navigateur embarqué : matérialisation des fichiers code dans un répertoire temporaire par projet, `npm install` borné, `npm run dev` sur un port dédié, état RÉEL rapporté (running/stopped/error + port + raison), arrêt propre. La preview est un état de processus vivant, jamais une image ni un état inventé.
2. **Livraison installable** — le ZIP final devient un projet lançable : `package.json` à la racine de l'archive (aujourd'hui le code est sous `code/`), docs + PDFs + README, `npm install && npm run dev` mesuré sur machine propre.

## Technical Context

**Language/Version**: TypeScript 5 / Next.js 16.4.6 — serveur Node.

**Primary Dependencies** :
- `collectDeliverable`/`buildDeliverableZip` (`./deliver.ts`) — à faire évoluer pour la mise à plat installable.
- `listFilesMeta`/`getFile` (`./store.ts`) — source des fichiers code.
- `buildZipStore`/`ZipEntry` (`./zip.ts`) — `content: string` aujourd'hui ; extension `Uint8Array` pour les PDF binaires.
- `renderDocPdf` (`./pdf.ts`) — Playwright, déjà en prod pour `/pdf`.
- `spawn` (`node:child_process`) — précédent `src/lib/appconnectors/mcp-probe.ts` (spawn stdio + kill systématique).
- `mkdtempSync`/`writeFileSync` — précédent tests `src/lib/aidf`.

**Storage** : aucune table nouvelle. État de preview = registre **en mémoire** du processus serveur (Map projet→processus), honnêtement volatile : un redémarrage de `next dev` rend toute preview `stopped` — jamais d'état persisté mensonger.

**Testing** : vitest — `preview.test.ts` (deps injectées : spawn/fetch/fs factices), `deliver.test.ts`/`zip.test.ts` à préserver, sonde live `scripts/check-atelier-preview.ts`.

**Target Platform** : Node.js serveur (Windows dev + Linux prod — `npm` → `npm.cmd` sous win32).

**Constraints** :
- Budgets durs : install ≤ 240 s, prêt-dev ≤ 60 s, sonde état ≤ 5 s, taille node_modules ≤ 400 Mo, port dans plage dédiée ; dépassement → `blocked`/`error` nommé.
- Isolation tenant : répertoire temporaire par `(tenant, principal, projet)` ; la preview ne lit que `prd_project_files` du scope — aucune route ne sert de fichier d'un autre projet.
- Arrêt propre : kill du processus enfant (et de son arbre sous Windows via `taskkill /PID /T /F`), répertoire conservé pour relance rapide (nettoyage paresseux au stop ou TTL).
- Jamais de `npm` non borné : `npm install --no-audit --no-fund`, `npm run dev -- -p <port>` (Next) ou port via env `PORT`/`--port` selon le script généré.

**Scale/Scope** : 1 preview active par projet ; N projets = N processus (budget global : max 3 previews simultanées, 4e → refus nommé).

## Constitution Check

*GATE: Must pass before Phase 0 research.*

- **Honnêteté d'état (FR-002/SC-003)** : l'état affiché = sonde réelle (processus vivant + HTTP probe de la page d'accueil) ; erreur de build/dépendance rapportée avec la fin de stderr assainie. ✅
- **Pas d'effet de bord caché** : preview = action utilisateur explicite (route POST), pas déclenchée par le pipeline ; `deliver` reste inchangé dans son déclenchement. ✅
- **Gouvernance routes** : nouvelles routes `/preview` sous scope `atelier:read` (GET état) / `atelier:write` (start/stop) + `assertTrustedOrigin` sur les mutations. ✅
- **Budgets (FR-004)** : timeouts, taille, nombre de previews — dépassement → erreur nommée, jamais de processus zombie. ✅
- **Isolation (FR-005)** : tout accès passe par `getProjectRow(tenant, principal)` ; le répertoire temporaire porte le couple tenant+projet. ✅

**Écarts identifiés** :

| Écart | Justification |
|---|---|
| ZIP à plat (`package.json` racine) + code historiquement sous `code/` | FR-003 l'exige (`npm install` à la racine) ; le layout GitHub `code/` est conservé pour la proposition #09 — deux vues du même livrable, chacune nommée |
| PDFs binaires dans le ZIP | `ZipEntry.content` passe de `string` à `string \| Uint8Array` — extension additive, rétrocompatible |
| État preview en mémoire | Une base pour un état de processus serait un mensonge (le processus ne survit pas au serveur) ; `stopped` après redémarrage est la vérité |

## Project Structure

### Documentation (this feature)

```text
specs/082-atelier-preview-livraison/
├── spec.md
├── plan.md              # This file
├── research.md          # Phase 0 — décisions mesurées
├── data-model.md        # Phase 1 — PreviewState, budgets, ZipEntry binaire
├── quickstart.md        # Phase 1 — validation
├── contracts/
│   └── preview-livraison.md
└── tasks.md             # /speckit.tasks output (NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/lib/atelier/
├── preview.ts               # NEW — PreviewManager : matérialisation, install, dev, état, stop
├── preview.test.ts          # NEW — deps injectées (spawn/fetch/fs)
├── deliver.ts               # MOD — buildDeliverableZip : layout installable + PDFs
├── zip.ts                   # MOD — ZipEntry.content: string | Uint8Array
└── store.ts                 # inchangé

src/app/api/atelier/projects/[id]/preview/route.ts   # NEW — GET état / POST {action}
src/app/api/atelier/projects/[id]/preview/route.test.ts # NEW

src/components/atelier/                            # frontend existant
└── PreviewPanel.tsx (ou équivalent page projet)   # NEW — iframe + badge état réel

scripts/check-atelier-preview.ts                   # NEW — sonde live SC-001/002/003
```

**Structure Decision** : même projet, modules `src/lib/atelier` ; les routes API restent sous `/api/atelier/projects/[id]/*` ; le frontend réutilise la page projet Atelier existante (même pattern que `PipelinePanel`).

## Complexity Tracking

> **Constitution Check passed** — 4 écarts documentés, aucun ne viole une règle dure (voir ci-dessus).
