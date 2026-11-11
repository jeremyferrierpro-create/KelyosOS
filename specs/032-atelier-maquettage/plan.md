# Implementation Plan — 032 · Atelier maquettage (C-111 / P074)

**Unité** : `specs/032-atelier-maquettage` · **Chantier** : C-111 · **Feature registre** : P074
(admise le 08/11/2026, **avant** ce plan — FR-004 tenue : inscription REGISTRE + CHANTIERS + journal § 5
antérieure, totaux relus **275 · 507 · 34** identiques avant/après, `log/v11-totaux-admission-032-verif2.log`).
**Position** : cinquième de l'ordre ratifié (`docs/CHAINE-PRODUCTION-CLIENT.md` § 7 :
`039 → 043 → 044 → 030 → **032** → 042`), immédiatement après `030` (**LIVRÉ‑PROUVÉ le 08/11/2026**) et
**avant** le hub `042` (C-121 / P066, Production web) qui consommera `#29`, `#30` et l'atelier.

**Deux niveaux de preuve, séparés AVANT le jeu (D-7 / E7)** : la preuve **sans acte** (racine jetable, base
simulée, résidu **0**) est jouée par cette unité ; la preuve **live** (base Neon + disque réel de l'atelier
démo) exige la **confirmation explicite datée du propriétaire**. L'acte du **04/11/2026** couvrait les
preuves de `specs/030`, **pas** celles-ci. Sans acte, l'état s'écrit « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE
à l'acte** » avec son compteur (invariant 15) — ni clôture volée, ni blocage menteur. La section « acte
engagé » (§ 8.2) est écrite ici **avant** l'acte, pas reconstituée après.

---

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

| # | Fait | Preuve (rejouable) |
|---|---|---|
| 1 | **Aucune dépendance de canevas** : 30 dépendances, balayage `dnd`, `drag`, `drop`, `resiz`, `movable`, `interact` → **AUCUNE** ; `figma`, `sketch`, `penpot`, `storyblok` → **AUCUNE** | `log/v10-probe-maquettage4.log` A1 (sonde A1, lecture seule) |
| 2 | **Aucun point de rupture d'écran dans le dépôt** : « breakpoint » = 3 fichiers, tous tests de migration ; l'échelle vient du framework : Tailwind **4.3.0**, `theme.css:325` `--spacing: 0.25rem`, `:327-331` `sm 40rem · md 48rem · lg 64rem · xl 80rem · 2xl 96rem`, aucun `tailwind.config.*` | `log/v10-mesures-tailwind.log` commandes 1‑3 |
| 3 | **La source des jetons existe** : `src/app/globals.css` **340** lignes, **20** valeurs `:root` (4‑31) + **16** alias `@theme inline` (33‑50) = **36** ; **4** non exposées (`--line-strong`, `--accent-soft`, `--radius`, `--shadow-win`), **2** redéclarées (`--font-sans`, `--font-mono`, pile de secours perdue) | `log/v10-probe-maquettage4.log` A4 ; `log/v10-mesures-tailwind.log` |
| 4 | **La dépendance annoncée « 030 jeux de composants » n'est PAS satisfaite** : `src/lib/atelier` = 21 fichiers, **0** `.tsx`, **0** export PascalCase, **0** primitif ; `src/components/ui` = 5 fichiers sans primitif de mise en page (E1 / D-3) | `log/v10-probe-maquettage4.log` A6 |
| 5 | **L'outil d'écriture existe et est borné** : `file.write` `subpath` ≤ **200**, `content` ≤ **500 000**, `createOnly`, risque **high**, `mission:write`, `resolveWithinRoot` ; bornes déclarées dans `src/lib/devtools/limits.ts:36-40` (`subpathMax: 200`, `contentMax: 500_000`) ; chemin écran `useKelyos.runGovernedTool` (`src/store/useKelyos.ts:1299`), approbation **#09** (`src/lib/kernel/execution.ts:141`), patron Terminal (`Terminal.tsx:75` : jamais de relance seule) | `src/lib/kernel/tools-dev.ts:318-388` ; `log/v10-probe-maquettage4.log` A7 |
| 6 | **La persistance existe** : `artifacts` 14 colonnes, `project_id` présent, **0 `CHECK` sur `type` re-mesuré en base** par cette sonde (pas recopié de `030`), `varchar(50)` `NOT NULL`, 1 valeur distincte (`doc`) ; enum zod **8** valeurs (`src/lib/validators/index.ts:49`), `design` aiguillé `documents` (`api/artifacts/route.ts:42`) et `note` (`persistenceClient.ts:274`) | `log/v10-probe-maquettage4.log` A5 ; ligne 49 relue le 08/11 |
| 7 | **La garde autoréférentielle est mesurée** : `validators/index.test.ts:58-63` construit sa liste localement ; `type` porte `.default("doc")` → `ZodDefault`, `.options` y rend `undefined` ; l'accesseur réel est **`ArtifactSaveSchema.shape.type.unwrap().options`** (zod **4.6.7**) | `log/v10-mesures-tailwind.log` commande 7 |
| 8 | **La surface est gelée à 12** : `AppId` = 12 = `APPS` = 12 ; `ecran-diagrammes-surface.test.ts` : `:79` `toHaveLength(12)`, `:76-78` id neuf `["diagrammes"]`, `:105` 12 `case "`, `:110-119` 0 occurrence dans les 4 surfaces du shell ; alias `"atelier"` déjà possédé par `diagrammes` (`voice/commands.ts:123`, garde `commands.test.ts:246`) | `log/v10-probe-maquettage4.log` A2 ; fichiers relus |
| 9 | **Le patron sans acte existe et est vert** : `src/lib/kernel/test-root.ts` `makeTempRoot()`/`removeTempRoot()` (039 T006, défaut D-FK-06) ; `src/lib/workspace/service.test.ts:14,26-42,55` simule `@/lib/db` et touche un `mkdtemp` réel nettoyé en `afterEach` | `log/v10-probe-maquettage4.log` A7 |
| 10 | **Dénominateurs au jour d'ouverture** : routes **78**, tables **57**, migrations **29**, applications **12**, enum artefact **8** ; socle **3396 passed / 22 skipped / 0 failed** (263 fichiers), eslint **0 erreur / 48 warnings**, G7 **96 passed / 4 skipped**, G6 **`total : 0`** (31 moteurs / 226 preuves / 212 exacts), G8 **78** voies | `log/v10-probe-maquettage4.log` A8 ; logs de clôture `030` (`log/v9-gate-*.log`, `log/v9-t028-audit-rejeu.log`) |

## 2. Architecture de l'unité

### 2.1 Moteur **pur** — `src/lib/atelier/maquettes/` (FR-001…FR-008, FR-013…FR-014)

Aucun import de `react`, aucun réseau, aucune horloge, aucun `Math.random`, aucun `eval` — garde par
**lecture des modules** (patron `absence-io-*.test.ts` de `030`/`044`).

| Fichier | Rôle | Contrainte tenue |
|---|---|---|
| `blocks.ts` | `BLOCK_KINDS` : liste **fermée** des natures de bloc, libellé FR, couvre / ne couvre pas (FR-002). Une seule liste vivante ; l'écran **la lit** | nature hors liste → refus nommé, jamais de bloc vide « pour faire joli » |
| `model.ts` | Types : projet → blocs ordonnés → **définitions** (id) → **instances** (id + écarts) → surcharges par largeur (FR-001, FR-005). Les surcharges ne portent que des **écarts** (disposition, colonnes, visibilité), jamais une copie d'arbre (FR-004) | instance orpheline **impossible à construire** ; aucun champ de mise en page propre à une vue (test croisé, patron `030` FR-011) |
| `validate.ts` | Validation **avant rendu** (FR-003) : nature inconnue, ordre dupliqué/troué, largeur inconnue, définition absente, texte vide → refus **motivé** avec id fautif + mot attendu ; le modèle fautif reste visible | ≥ 12 familles de refus (SC-002), aucune correction silencieuse |
| `widths.ts` | **Trois largeurs fermées** : 390 / 768 / 1024, correspondance largeur → préfixe (`md:`, `lg:`) en **constante testée** (FR-007, D-6), alignée sur `theme.css:327-329` mesuré | pas de barème inventé : l'aperçu et le préfixe émis signifient la même chose |
| `generate.ts` | Générateur **pur** modèle → **TSX + classes Tailwind** (FR-013, D-1), déterministe et diffable ; échappement JSX de tout texte saisi (`<`, `>`, `{`, `}`, `"`, backslash) ; espacements = multiples de `--spacing` (FR-012) ; code **autonome**, aucun import `@/components/ui` (FR-014) | texte hostile **refusé ou échappé**, test sur la **chaîne produite** (SC-003) ; diff ligne à ligne contre un texte existant fourni par l'appelant |
| `bounds.ts` | Bornes de l'outil vérifiées **avant dispatch** (FR-014) : `subpath` ≤ 200, `content` ≤ 500 000, **lues de `src/lib/devtools/limits.ts:39-40`**, pas recopiées ; hors borne → refus nommé avec la mesure, **aucun appel** | une seule source des bornes ; le refus nomme l'objet et la mesure |

### 2.2 Lecteur de jetons — `src/lib/atelier/maquettes/tokens.ts` (FR-009…FR-012)

**Lecture à l'exécution** des variables CSS du document (`getComputedStyle` sur `:root`) — le module est
pur dans sa signature (il reçoit un lecteur injecté), l'injection réelle se fait à l'écran. **Aucune** table
parallèle, **aucune** valeur de jeton codée en dur dans un module TypeScript : garde par lecture des modules
(patron `absence-io`). Le lecteur rend : les **20** valeurs `:root`, les **16** alias, les **4** non exposées
et les **2** polices **avec les deux valeurs en regard** (FR-010). Une proposition de valeur est stockée dans
la maquette, marquée **divergente** tant qu'elle n'est pas dans la source, exportée comme **bloc explicite**
(FR-011) ; la divergence est **nommée**, jamais fondue. **Aucune écriture dans `globals.css`** — vérifié par
garde de lecture (aucun appel d'écriture, aucun chemin `globals.css` en écriture).

### 2.3 Contrat d'artefact ouvert **sans migration** (FR-017, FR-018, FR-021)

`ArtifactSaveSchema.type` passe de **8** à **9** valeurs, **additivement** : `maquette` (8 caractères pour
`varchar(50)`). Les huit existantes gardent leur sens ; `design` **n'est pas détourné**. Les deux aiguillages
sont ouverts explicitement : `categoryForType` → **`documents`** (`api/artifacts/route.ts`), `kindFromType` →
**`data`** (`persistenceClient.ts`). **0 `CHECK` re-mesuré en base** par la sonde d'ouverture (fait 6) ; si
une relecture contredisait la probe, **le plan s'arrête** et le fait est dit (invariant 15). La garde
autoréférentielle (`validators/index.test.ts:58-63`) est **renforcée** : compte et liste **dérivés du schéma
réel** par **`.shape.type.unwrap().options`** (l'accesseur mesuré, pas `.options` qui rend `undefined` sur le
`ZodDefault`), plus égalité d'ensemble dans les deux sens. **Rougeur jouée avant** : la garde renforcée
attend 9 valeurs dont `maquette`, l'enum en porte encore 8 → rouge consignée, puis l'ouverture la rend verte.

### 2.4 Export gouverné — **aucune voie nouvelle** (FR-015, FR-016)

L'écriture passe **uniquement** par `useKelyos.runGovernedTool` → `file.write`, risque **high**,
`createOnly` **par défaut**, approbation **#09**, confinement `resolveRootForMission` / `resolveWithinRoot`.
**Aucun octet avant la décision humaine** ; après décision, le runtime ne reprend **jamais** seul (relance
humaine, patron `Terminal.tsx:75`). Le verdict affiché est **relu du persisté**. L'écran montre **le code et
le diff avant** de demander la décision, et offre un **téléchargement** qui n'écrit rien. Dénominateur écrit
**avant** le jeu : routes **78 → 78**, comptées par `grep -cE "^[├└] ƒ /api"` sur le log de build ; tout écart
est **nommé** et attribué.

### 2.5 Écran (FR-006, FR-008, FR-019, FR-020)

`apps.ts` : `maquettes` (13ᵉ `AppId`, nom FR **Maquettes**, icône lucide réellement connue, `minW ≤ w`,
`minH ≤ h`, `dock: true`) → `Maquettes.tsx` avec (i) **canevas** de blocs ordonnés, réordonnancement
**pointeur** (aucune bibliothèque, mesuré fait 1) **et clavier** (monter/descendre, focus visible,
`aria-label` par bloc, annonce live), (ii) sélecteur **trois largeurs** + aperçu **projection** (`role`,
alternative textuelle, couleurs des jetons **lus**, jamais de `dangerouslySetInnerHTML` sur du texte saisi),
(iii) panneau **jetons** avec les limites **dites** (4 + 2), (iv) panneau **bibliothèque** (définitions +
instances), (v) actions *enregistrer · recharger · exporter TSX (code + diff + téléchargement) · écriture
gouvernée*, (vi) panneau **export** avec demande d'approbation et verdict relu. Alias voix : `maquette`,
`maquettes`, `maquettage`, `wireframes` — **pas** `"atelier"` (D-9, collision mesurée). Ouverture dictable
**sans grammaire nouvelle** (libellé dérivé de `APPS`).

La garde de surface de `030` est **étendue additivement**, sa **rougeur jouée avant** : poser la 13ᵉ
application met `toHaveLength(12)`, l'id neuf et le compte de `case "` en rouge → log de rouge nommé →
extension : les **11** lignes gelées restent **octet pour octet**, `diagrammes` entre dans la table gelée,
`APPS.length` = **13**, seul id neuf `["maquettes"]`, **13** `case "`, preuve de dérivation exigée pour
`"maquettes"` dans les 4 surfaces du shell. **Aucune garde affaiblie pour obtenir un compte.**

### 2.6 Catalogue (D-8)

**Aucun moteur créé, aucune entrée révisée par défaut.** `dev-delivery` reste ouvert, ses 4 `missing`
restent vrais, `specs/032` **n'est pas ajouté** à son `trackedBy` (cette unité ne reprend aucun des 4).
L'audit G6 doit rendre **`total : 0`** avec **31** moteurs ; si un statut bouge, c'est **par la mesure** et
le motif est écrit au journal — sinon le catalogue est **laissé tel quel** et le motif est écrit.

## 3. Ordre TDD de l'unité

1. **Rouge d'abord** sur `blocks.ts` + `model.ts` + `validate.ts` : natures fermées, bibliothèque par
   référence, ≥ 12 refus nommés → rouge **jouée et consignée** avant la verte.
2. `widths.ts` + test croisé « un contenu, trois largeurs » (FR-004 / SC-004) ; then `generate.ts` :
   l'**échappement hostile est écrit avant le rendu joli** (sécurité en amont, patron `030`), cas
   `</div><script>` et `${…}` sur la chaîne produite ; `bounds.ts` lit `devtools/limits.ts`.
3. `tokens.ts` : lecteur injecté, garde d'absence de valeurs codées en dur, les 4 + 2 limites **dites**,
   divergence nommée ; garde qu'aucun module n'écrit `globals.css`.
4. Contrat : garde autoréférentielle **renforcée d'abord** (rouge : 9 attendues, 8 réelles, accesseur
   `.unwrap().options`), puis ouverture de l'enum + les deux aiguillages, tests **additifs** de
   `/api/artifacts` (régression des 8 anciennes valeurs, `maquette` → `documents` + `data`).
5. Écran : pose de la 13ᵉ application → **rouge de la garde de surface jouée** → extension additive →
   verte ; voix (alias sans `"atelier"`, couverture exacte, non-collision), clavier + pointeur, focus.
6. Export gouverné : preuve **sans acte** sur `makeTempRoot` (base simulée patron `workspace/service.test.ts`,
   `removeTempRoot`, résidu **0**) : aucun octet avant approbation, `createOnly`, confinement, verdict relu.
7. `scripts/verify-maquette-live.ts` écrit avec **préflight lecture seule** (objets absents nommés) et mode
   `--ecrire` **suspendu à l'acte daté** ; le préflight seul est rejouable sans mandat. L'E2E qui persiste
   et la preuve live ne sont joués que **sous acte** (§ 8.2).
8. E2E **sans acte** : `e2e/atelier-maquettes.spec.ts` (P1 pose souris+clavier, P2 trois largeurs, P3 jetons
   contre les vraies variables CSS, P4 bibliothèque, P6 porte d'approbation **arrêtée avant décision** —
   elle n'écrit rien). Puis les huit portes, **G7 avant G8**.

## 4. Étapes engagées, et chiffres tenus

| Étape | Engagé (tableau maître, **non réécrit**) | Second niveau d'engagement, tendu ici **avant** mesure |
|---|---|---|
| P0 terrain | fait (sonde du 08/11, 4 courses, la 4ᵉ seule citée) | — |
| P1 moteur pur (blocs, modèle, validation, largeurs) | « 4 tests » pour l'unité entière | **≥ 70** : natures fermées + ≥ 12 refus nommés + référence/propagation (N ≥ 2) + test croisé trois largeurs + déterminisme ≥ 2 + absence-io ≥ 6 |
| P2 jetons + générateur | (inclus dans les 4) | **≥ 40** : lecteur + 4/2 limites + divergence + garde de lecture ≥ 10 ; échappement hostile ≥ 8 sur la chaîne produite + diff + bornes avant dispatch + code autonome |
| P3 contrat + gardes | — | **≥ 12** : enum 9, régression des 8, deux aiguillages, garde renforcée (rouge jouée), additifs `route.test.ts` |
| P4 écran + surface + voix | — | **≥ 18** : surface additive (11 gelées intactes), dérivation du shell, voix sans collision, clavier/pointeur, aperçu projection |
| P5 export gouverné sans acte | — | **≥ 12** : aucun octet avant décision, `createOnly`, confinement, racine jetable, résidu **0** |
| P6 preuves + portes | « 1 E2E » | **1** spec E2E sans acte (**5** parcours P1‑P4 + P6) ; la preuve live et l'E2E qui persiste sont **suspendues à l'acte** (E7), pas comptées comme jouées |

**Écart engagé ↔ rendu, dit à la clôture, pas gommé** : le tableau maître engage **8 étapes · 4 tests ·
1 E2E** ; les compteurs ci-dessus sont plus élevés et l'écart sera **attribué** au lot propre + additifs
(patron `030` : `it.each` compté par **cas**, nouveaux fichiers par `git status --porcelain` → `??`,
additifs par `git diff` sur les fichiers `M`), sans que la somme d'engagements du registre bouge
(**275 · 507 · 34**) — un engagement se corrige en page 2 du registre, pas à la source.

## 5. Écarts dits (avant l'écriture, pas après)

1. **Dépendance « 030 jeux de composants » non satisfaite** (E1 / D-3) — bibliothèque de blocs-modèles
   écrite ici ; l'écart est nommé, pas tu.
2. **Les 4 + 2 limites des jetons sont affichées** (E2 / E3) — aucun panneau ne laisse croire que « tous
   les jetons sont exportables » ; les espacements viennent du framework et c'est **dit**.
3. **La garde autoréférentielle est renforcée, pas contournée** (E4) — accesseur mesuré
   `.unwrap().options`, rougeur jouée ; la première rédaction de FR-021 (`.shape.type.options`) aurait
   comparé `undefined` : corrigée avant le plan, mesure en face.
4. **La surface gelée mord, et c'est voulu** (E5) — rouge jouée avant l'extension additive ; les 11 lignes
   gelées ne bougent pas d'un octet.
5. **La phrase devenue fausse de `030` spec.md:21 n'est pas réécrite** (E6) — nommée avec sa date.
6. **Preuve live sous acte daté seulement** (E7 / D-7) — sans acte : « IMPLÉMENTÉ · preuve LIVE SUSPENDUE
   à l'acte » avec compteur ; l'acte du 04/11 ne couvre pas cette unité.
7. **Les dénominateurs montent et l'écart est attribué** (E8) — socle recalculé, lot propre + additifs,
   engagement maître non réécrit.
8. **Règle de contention (patron `030` § 5.8, reprise ici)** : si une verte coûteuse de contention apparaît
   en G7, l'attribution est **jouée** (`--workers=1`) et **aucun budget n'est relevé**. Une rouge ne
   s'efface pas : on nomme un **autre log**, on ne réécrit pas le premier.
9. **Pas de parité de pixels, pas de recette humaine** — l'aperçu est une projection, l'export du texte ;
   Playwright prouve le parcours, pas l'œil (limite nommée comme `030`/`043`/`044`).
10. **Le segment 3 de la chaîne reste OUVERT** — le hub `042` n'est pas écrit ici, le CDC validé n'est pas
    consommé ici (D-10) ; aucun label de clôture volé (invariant 15).

## 6. Portes (huit, formes de commandes validées)

| Porte | Commande exacte | Attendu |
|---|---|---|
| G1 | `rm -f tsconfig.tsbuildinfo && node node_modules/typescript/bin/tsc --noEmit` | **0 ligne**, `EXIT 0` (froideur exigée) |
| G2 | `node node_modules/eslint/bin/eslint.js src --ext .ts,.tsx` | **0 erreur**, **48 warnings** (borne reprise ou écart attribué) |
| G3 | `node node_modules/vitest/vitest.mjs run` **sans** `--env-file` | socle **≥ 3396**, 22 skipped, **0 failed**, écart **attribué** au lot propre + additifs |
| G4 | intégrations **avec** `--env-file`, fichiers nommés | **0 failed**, **aucune chaîne de connexion** dans le log |
| G5 | `node scripts/race-atomicity.mjs` | **9 PASS / 0 FAIL**, résidu 0 rendu par le log |
| G6 | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | **`total : 0`**, **31** moteurs (D-8 : aucun créé) ; dénominateurs **lus du log** |
| G7 | `KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test` | **0 failed / 0 did not run**, les 4 skips `prod-serve-smoke` **inchangés** ; contention → `--workers=1`, **aucun budget relevé** |
| G8 | `node node_modules/next/dist/bin/next build` **sans** `--env-file`, **après** G7 | `✓ Compiled successfully`, `BUILD_EXIT=0`, **78** voies `/api` (78 → 78, aucune voie nouvelle), comptées par `grep -cE "^[├└] ƒ /api"` |

**Ordre imposé** : G7 **avant** G8 (le `.next` partagé fabrique un rouge, leçon consignée de `030`).

## 7. Ce que ce plan ne fait PAS (scope guard)

- Pas de hub `specs/042` (C-121 / P066), pas de consommation du CDC validé, pas de fermeture de
  `dev-delivery` ni ajout à son `trackedBy` (D-8 / D-10).
- Pas de Gantt/Kanban (`031`), pas d'éditeur multi-fichiers (`033`), pas de déploiement (`035`).
- Pas de table `maquettes`, pas de voie `/api/maquette`, pas de moteur `#32`, pas de migration
  (57 → 57, 78 → 78, 29 → 29).
- Pas d'écriture dans `globals.css` ni dans aucun jeton du dépôt ; pas de positionnement absolu, pas de
  calques/vecteurs ; pas d'import Figma/Penpot/Sketch ; pas de service de rendu externe ; pas de dépendance
  ajoutée ; pas de fournisseur ni de modèle nommé par l'agent.
- Pas de preuve live ni d'E2E persistant **sans acte daté** ; pas de `PROVEN-LIVE` décidé par l'agent.
- Pas de commit, pas de push (principe VII / G12) ; aucune valeur de `.env.local` lue ou affichée.

## 8. Point d'engagement (écrit avant le jeu)

### 8.1 Limites de l'unité

Cette unité **n'écrit pas** dans la base hors ce que `/api/artifacts` y écrit déjà **sous acte**, **ne touche
pas** `drizzle/`, **n'installe aucune dépendance**, **ne pousse aucun commit**, **n'écrit aucun octet** sur
le disque réel de l'atelier avant une décision humaine approuvée. Elle **ajoute** une application, un moteur
pur, un lecteur de jetons, un générateur TSX, une valeur d'enum et ses deux aiguillages, deux gardes
renforcée/étendue, une preuve sans acte à résidu **0** et une spec E2E sans acte. Si l'une de ces limites doit
être franchie, **l'unité s'arrête et le demande** — règle sous laquelle `0031`/`0032` ont été joués le 04/11.

### 8.2 Acte engagé (écrit AVANT l'acte, pas reconstitué après)

La preuve **live** demandera, si et seulement si le propriétaire confirme par une **datée** :

1. **Base Neon** : création d'un artefact `type: "maquette"` dans un tenant **éphémère** par
   `/api/artifacts`, relecture octet pour octet (`version`, `checksum` SHA-256), versionnement, tentative
   par un tenant voisin → **`not_found`**, puis **suppression** des tenants et artefacts éphémères —
   résidu compté à **0** sur les tables touchées, rendu par le log.
2. **Disque de l'atelier démo** : mission gouvernée + approbation **#09** décidée par l'humain, `file.write`
   `createOnly` d'un TSX généré, verdict **relu du persisté**, puis suppression du fichier écrit — résidu
   **0**. Le runtime ne reprend jamais seul.
3. **E2E persistant** : le parcours P5 au navigateur, sous le même acte.

Tant que l'acte n'est pas donné : le script `scripts/verify-maquette-live.ts` existe, son **préflight
lecture seule** est rejouable (il nomme les objets absents), le mode `--ecrire` n'est **pas joué**, et
l'état de l'unité est « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte** » avec le compteur d'assertions
jouées sans acte (invariant 15, E7).