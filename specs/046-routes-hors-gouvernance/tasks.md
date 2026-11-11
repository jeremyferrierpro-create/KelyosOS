# Tasks: Les trois routes sensibles cessent de répondre sans session ni portée (046 / C-102 / P070)

**Input**: `spec.md`, `plan.md`, `research.md`, `data-model.md`,
`contracts/routes-gouvernees.md`, `quickstart.md` — 02/11/2026.

**Discipline** : chaque tâche cochée porte sa **preuve en face** (commande + mesure).
Aucune case cochée sur intention. Une étape de code = au moins un test unitaire
(`CHANTIERS.md` §1.3). Ordre : **purs → portées → trace → routes → suppression →
client/écran → preuves**, dans cet ordre parce qu'un module pur refusé en test ne se
discute pas à l'écran.

**Deux contraintes de terrain mesurées pendant la lecture, écrites avant d'implémenter**

1. `e2e/lot23-catalogue-code.spec.ts` appelle `/api/runtime/engines` (L80) et
   `/api/runtime/catalogue/skills` (L138, L170) **sans cookie**, et son commentaire L32
   **documente** ce choix (« en lecture seule non authentifiée »). Border ces routes (FR-008)
   rend ces parcours rouges **sauf** à leur donner une session. Vérifié : le principal
   `demo-operator` semé par `scripts/seed-kernel.ts` L41 porte `SCOPE.runtimeRead`, et
   `OWNER_SCOPES` d'`auth/register` L45 aussi. Donc T019 **reprend le E2E existant sur la
   voie authentifiée** — c'est le prix exact du changement de contrat, pas une régression à
   maquiller, et c'est écrit ici plutôt que découvert en fin de vague.
2. `src/app/api/runtime/catalogue/route.test.ts` (LOT 24) appelle `GET` sans session et attend
   200. Même cause, même traitement : T018 réécrit ce test **en ajoutant** la preuve de refus,
   sans jamais retirer une assertion d'assainissement existante (FR-018).

---

## Phase 0 — Modules purs (les deux décisions de la spec, vérifiables sans serveur)

- [x] **T001** `src/lib/settings/write-keys.ts` — NOUVEAU, pur. Fenêtre **nommément fermée**
  (`secret.apikey.openai`, `secret.apikey.anthropic`) + refus du clair sur une clé `secret.*`.
  Décision `(key, isEncrypted) → {ok:true} | {ok:false, code, key, message}` ; code machine
  `setting_key_not_allowed` | `secret_must_be_encrypted`. **Aucun** appel `encryptSecret`,
  **aucune** lecture d'environnement dans ce module.
- [x] **T002** `src/lib/settings/write-keys.test.ts` — les deux clés de la fenêtre acceptées,
  `secret.apikey.gemini` **refusée en nommant la clé**, `openai_connections.token` refusée,
  `isEncrypted:false` sur une clé `secret.*` refusée, message ≤ 300 car., et que la fenêtre
  n'est pas un préfixe (`startsWith` interdit).
- [x] **T003** `src/lib/storage/target.ts` — NOUVEAU, pur. `assessStorageQuery({key, category,
  bucket}, { resolveBucket })` : `key` absente → `missing_key` ; `category` hors des 6 →
  `invalid_category` (liste nommée) ; **`bucket` présent → `bucket_not_supported`** (refus
  nommé, pas ignore silencieuse — FR-006) ; sinon `{ key, bucket: resolveBucket(category) }`.
  Le module ne **reçoit pas** l'environnement : `resolveBucket` est injecté, donc le bucket
  sorti d'un test est celui de la dérivaison, jamais celui du client.
- [x] **T004** `src/lib/storage/target.test.ts` — les 3 refus nommés, `bucket` fourni **jamais**
  rendu dans le target, catégorie valide → bucket **dérivé** (fausse `resolveBucket`
  comptée), aucune catégorie → bucket par défaut du résolveur.

**Checkpoint** : `node node_modules/vitest/vitest.mjs run src/lib/settings src/lib/storage` vert.

---

## Phase 1 — Portées et trace (le noyau, avant les routes)

- [x] **T005** `src/lib/kernel/types.ts` — 4 entrées dans `SCOPE` : `settingsRead`,
  `settingsWrite`, `storageRead`, `storageWrite` (21 → **25**, mesuré L56–115). Commentaire
  court : pourquoi lire ≠ écrire (D-1) et pourquoi elles ne sont **pas** dans le défaut (D-7).
- [x] **T006** test de portées — `src/lib/session/operator-account.test.ts` (fichier qui
  **épingle déjà** `GRANTABLE_SCOPES` = `Object.values(SCOPE)`, L52) : vérifier qu'il passe
  sans retouche de liste sœur, et **ajouter l'épreuve négative** que les 4 nouvelles portées
  **n'entrent pas** dans `DEFAULT_REAL_USER_SCOPES` (`identities.ts` L126, reste à 4 entrées) —
  sinon D-FK-02 rouvre par la porte du défaut (A3).
- [x] **T007** `src/lib/kernel/types.ts` + `src/lib/kernel/http.ts` — `RuntimeContext.route?:
  string` et `baseContext(req)` qui le renseigne (pathname). Aucun changement d'enveloppe.
- [x] **T008** `src/lib/kernel/http.ts` — dans `runGuarded`, sur refus **401/403**, une ligne
  `[governance] refus route=… code=… correlationId=…` (FR-011, D-6 : trace, **pas** de table).
  Test dans `src/lib/kernel/governance-trace.test.ts` : la ligne écrite contient route + code +
  la **même** corrélation que l'enveloppe rendue, et **ne contient ni** le corps de la requête,
  **ni** un jeton, **ni** une valeur de secret ; un 500 interne n'écrit **pas** de `[governance]`.

**Checkpoint** : `tsc --noEmit` + les tests de phase 0/1 verts.

---

## Phase 2 — User Story 1 : `/api/settings` (P1 — la chaîne de dommage mesurée)

**Independent Test** : `src/app/api/settings/route.test.ts` (patron `projects/route.test.ts` :
`resolveAuth` mocké, `requireScope` **réel**, dépôt/db simulés) + E2E T024.

- [x] **T009** `src/app/api/settings/route.ts` GET — `baseContext` → `runGuarded` →
  `resolveAuth(sessionBearer(req), defaultStore())` → `requireScope(SCOPE.settingsRead)` ;
  **la garde avant** le test `isDatabaseConfigured` (un dégradé n'ouvre pas la porte) ;
  inventaire inchangé (`key`, `encrypted`, `updatedAt`) dans l'enveloppe. Fin du
  `{error:"…"}` brut.
- [x] **T010** POST — `assertTrustedOrigin` → session → `settings:write` →
  `mustParse(SettingUpdateSchema)` (fin de `parsed.error.format()` L47) → **fenêtre T001 avant
  chiffrement** → `encryptSecret` inchangé → upsert. Réponse **sans** valeur ni empreinte.
- [x] **T011** DELETE — origines + `settings:write` + fenêtre sur `?key=` (refus nommé,
  **0** suppression), et fin du 500 « Suppression impossible » non typé.
- [x] **T012** `src/app/api/settings/route.test.ts` — sans session → **401** et **aucune** clé
  rendue ; session sans portée → **403** au GET comme au POST, dépôt **jamais appelé** (compté) ;
  `settings:write` **sans** `settings:read` → lecture refusée (D-1) ; clé hors fenêtre → **422**
  citant la clé et `encryptSecret`/`db` **jamais atteints** ; `isEncrypted:false` → refusé ;
  écriture sans `Origin` de confiance → **403** distinct ; enveloppe = `ok:false` +
  `error.code` + `correlationId`, message ≤ 300 car.

**Checkpoint** : SC-003 est prouvé ici — la chaîne `POST → resolveServerApiKey → /api/chat`
ne peut plus être amorcée par un anonyme.

---

## Phase 3 — User Story 2 : `/api/storage` (P2)

- [x] **T013** `src/app/api/storage/route.ts` GET — session + `storage:read`, puis `isS3Configured`
  (503 garde les **noms** de variables, jamais leurs valeurs), puis `assessStorageQuery` :
  `?bucket=` → **400 nommant le paramètre** ; lien présigné rendu avec `expiresInSeconds: 900`
  (**non allongé**) et le bucket **dérivé**.
- [x] **T014** POST/DELETE — `assertTrustedOrigin` + `storage:write` ; le `bucket` d'un corps de
  POST est **refusé nommément** comme pour la query ; `error.message` brut (L45, L82)
  **remplacé** par un code machine + message assaini ; mutation refusée = **0 objet** écrit.
- [x] **T015** `src/app/api/storage/route.test.ts` — 401 sans session et **aucun**
  `presignedGetUrl` appelé (mock compté, preuve négative) ; `storage:read` seul → POST 403 et
  `putObject` **jamais** appelé ; `?bucket=` → 400 citant `bucket` ; catégorie inconnue → 400
  nommant la liste fermée ; échec S3 simulé → réponse **sans** le message de l'erreur interne ;
  GET valide → `expiresInSeconds === 900` et bucket = celui du résolveur.

---

## Phase 4 — User Story 3 : catalogue runtime sous `runtime:read` (P3)

- [x] **T016** `src/app/api/runtime/catalogue/route.ts` et `catalogue/skills/route.ts` —
  `baseContext` + `runGuarded` + session + `requireScope(SCOPE.runtimeRead)` ; **payload
  inchangé** pour un porteur (la vue `Catalogue.tsx` ne doit rien voir d'autre changer),
  projection `toSkillView` conservée.
- [x] **T017** `src/app/api/runtime/engines/route.ts` — **suppression du fail-open** (L16–23) :
  un appelant non authentifié obtient **401**, plus jamais un 200 « `authenticated:false` » ;
  `principal.label` et `tenant.slug` (L31–32) **sortent** de la réponse ; le commentaire L5 dit
  ce que le code fait.
- [x] **T018** tests : `catalogue/route.test.ts` **réécrit** (refus 401 sans session, 403 sans
  portée, 200 avec — et **toutes** les assertions d'assainissement LOT 24 conservées à
  l'identique), `catalogue/skills/route.test.ts` et `engines/route.test.ts` **nouveau**
  (401/403/200 + absence de `slug`/`label`).
- [x] **T019** `e2e/lot23-catalogue-code.spec.ts` — les parcours catalogue passent par la voie
  **authentifiée** (`openCockpitAuth`) ; le commentaire L30–34 est corrigé pour dire la vérité
  nouvelle ; **aucune assertion C6 d'anti-fuite retirée**.

**Checkpoint** : `ux-startup-boot` rejoué — `health` et `diagnostic` restent publics et verts
(D-8, FR-015).

---

## Phase 5 — User Story 4 : `/api/dwwm` disparaît (P4)

- [x] **T020** suppression de `src/app/api/dwwm/route.ts` + épreuve de non-régression lue :
  `scanDwwmDirectory`/`syncDwwmToDatabase` ne restent importés que par `scripts/launch.ts`
  (L31, L414, L428) et `src/lib/dwwm/scanner.test.ts` — donc **aucune** voie HTTP vers le scan
  d'un chemin arbitraire, et la capacité opérateur survit hors réseau.

---

## Phase 6 — Client et écran (FR-014 : un refus ne devient pas un inventaire vide)

- [x] **T021** `src/lib/api.ts` — `getJSON`/`postJSON`/`delJSON` deviennent
  enveloppe-aware : un **401/403/400/422** rend `{ok:false, error:{kind:"refusal", code,
  message}}` (message du serveur, jamais inventé), une indisponibilité (503/500/réseau) rend
  `kind:"unavailable"`, et **plus aucun** chemin ne renvoie `null` ambigu ; `getStorageUrl`
  **ne prend plus de `bucket`** (la route le refuse) et dérive par `category`.
- [x] **T022** `src/lib/api.test.ts` — sur une enveloppe `ok:false` 403 : le refus est rendu
  **avec** le message serveur et **sans** liste vide ; sur 503 : `unavailable` ; sur réseau
  mort : `unavailable` ; sur succès : `data` déballée de l'enveloppe.
- [x] **T023** `src/components/apps/Settings.tsx` L712/L728 — le refus est affiché **comme un
  refus** : le message serveur (qui nomme la portée, `requireScope` L61–67) plus, pour un 403,
  la **commande opérateur** (`scripts/operator-account.ts --grant settings:read,settings:write`) ;
  le texte mesuré « Renseigne DATABASE_URL + ENCRYPTION_KEY » n'est gardé **que** pour
  `unavailable`.

---

## Phase 7 — Gardes structurelles, preuves live et portes

- [x] **T024** `src/lib/kernel/routes-governance.test.ts` — **liste d'exceptions gelée** : tout
  `src/app/api/**/route.ts` sans `runGuarded` (ni `requireScope`+`resolveAuth`) doit figurer dans
  une liste nommée de **6** entrées avec la raison de chacune (3 portes de session, `diagnostic`
  public par acquis, `image`/`search` sous session par P061) ; le test **échoue** si une route
  nouvelle s'y ajoute sans arbitrage.
- [x] **T025** `scripts/verify-routes-governed-live.ts` — preuve live Neon (forme
  `node --env-file=.env.local node_modules/tsx/dist/cli.mjs …`), étapes : 401 anonymes sur les
  6 voies, 403 sans portée, **403 + ligne `settings` relue inchangée** après une écriture refusée,
  `?bucket=` refusé, `dwwm` 404, épreuve **anti-fuite** des trames `diagnostic`/`health`,
  recoupement `correlationId` réponse ↔ ligne `[governance]`, **résidu compté et rendu à 0**.
- [x] **T026** `e2e/settings-guard.spec.ts` — navigateur réel sur `:3777` (serveur lancé **avec**
  `KELYOS_DEMO_ENABLED=1`, atelier semé) : sans cookie → GET/POST/DELETE refusés et **écran qui
  affiche le refus**, pas un inventaire vide ; avec session à portées croisées → 403 rendu ;
  avec `settings:write` → pose d'un secret de test **préfixé**, `serverHas` vrai, retrait,
  **résidu 0** vérifié en base (SC-002).
- [x] **T027** sonde rejouée : `node log/v1-probe-routes.mjs` → sortie archivée
  `log/v1-probe-routes-after.log`, fossé d'accès **10 → 4**, les 4 restants justifiés un par un
  (SC-001).
- [x] **T028** cinq portes agrégées et comptes comparés au socle du 02/11 (vitest **2739/22/0**,
  E2E **81/0**, `race-atomicity` 9/0), `git diff --stat -- drizzle/` **vide** (FR-017), et
  **aucune** valeur de `.env.local` lue ni affichée (FR/S C-008). Si un test ne passe pas :
  **on ne touche pas à la garde** pour le rendre vert (FR-018).
- [x] **T029** clôture documentaire : cases `Done When` de `spec.md` cochées **avec la preuve en
  face**, **D-FK-02 radié** au REGISTRE, C-102 passé à LIVRÉ dans `CHANTIERS.md` (étapes, tests,
  E2E), totaux recalculés par sonde. **Aucun commit sans demande explicite** (principe VII).
  — **joué le 02/11** : les **12** cases `Done When` de `spec.md` sont cochées, chacune avec sa
  mesure en face (fossé **10 → 4** nommé un par un, **93** unitaires du périmètre dans le socle
  **2826/22/0**, E2E **86/0**, `git diff --stat -- drizzle/` **vide**) ; `REGISTRE.md` — **D-FK-02
  RADIÉ avec preuve** (avant/après, et **ce que la radiation ne prétend pas** : les 4 restants,
  `image`/`search`, `/api/chat` sans portée, et la **limite n° 1** = `settings` sans colonne tenant,
  **non fermée** → unité distincte), P070 → **LIVRÉE‑PROUVÉE** + ligne « Clôture » ;
  `CHANTIERS.md` — ligne d'index C-102 → **LIVRÉ‑PROUVÉ (29 · 93 · 5)**, section détaillée § 3
  réécrite au réel, **invariant § 6 n° 9** mis à l'état mesuré (**71** `route.ts`, **65** gardés,
  **4** sans garde d'accès, liste **gelée par test**), nouvelle ligne de journal « CLÔTURE » ;
  **totaux recalculés par la sonde** : `node log/v0-totaux.mjs` → `log/v1-totaux-apres-c102.log` =
  **25 lignes** — 4 livrés · 2 en cours · 1 bloqué · 1 fusionné · 17 à ouvrir, **196 étapes ·
  405 tests · 29 E2E**, plus **aucune** ligne « ouverte » ; `docs/GUIDE-PREUVES-KELYOS.md` repris
  avec les formes **mesurées** (§ 1.3 socle `vitest` **sans** `--env-file`, § 1.3 bis `next build`
  **sans** `--env-file` → `ERR_WORKER_INVALID_EXEC_ARGV` sinon, G7 via `node node_modules/tsx/…`),
  correction **datée et laissée en place** plutôt qu'effacée. **Un défaut créé par moi dans cette
  clôture et réparé** : l'ancrage de l'édition sur un **préfixe** de la longue ligne de journal a
  orpheliné sa queue et doublé le séparateur `---` ; réparation par **récupération de la ligne
  telle qu'écrite** dans le transcript (avec vérification avant écriture), normalisation CRLF, puis
  mesure `git diff --numstat` = **61/12** sur le fichier (et non 380/380). **Aucun commit, aucun
  push.**

---

## Dépendances et ordre

- Phase 0 → **bloque** Phase 2/3 (les routes **appellent** les modules purs ; l'inverse
  recréerait une garde par route à vérifier deux fois).
- T005 (portées) → **bloque** T009/T013/T016 (`requireScope` n'a rien à exiger avant).
- T007/T008 (trace) → **bloque** T025 (la preuve live recoupe la corrélation avec la ligne).
- T021/T023 (client/écran) → **bloque** T026 : un E2E sur une route borderée mais un écran qui
  rend `null` prouverait un faux succès d'interface.
- T024, T027, T028 → après **toutes** les routes ; T029 en dernier.
- Ordre des user stories : P1 → P2 → P3 → P4, puis Phase 6 et 7. **P3 et P4 sont indépendants**
  entre eux (aucun fichier commun) et peuvent jouer en parallèle ; **P1 et P2 aussi** (deux
  fichiers de route distincts, deux modules purs distincts).

## Ce que ces tâches ne font PAS (Scope Guard, repris du plan)

Pas de colonne `tenant_id` sur `settings` (migration → unité distincte) ; pas de table
d'historique des refus HTTP ; pas de retouche de `chat`/`search`/`image` (P061 close) ; pas de
statut modifié pour `health`/`diagnostic` ; pas de rétractation d'un lien présigné déjà émis
(900 s) ; pas de `npm install` ni de migration ; **aucun commit, aucun push**.

---

## Portes jouées (T028) — comptes mesurés, face au socle du 02/11

| Porte | Commande réellement jouée | Mesure | Socle 02/11 |
|---|---|---|---|
| G1 types | `node node_modules/typescript/bin/tsc --noEmit` | **EXIT 0**, sortie vide (`log/v1-gate-tsc.log`, 0 octet) | EXIT 0 |
| G2 lint | `node node_modules/eslint/bin/eslint.js .` | **0 erreur / 46 warnings** (`log/v1-gate-eslint.log`) | 0 / 49 |
| G3 unités | `node node_modules/vitest/vitest.mjs run` | **2826 passed / 22 skipped / 0 failed** (205 fichiers passés, 4 skipés) | 2739 / 22 / 0 |
| G4 intégration | `node --env-file=.env.local node_modules/vitest/vitest.mjs run` + les 4 fichiers `*.integration.test.ts` | **22 passed / 0 failed** (`log/v1-gate-integration.log`) | 22 / 0 |
| G5 atomicité | `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/race-atomicity.mjs` | **9 PASS / 0 FAIL**, EXIT 0 (`log/v1-gate-race.log`) | 9 / 0 |
| G6 build | `node node_modules/next/dist/bin/next build` | **EXIT 0**, `✓ Compiled successfully in 47s` ; **aucune route `/api/dwwm`** dans la liste compilée | EXIT 0 |
| G7 catalogue | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | **0 violation** d'invariant, moteurs SANS preuve exacte = **0** | 0 |
| G8 journal | `git diff --stat -- drizzle/` | **VIDE** — aucune migration ajoutée (FR-017) | vide |
| Navigateur | `node node_modules/@playwright/test/cli.js test` (4 workers, serveur `:3777` avec `KELYOS_DEMO_ENABLED=1`) | **86 passed / 0 failed / 0 skipped** (`log/v1-gate-e2e.log`) | 81 / 0 |
| Preuve live | `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-routes-governed-live.ts` | **RÉSULTAT : 100 % OK (0 pas dit non jouable)** | — (nouvelle) |
| Sonde fossé | `node log/v1-probe-routes.mjs` | 71 fichiers `route.ts` · **65 gouvernées** · 6 dans la liste gelée · **fossé d'accès 10 → 4** | 72 · 60 · 12 · **10** |

**Deux formes de commande corrigées par la mesure, pas par l'intention** (à reporting au
`docs/GUIDE-PREUVES-KELYOS.md`) :

- **G3** : avec `--env-file=.env.local`, **75 tests** écrits pour le dépôt **en mémoire**
  (`async-execution`, `cancellation`, `orchestrated-*`, `lot17-*`, continuation) échouent sur
  Neon avec `invalid input syntax for type uuid: "test-tenant-1"`. Ce n'est pas une régression
  de cette vague : c'est la forme de commande. Le socle se joue **sans injection**, forme mesurée
  à 0 échec ; les suites qui exigent la base sont rejouées séparément en G4.
- **G6** : `--env-file` est **refusé** (`ERR_WORKER_INVALID_EXEC_ARGV: --env-file= is not allowed
  in NODE_OPTIONS`) dès que Next engendre un worker ; et Next charge déjà `.env.local` lui-même
  (`- Environments: .env.local`). La forme jouable est donc **sans** le drapeau.

## Décisions prises à l'exécution (consignées, pas rétrodatées)

- **A4 — `runtime:read` entre dans `DEMO_SCOPES`** (`src/lib/kernel/session.ts`). Mesure avant
  décision : `ensureDemoIdentity` **réconcilie** les portées du compte de démo à chaque login
  (`session.ts` L80–111) ; border les trois voies catalogue sur `runtime:read` (FR-008) sans
  changer `DEMO_SCOPES` rendait les sept parcours C1–C7 de `e2e/lot23-catalogue-code.spec.ts`
  **403**, et aucun grant extérieur ne pouvait les sauver. La surface catalogue a déjà été
  livrée (LOT 22/23), elle est en **lecture seule** et ne touche **aucun** domaine métier. Les
  **deux** épingles de liste (`session.test.ts`, `session-lifecycle.test.ts`) et la cardinalité
  `SCOPE` (21 → **25**) sont mises à jour **dans la même décision**. Refusé et écrit : ajouter
  `settings:*` ou `storage:*` au compte de démo — un visiteur public écrasait alors la clé réelle
  de l'opérateur dans la table `settings`, qui est **globale** (clé primaire `key`, aucune colonne
  tenant).
- **Amendement à T026 — la fenêtre de clés passe avant le « secret préfixé »**. T026 demandait la
  pose d'un « secret de test **préfixé** » ; la fenêtre T001 n'admet que les **deux** clés
  canoniques, donc un nom préfixé est refusé 422 par construction. La pose live n'est jouée
  **que si le slot est libre** (sinon `SKIP` compté et dit, jamais un faux succès) et le
  « préfixé » devient la **preuve de refus nommément rendu + résidu SQL à 0** (G5). Le
  nettoyage ne **touche jamais** une ligne préexistante : la purge est conditionnée à l'écriture
  réellement effectuée par le test.
- **Deux E2E rouges mesurés, puis expliqués — aucune garde affaiblie (FR-018)**.
  `cockpit-orchestrated` E17 et `navigation-parcours` N1 échouent au premier run complet, passent
  chacun **seuls** (17/17 et 4/4). Cause mesurée : **contention de 4 workers sur un seul serveur
  de développement**, aggravée par deux imprécisions du test, pas par une garde. (1) E17 cliquait
  `button[title="Annuler la mission"]`.first()` : le panneau rend les **10 missions les plus
  récentes du porteur** (`orchestrated-store.ts` L542, `createdAt desc`) et d'autres suites
  créent des missions actives dans le **même atelier de démo** — le clic pouvait annuler la
  mission d'un autre worker, et la preuve prétendait annuler la sienne. Corrigé par
  `data-testid` d'annexion (`dashboard-mission-<id>`, `dashboard-mission-cancel-<id>`, ajout
  **additif** sans changement de rendu) et par une **lecture d'état en poll borné** plutôt qu'un
  `waitForTimeout(5000)` figé. Même correction pour E11 (comptage global de boutons « Cancel »
  → asserté **sur la ligne de sa propre mission**) et pour E10, dont la variable `missionRow`
  était morte : le test asserting maintenant que **sa** mission est rendue. (2) N1 : le bandeau
  de filtre apparaissait, la **ligne servie par le serveur** non — le délai Playwright par défaut
  (5 s) ne suffit pas quand quatre workers partagent le serveur ; l'attente est **bornée à 20 s**
  (`ATTENTE_LIGNE`) sans changer ce qui est asserté. Rejeu complet après correction :
  **86 passed / 0 failed**.
- **Résidu structurel nettoyé** : le dossier `src/app/api/dwwm/` restait **vide** après la
  suppression de `route.ts` (T020) ; supprimé, pour que la structure du disque ne contredise pas
  la pinnée `routes-governance.test.ts`. `.next/types/` (généré, gitignoré) contenait un
  `validator.ts` périmé référençant la route retirée ; supprimé, régénéré par le build.
