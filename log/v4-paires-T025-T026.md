@@REPLACE
@FROM
- [ ] **T025**
@TO
- [x] **T025**
@@END

@@ROWS_BEFORE
@FROM
- [ ] **T026** Jouer T025 dans la forme validée : `next build` **sans** `--env-file` (mesuré
@ROWS
      **Écrite et jouée (03/11)** — `e2e/prod-serve-smoke.spec.ts`, 4 assertions. Le point n'est pas
      qu'elles passent : c'est **ce que chacune attrape**. (1) le mode du serveur est **déterminé d'après
      ce qu'il rend**, jamais d'après une variable d'environnement — `E2E_BASE_URL` peut pointer n'importe
      qui, et un mode **indéterminé est un échec**, pas un saut. (2) la page ouvre et le dock est rendu
      après hydratation, **zéro** `pageerror`. (3) `/api/session` rend **200** avec la projection assainie
      sous `data` de l'enveloppe (mesuré : le corps est `{ok:true,data:{…}}`, lire `authenticated` au
      premier niveau échouait) et **aucune** des `FORBIDDEN_KEYS` n'apparaît à profondeur quelconque.
      (4) `GET /api/missions` sans cookie rend **401** avec une enveloppe d'erreur **nommée** — le défaut
      que `specs/046` a fermé (un 401 devenu « inventaire vide ») est ici **impossible à faire passer**.
      **Un marqueur fabriqué, mesuré puis écarté** : la première version discriminait avec
      `/_next/webpack-hmr`. Sous Next 16.2.6 ce endpoint répond **404 des DEUX côtés** (mesuré sur le
      build servi et sur `next dev`) — il n'aurait rien départagé, et le verdict était donc inventé.
      Les marqueurs retenus sont lus dans le HTML : le champ de build `\"b\":\"development\"` **ou** les
      chunks `next-devtools` / `browser_dev_hmr-client` / `root-of-the-server` → développement ; un `b`
      haché et des chunks `/_next/static/chunks/…` → production.
      **Un défaut réel trouvé par le contre-jeu, pas par la relecture** : joué contre `next dev`, le spec
      est tombé en `TypeError: (intermediate value).replace is not a function` — `APIResponse.body()` rend
      un **Buffer** (`.includes` et `RegExp.test` l'avalent silencieusement, `.replace` non), d'où
      `APIResponse.text()`. Le premier jet n'avait **pas** été démasqué par le run contre production
      passant : la deuxième jambe, jouée contre l'autre serveur, est ce qui l'a tué.
      **Faite mesurée, pas supposée** : la démo est refusée **en production** par `demoEnabled()`
      (`src/lib/kernel/config.ts:57`, `NODE_ENV === "production"` → `false`, flag ou pas flag). Le build
      servi rend donc `capabilities.demo.available = false` **avec son motif** — et c'est la raison pour
      laquelle cette jambe vérifie la voie gouvernée **sans** cookie (401) au lieu d'ouvrir une session
      démo : une session démo n'existe pas dans l'artefact servi, et le simuler aurait menti sur le produit.
@@END

@@REPLACE
@FROM
- [ ] **T026**
@TO
- [x] **T026**
@@END

@@ROWS_BEFORE
@FROM
- [ ] **T027** Portes rejouées **entièrement**, avec commande, compte et code de sortie — aucune
@ROWS
      **Jouée dans la forme validée (03/11), trois logs, trois codes** :
      1. `node node_modules/next/dist/bin/next build` **sans** `--env-file` → **`BUILD_EXIT=0`**,
         `✓ Compiled successfully in 37.8s` (`log/v4-gate-next-build.log`). Le log porte aussi la
         contre-preuve de T023 : **71** routes `/api/*` figurent dans l'artefact en **ƒ (Dynamic)**,
         dont `/api/session`. La ligne de `build-static.sh` lue en T023 (`mv "$API_DIR" "$STASH"` +
         `trap restore EXIT`) met ces routes **hors** de l'export statique ; dans l'artefact **servi**,
         les **71** sont là.
      2. `KELYOS_DEMO_ENABLED=1 node node_modules/next/dist/bin/next start --port 3877` → `Ready in 323ms`
         (`log/v4-prod-start.log`) ; Next charge `.env.local` lui-même, la ligne `Environments: .env.local`
         est dans ce log et aucune valeur n'y est écrite.
      3. `KELYOS_DEMO_ENABLED=1 E2E_BASE_URL=http://127.0.0.1:3877 node node_modules/@playwright/test/cli.js
         test e2e/prod-serve-smoke.spec.ts --reporter=list` → **4 passed (3.3s)**, **`PW_EXIT=0`**
         (`log/v4-e2e-prod-smoke.log`). La sortie porte le verdict et ses indices : mode `production`,
         `buildId lu "iZ_uuYRxSRkczNfXnlwqA"`, chunks de développement **aucun**.
      **Contre-jeu de la même suite contre le serveur de développement** (la discriminante doit mordre
      des deux côtés) : `E2E_BASE_URL=http://localhost:3777` → **4 skipped**, **`PW_EXIT=0`**,
      mode `development`, `buildId lu "development"`, trois chunks de dév repérés
      (`log/v4-e2e-prod-smoke-contre-dev.log`). Un saut **motivé** n'est pas une porte affaiblie : c'est
      la spec qui refuse de prétendre parler de l'artefact servi.
      **`playwright.config.ts` n'est pas touché** : `git diff --stat -- playwright.config.ts` rend une
      sortie **vide** et `git status --porcelain` ne le cite pas — la réutilisation du serveur déjà à
      l'écoute vient de `reuseExistingServer: true`, pas d'une configuration modifiée pour arranger la preuve.
@@END
