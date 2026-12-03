# Quickstart — 082 preview + livraison installable

## Niveau 1 — modules purs (vitest)

```bash
npx vitest run src/lib/atelier/preview.test.ts src/lib/atelier/zip.test.ts src/lib/atelier/deliver.test.ts
```

Attendu : spawn/fetch/fs mockés — start→installing→starting→running (sonde HTTP factice 200), erreur install → `error`+raison, stop → kill appelé, `preview_limit` à 4 sessions, zip binaire PDF round-trip, layout installable `package.json` racine.

## Niveau 2 — compilation

```bash
npx tsc --noEmit && npx eslint src/lib/atelier src/app/api/atelier
```

## Niveau 3 — sonde live (projet jetable, Ollama + next dev)

```bash
npx tsx scripts/check-atelier-preview.ts --live
```

- Crée un projet, pipeline specify→generate (sous-étapes 081 done).
- `POST /preview {action:"start"}` → poll GET jusqu'à `running` (install borné 240 s + dev 60 s).
- `GET /` du port → HTML de la page d'accueil générée (marqueur attendu).
- `POST {action:"stop"}` → état `stopped`, port libéré (connexion refusée).
- `buildInstallableZip` → extraction dans un dossier temporaire → `npm install --no-audit --no-fund` réel borné → `npm run dev` → page répond → kill.
- Cas erreur : projet avec `package.json` cassé injecté → `error` + raison nommée (SC-003).

## Niveau 4 — SC mesurés

| SC | Mesure |
|---|---|
| SC-001 | preview live : install → dev → accueil affiché → arrêt propre (sortie sonde) |
| SC-002 | ZIP extrait → `npm install && npm run dev` fonctionne (sortie sonde, machine propre = dossier temporaire vide) |
| SC-003 | serveur en échec → `state=error` + `detail` nommé, jamais `running` sans sonde HTTP |

## Niveau 5 — régression

```bash
npx vitest run src/lib/atelier src/app/api/atelier
```

`deliver.test.ts`/`zip.test.ts` existants verts (layout GitHub `code/` préservé) ; `pipeline.test.ts` inchangé.
