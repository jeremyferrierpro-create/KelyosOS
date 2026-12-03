# Tasks — 082 Preview + livraison installable

> MVP = T001-T014. [P] = parallélisable.

## Phase 1 — ZIP installable + binaire

- [x] T001 [P] `zip.ts` : `ZipEntry.content: string | Uint8Array` (string→UTF-8, CRC32 Buffer) — rétrocompatible
- [x] T002 [P] `zip.test.ts` : round-trip binaire, string inchangée
- [x] T003 `deliver.ts` : `buildInstallableZip` (docs/ + pdf/<slug>.pdf + README + code à la racine ; githubFiles inchangé ; pdfs/pdfFailures dans stats)
- [x] T004 `deliver.test.ts` : layout racine package.json, PDF échec nommé non bloquant, .engine exclu

## Phase 2 — PreviewManager

- [x] T005 `preview.ts` : types `PreviewState/PreviewSession/PreviewBudget/PREVIEW_BUDGET` + registre Map + `allocatePort` (plage 4100-4199, sonde TCP)
- [x] T006 `preview.ts` : `materializeProject` (listFilesMeta+getFile → arbre tmpdir, garde chemins anti-traversal)
- [x] T007 `preview.ts` : `install` (npm install --no-audit --no-fund borné 240 s, npm.cmd win32, sortie ≤64 Ko) + mesure node_modules ≤400 Mo
- [x] T008 `preview.ts` : `startDev` (spawn npm run dev -p port, sonde HTTP / ≤60 s → running|error+raison) + `status` (processus+sonde réelle) + `stop`/`shutdownAll` (kill arbre, grace 5 s)
- [x] T009 `preview.test.ts` : deps injectées — cycle complet, erreurs nommées, preview_limit, stop idempotent, jamais running sans sonde

## Phase 3 — Route + UI

- [x] T010 `app/api/atelier/projects/[id]/preview/route.ts` : GET (atelierRead) / POST {action} (atelierWrite+origine) → PreviewManager
- [x] T011 `route.test.ts` : gardes, 409 busy/limit, enveloppe
- [x] T012 `PreviewPanel.tsx` : badge état + polling 5 s + iframe running + bouton stop/lancer

## Phase 4 — Sonde + portes

- [x] T013 `scripts/check-atelier-preview.ts` : sonde pure + `--live` SC-001/002/003 (install→dev→accueil→stop ; ZIP extrait→npm install→dev ; erreur nommée)
- [x] T014 tsc+eslint+vitest verts ; evidence + commit + REGISTRE P106 → EN COURS

## Phase 5: Convergence

- [x] T015 Appliquer réellement `maxNodeModulesBytes` après `npm install` (mesure bornée de `node_modules`, dépassement → `error`/`install_failed` nommé) per FR-004 (partial)
- [x] T016 Mesurer SC-002 en live : ZIP `buildInstallableZip` extrait → `npm install && npm run dev` → page servie → kill per SC-002 (partial)
