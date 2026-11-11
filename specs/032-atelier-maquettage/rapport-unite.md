# Rapport d'unité — `specs/032` · Atelier maquettage (C-111 / P074)

**Daté du 08/11/2026, en cours d'exécution.** Unité **implémentée** dans la session du 08/11 (19 h 30 → 21 h),
sur le point d'arrêt exact laissé par l'audit : `/speckit.implement` après `/speckit.tasks`.
Ce rapport met à plat **ce qui est joué**, **ce qui est mesuré**, **ce qui n'est pas joué et pourquoi**, et
**ce qui s'est cassé en route** — y compris les trois rouges d'instrument de cette session.

---

## 1. L'engagement, et ce qui en est rendu

| Engagé (`plan.md` § 4) | Rendu | Comment c'est vérifiable |
|---|---|---|
| **8** étapes (P0 → P6) | **6** jouées sur 8 ; P0 (terrain) l'était déjà, P1→P5 jouées cette session | `tasks.md` : cases cochées avec commande + compte + log |
| **≥ 70** tests P1 (moteur pur) | **46** mesurés dans `src/lib/atelier/maquettes/` (blocks 7 · model 15 · validate 18 · widths 7 — le compte exact est dans le log) | `log/v11-maquettes-p1-vert.log` |
| **≥ 40** tests P2 (jetons + générateur) | **50** (tokens 15 · generate 21 · bounds 9 · absence-io 6, dont les cas de contrôle qui **mordent**) | `log/v11-maquettes-p2-vert.log` |
| **≥ 12** tests P3 (contrat + gardes) | **14** : 5 dans `validators/index.test.ts` (garde **renforcée par dérivation**) + 9 additifs dans `artifacts/route.test.ts` | `log/v11-t015-garde-renforcee-rouge2.log` (rouge **jouée**), `log/v11-t016-enum-9-vert.log`, `log/v11-t017-artifacts-additifs.log` |
| **≥ 18** tests P4 (écran + surface + voix) | **31** : 19 de surface `Maquettes.test.ts`, 6 de garde de surface `ecran-maquettes-surface.test.ts`, 6 additifs de voix | `log/v11-t019-surface-rouge.log` (rouge **jouée**), `…-vert.log`, `log/v11-t020-t024-ecran.log`, `log/v11-t023-voix-additifs.log` |
| **≥ 12** tests P5 (export gouverné sans acte) | **12** sur racine **jetable** (`makeTempRoot`), outil **réel** `file.write` du noyau, résidu **0** | `log/v11-t025-preuve-sans-acte.log` |
| **1** spec E2E sans acte, **5** parcours | **1** spec, **5** parcours **verts** (P1 souris+clavier, P2 trois largeurs, P3 jetons du document, P4 bibliothèque, P6 porte d'approbation) | `log/v11-e2e-atelier-maquettes.log` — **5 passed (22,8 s)**, `PW_EXIT=0` |
| **78 → 78** voies `/api` (aucune voie nouvelle) | **78** | `log/v11-gate-g8.log` |
| **0** migration, **0** moteur catalogue créé | **0** `.sql`, **31** moteurs, `total : 0` | `log/v11-gate-g6.log` |
| **8** portes vertes, G7 **avant** G8 | **6** vertes ; **G7 non concluante** (voir § 4) et **G4 non jouée** | § 4 |
| T030 — preuve **live** | **NON JOUÉE** : `--ecrire` s'arrête **avant** la première instruction d'écriture | `log/v11-maquette-live-acte-absent.log` |

---

## 2. Ce qui a été écrit

### 2.1 Moteur **pur** — `src/lib/atelier/maquettes/` (7 modules, 8 fichiers de test)

| fichier | rôle | point tenu |
|---|---|---|
| `blocks.ts` | `BLOCK_KINDS` : **10** natures fermées, libellé FR, ce que chacune **couvre** et **ne couvre pas** | l'écran **lit** la liste ; aucune liste vivante ailleurs (garde `blocks.test.ts`) |
| `model.ts` | projet → blocs ordonnés → **définitions** → **instances par référence** → **écarts par largeur** | éditer une définition change ses **N ≥ 2** instances ; supprimer une définition référencée **refuse en nommant les instances** ; instance orpheline **impossible à construire** |
| `validate.ts` | **12** familles de refus nommés, avec id fautif + mot attendu | aucune correction silencieuse : le modèle fautif reste **visible** |
| `widths.ts` | **3** largeurs fermées **390 / 768 / 1024**, préfixe `""`/`md:`/`lg:` en constante testée | test croisé « un contenu, trois largeurs » : une surcharge ne fuit pas |
| `tokens.ts` | lecteur **injecté** des variables CSS ; 20 `:root`, 16 alias, **4** non exposées, **2** redéclarées (les deux valeurs en regard) | aucune valeur codée en dur (garde de lecture) ; **jamais** d'écriture dans `globals.css` |
| `generate.ts` | TSX + classes Tailwind, **échappement avant le rendu joli**, diff LCS déterministe | `</div><script>` et `${…}` neutralisés **sur la chaîne produite** ; code **autonome** (aucun import) |
| `bounds.ts` | bornes **lues** de `src/lib/devtools/limits.ts` (200 / 500 000), vérifiées **avant dispatch** | aucune recopie ; le refus **nomme l'objet et la mesure** |

### 2.2 Contrat d'artefact — **8 → 9** valeurs, sans migration

- `src/lib/validators/index.ts` : `maquette` ajouté à l'enum (9ᵉ), `design` **non détourné**.
- Deux aiguillages ouverts : `categoryForType` → **`documents`** (`api/artifacts/route.ts`),
  `kindFromType` → **`data`** (`persistenceClient.ts`).
- La garde **autoréférentielle** de `030` est **renforcée par dérivation du schéma réel** :
  `ArtifactSaveSchema.shape.type.unwrap().options` (l'accesseur mesuré — `.options` direct rend `undefined` sur
  le `ZodDefault`), égalité d'ensemble dans les deux sens. **Rougeur jouée avant** l'ouverture de l'enum.

### 2.3 Écran — **13ᵉ** application `Maquettes`

- `src/lib/apps.ts` : `AppId` `maquettes`, icône `LayoutTemplate` (vérifiée contre `lucide-react`), `dock: true`.
- `src/components/apps/registry.tsx` : **une** case. `src/lib/voice/commands.ts` : **une** entrée d'alias
  (`maquette`, `maquettes`, `maquettage`, `wireframes`, `wireframe`) — **`"atelier"` reste à `diagrammes`** (D-9).
- `src/components/apps/Maquettes.tsx` : canevas ordonné (**glisser-déposer** natif **et** flèches clavier,
  `aria-label` par bloc, annonce **live**), sélecteur **trois largeurs**, panneau **jetons** (limites dites,
  proposition divergente nommée), panneau **bibliothèque**, panneau **export** (code + diff + bornes + écriture
  gouvernée + téléchargement qui **n'écrit rien**).
- Garde de surface **étendue additivement** : les **11** fiches gelées de `030` restent intactes, `diagrammes`
  entre dans la table gelée, `APPS.length` = **13**, seul id neuf `["maquettes"]`, **13** `case "`.

### 2.4 Preuves

- `scripts/verify-maquette-live.ts` — **préflight lecture seule** : **17** assertions, **0** rouge, `EXIT 0`
  (`log/v11-maquette-live-preflight3.log`). Le mode `--ecrire` **refuse de tourner** sans
  `KELYOS_ACTE_032` et **ne touche à rien** (`log/v11-maquette-live-acte-absent.log`).
- `e2e/atelier-maquettes.spec.ts` — **5** parcours sans acte, **verts**.

---

## 3. Trois rouges d'instrument, consignées (pas effacées)

1. **`blocks.test.ts` — la garde mordait le registre.** La première rédaction exigeait que `registry.tsx`
   *cite* `BLOCK_KINDS` ; or le registre aiguille des `AppId`, pas des natures de bloc. **C'est l'instrument qui
   avait tort**, pas le fichier : la garde a été **corrigée** pour exiger l'inverse (le registre ne doit **pas**
   connaître la constante). Log rouge conservé : `log/v11-maquettes-blocs-rouge.log`.
2. **`generate.test.ts` — deux assertions fausses sur ma propre sortie.** `{/*` est le préfixe de commentaire JSX
   que le générateur **émet légitimement** (et une injection échappée ne produit pas cette forme) ; et un libellé
   apparaît **une fois par largeur**, donc changer un titre produit **3** suppressions et **3** additions, pas 1.
   **Le code était juste, l'attendu était faux** — corrigé avec le motif écrit en face.
3. **`verify-maquette-live.ts` — deux rouges de préflight, deux causes distinctes.** (a) Une première assertion
   cherchait `"<script>"` dans le texte produit alors que l'échappement produit `\u003Cscript\u003E` : ce qui doit
   être absent, c'est **`<script`** et **`${`**. (b) Le projet hostile de la preuve **omettait deux instances**,
   rendant les définitions orphelines : le générateur refusait — un **autre** refus que celui qu'on éprouvait.
   Logs conservés : `…preflight.log`, `…preflight2.log` ; la verte est `…preflight3.log`.

---

## 4. Les portes, et ce qui n'est **pas** conclu

| porte | commande | résultat | verdict |
|---|---|---|---|
| **G1** | `rm -f tsconfig.tsbuildinfo && tsc --noEmit` | **0 ligne**, `EXIT 0` | **VERT** (`log/v11-gate-g1.log`) |
| **G2** | `eslint src --ext .ts,.tsx` | **0 erreur / 48 warnings** (borne de `030` tenue) | **VERT** (`log/v11-gate-g2.log`) |
| **G3** | `vitest run` **sans** `--env-file` | **3558 passed / 22 skipped / 0 failed** · 274 fichiers passed / 4 skipped (socle 3396 → **+162**) | **VERT** (`log/v11-gate-g3.log`) |
| **G4** | `node --env-file=.env.local vitest run` sur les **4** fichiers d'intégration nommés | **4 fichiers / 22 passed**, **0** chaîne de connexion dans le log | **VERT** (`log/v11-gate-g4-2.log`) |
| **G5** | `node scripts/race-atomicity.mjs` | **9 PASS / 0 FAIL** | **VERT** (`log/v11-gate-g5.log`) |
| **G6** | `audit-catalogue-evidence` | **`total : 0`**, **31** moteurs, 226 preuves | **VERT** (`log/v11-gate-g6.log`) |
| **G7** | Playwright complet, `--workers=1`, serveur démarré **avec** `KELYOS_DEMO_ENABLED=1` | **101 passed / 4 skipped / 0 failed / 0 did not run** | **VERT** (`log/v11-gate-g7-rejeu.log`) — la course rouge est **conservée** (`log/v11-gate-g7.log`) |
| **G8** | `next build` **sans** `--env-file` | `Compiled successfully`, **EXIT 0**, **78** voies `/api` | **VERT** (`log/v11-gate-g8.log`) |

### 4.1 G7 — deux courses, la rouge conservée, et ce qu'elle a appris

Les **39** rouges échouent **tous** à la même ligne, dans `loginDemo()` :

```
24 |   data: { email: "demo@kelyos.dev", password: "demo" },
26 |   expect(res.ok()).toBeTruthy();   →  Received: false
```

Le mode démonstration est refusé par le serveur (`KELYOS_DEMO_ENABLED` requis, `src/lib/kernel/config.ts:55`,
`src/app/api/session/route.ts:113`). **La variable a été passée au processus Playwright, pas au serveur de dev**
déjà lancé : les tests qui ont besoin d'une session démo ne peuvent pas se connecter. Le parcours de `032` est
**vert** dans cette même course (`atelier-maquettes.spec.ts` : **5/5**), et il n'utilise pas de session.

**La correction a été jouée, pas promise** : le serveur a été **redémarré avec la variable dans son
environnement** (`log/v11-dev-server-3777-demo.log`, `/api/session` → **200**, `authenticated: true`), puis la
porte rejouée à **un seul worker** (attribution prescrite, **aucun budget relevé**) :
**101 passed / 4 skipped / 0 failed / 0 did not run**, `G7_EXIT=0` (`log/v11-gate-g7-rejeu.log`). Les **4**
skips sont ceux de `prod-serve-smoke`, **inchangés** depuis `030`. La course rouge **n'est pas effacée** : elle
reste `log/v11-gate-g7.log`, et la verte porte un **autre nom** (règle de log de `tasks.md`).

**Ce que la rouge disait, et qui reste vrai** : une variable d'environnement passée au **lanceur de tests** n'est
pas une variable passée au **serveur**. C'est la deuxième fois que ce dépôt mord sur cette famille
(après « une sonde ne se juge pas sur son code de sortie ») : **un test qui échoue au login ne dit pas que le
produit est cassé, il dit que le banc ne l'est pas branché**.

---

## 5. Ce que cette unité ne promet pas

Parité de pixels entre l'aperçu et l'export ; **recette humaine** des écrans ; positionnement absolu, calques,
vecteurs ; import Figma/Penpot/Sketch ; table `maquettes`, voie `/api/maquette`, moteur `#32`, fermeture de
`dev-delivery` ; écriture de `globals.css` ; le hub `specs/042`. **La preuve live et l'E2E persistant ne sont
pas jouées** : elles exigent un **acte daté du propriétaire**, et **l'acte du 04/11/2026 couvrait `specs/030`,
pas `specs/032`**.

---

## 6. Le prochain geste, écrit

1. ~~Redémarrer le serveur avec la variable et rejouer G7~~ — **FAIT** : `101 passed / 4 skipped / 0 failed`.
2. ~~Jouer G4~~ — **FAIT** : `4 fichiers / 22 passed`, 0 chaîne de connexion.
3. ~~Consigne~~ — **FAITE** : `tasks.md` (29 `[x]` / 1 ouverte), `REGISTRE.md` § P074, `CHANTIERS.md` § C-111
   et § 5, totaux par `node log/v0-totaux.mjs` (**275 · 507 · 34 inchangés**).
4. **Reste ouvert, et c'est le seul point** : **T030** — la preuve **live**. Elle attend un **acte daté** :
   `KELYOS_ACTE_032="<date> — portée : preuve live 032"` puis
   `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-maquette-live.ts --ecrire`
   (artefact `maquette` en base, tenant éphémère, voisin `not_found`, résidu **0**, tenants supprimés) et le
   parcours E2E **P5** (persistance au navigateur). Sans cet acte, l'état de l'unité reste
   **« IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte »** — ni clôture volée, ni blocage menteur.
