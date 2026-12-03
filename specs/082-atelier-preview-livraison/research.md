# Research — 082 preview + livraison installable

Décisions mesurées dans le code (2026-12-03). Chaque R-x = une question posée au code réel.

## R-1 — Le code généré est-il déjà un projet lançable ?

**Mesuré** : `scaffold.ts` produit `package.json`, `src/app/page.tsx`, `globals.css`, `next.config`… via `scaffoldFiles`/`businessFiles` ; 080 ajoute Tailwind 4 + composants. `prd_project_files` stocke les chemins relatifs à la racine (`package.json`, `src/…`) — **pas** de préfixe `code/` en base ; le préfixe n'existe que dans `collectDeliverable` (deliver.ts:106) pour ZIP et GitHub.

**Décision** : la matérialisation preview = écrire les fichiers tels quels dans `tmpdir/kelyos-preview-<tenant8>-<projet8>/`. Aucun `code/` à stripper.

## R-2 — Le ZIP actuel est-il installable ?

**Mesuré** : `buildDeliverableZip` range le code sous `code/` → `package.json` arrive à `code/package.json` → `npm install` à la racine de l'archive **échoue**. De plus `ZipEntry.content: string` → aucun binaire (PDF) possible.

**Décision** : deux vues nommées —
- **ZIP installable** : docs sous `docs/`, code à la **racine** (`package.json`, `src/…`), `README.md` racine, PDFs sous `pdf/`. `npm install` fonctionne à l'extraction.
- **Push GitHub #09** : layout `code/` conservé (repo documentation + code séparés) — `githubFiles` inchangé.
- `ZipEntry.content` : `string | Uint8Array` ; les strings sont encodées UTF-8 en interne (CRC32 déjà sur `Buffer`).

## R-3 — PDF dans le ZIP : Playwright à chaque deliver ?

**Mesuré** : `renderDocPdf` (pdf.ts) = Playwright `page.pdf()` A4, cache LRU en mémoire, déjà utilisé par la route `/pdf`. 11 docs canoniques × rendu = lent (secondes à dizaines de secondes chacune sur CPU).

**Décision** : génération bornée — max 11 PDF, timeout 30 s/doc, échec d'un doc → PDF exclu **et listé nommément** dans le rapport de livraison (jamais de skip silencieux). Le contenu du ZIP reste la source de vérité ; les PDF sont un rendu dérivé.

## R-4 — Comment lancer/arrêter un serveur de dev de façon gouvernée ?

**Mesuré** : aucun spawn de serveur applicatif dans `src/` ; précédent `mcp-probe.ts` = `spawn` + timeout + kill systématique. `next dev` du projet généré écoute sur un port ; `package.json` généré a `dev` script.

**Décision** : `PreviewManager` (module `preview.ts`, deps injectées) :
- `materialize` : écrit l'arbre (fichiers code seuls — les docs ne servent pas à `npm run dev`).
- `install` : `npm install --no-audit --no-fund` (win32 → `npm.cmd`), timeout 240 s, sortie bornée.
- `start` : `npm run dev -- -p <port>` avec `PORT` env ; port alloué dans plage 4100-4199 en sondant `net.createServer().listen(0)`… non — plage fixe + probe TCP pour éviter les collisions.
- `status` : processus vivant **ET** `fetch http://127.0.0.1:<port>/` < 5 s → `running` ; processus mort → `error`/`stopped` + raison (code de sortie + queue stderr assainie) ; jamais `running` sans sonde HTTP réussie.
- `stop` : `SIGTERM` puis `taskkill /T /F` (win32) après 5 s ; état `stopped`.
- Registre `Map<projectKey, PreviewSession>` en mémoire module — les routes Next partagent le module server.

## R-5 — Où vit l'état et qui peut l'appeler ?

**Mesuré** : routes existantes `GET /api/atelier/projects/[id]` (détail), `POST .../steps/[key]/run`, `GET/POST .../deliver`, `GET .../deliver/zip`. Pattern : `resolveAuth` + `requireScope` + `assertTrustedOrigin` (mutations) + `runGuarded`.

**Décision** : `GET/POST /api/atelier/projects/[id]/preview` —
- `GET` (scope `atelier:read`) : état courant `{state, port, detail, installMs?}` — sonde réelle à chaque appel.
- `POST {action:"start"|"stop"|"restart"}` (scope `atelier:write` + origine) : mutation gouvernée, `runGuarded`, budget global 3 previews simultanées.
- `projectKey = tenantId:principalId:projectId` — isolation FR-005 sans ambiguïté.

## R-6 — Le frontend : iframe vers 127.0.0.1:port ?

**Mesuré** : la page projet Atelier affiche `PipelinePanel` et le détail ; aucune iframe existante. `next dev` généré n'émet pas `X-Frame-Options` par défaut → iframe `http://127.0.0.1:<port>/` possible depuis l'origine KelyOS.

**Décision** : `PreviewPanel` — badge d'état (polling GET /preview toutes les 5 s pendant `starting`), iframe quand `running`, message d'erreur nommé sinon. **Hors périmètre** : proxy inversé (complexité + surface d'attaque sans gain pour une preview locale).

## R-7 — Budgets exacts (FR-004)

| Budget | Valeur | Dépassement |
|---|---|---|
| install | 240 s, sortie ≤ 64 Ko | `error` « install_timeout » |
| dev ready | 60 s (sonde HTTP `/`) | `error` « dev_timeout » |
| status probe | 5 s | état `unknown` honnête |
| node_modules | 400 Mo (mesure `du`-like après install) | `error` « install_too_large » |
| previews simultanées | 3 | POST → 409 `preview_limit` |
| ports | plage 4100-4199 | `error` « no_port » |

## R-8 — Re-ouvrir la preview après `deliver` (FR-001)

**Mesuré** : `deliver` ne touche ni `prd_project_files` ni le filesystem — le projet reste matérialisable à tout moment.

**Décision** : rien à faire — la matérialisation lit la base à chaque `start`. Le répertoire temporaire est réutilisé si présent (install déjà fait → skip si `node_modules` + lockfile inchangé ? Non — `package.json` n'a pas de hash simple ; **décision honnête** : réinstaller à chaque start, c'est borné à 240 s et garantit l'état réel ; documenter le coût).
