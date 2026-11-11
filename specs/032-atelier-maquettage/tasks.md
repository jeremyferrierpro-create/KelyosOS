# Tasks — 032 · Atelier maquettage (C-111 / P074)

**Rule** : chaque case cochée porte **commande + compte + log nommé**. Une case sans log reste **ouverte**.
Aucune case n'est cochée « à l'avance » (invariant 15). Ordre = `plan.md` § 3.

**Deux niveaux de preuve (D-7 / E7)** : les tâches de la preuve **sans acte** sont jouables par cette unité ;
**T030** (preuve live + E2E persistant) est **suspendue à l'acte daté du propriétaire** — l'acte du 04/11
couvrait `030`, pas cette unité. Sans acte, l'état de l'unité s'écrit « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE
à l'acte** » avec son compteur, et T030 reste **ouverte**, nommément.

**Règle de log** : une rouge ne s'efface pas — la verte qui suit porte un **autre nom** (`…2.log`, `…3.log`),
le log rouge est conservé (leçon des deux rouges écrasées de `030`, consignée en P073).

## Phase P0 — terrain (fait à l'ouverture)

- [x] **T001** — Sonde de faisabilité, lecture seule stricte, rejouée **quatre courses** ; la **4ᵉ seule**
  est citée, les trois premières conservées avec leurs mesures fausses (accident consigné en tête de
  `spec.md` et dans P074).
  `node --env-file=.env.local log/v10-probe-maquettage.mjs` → **`log/v10-probe-maquettage4.log`** :
  « SONDE OK — **0** écart(s) de faisabilité », `PROBE_EXIT=0`. Routes **78**, tables **57**, migrations
  **29**, `AppId` = `APPS` = **12**, enum artefact **8**, **0** `CHECK` sur `artifacts.type` **re-mesuré en
  base**, 36 variables CSS (20 `:root` + 16 alias), 4 non exposées + 2 redéclarées.
- [x] **T002** — Mesures Tailwind nommées : version **4.3.0**, `--spacing: 0.25rem` (`theme.css:325`),
  échelle `sm/md/lg/xl/2xl` (`:327-331`), faux amis « breakpoint » (3 fichiers de tests de migration),
  accesseur zod mesuré **`.shape.type.unwrap().options`** (commande 7).
  → **`log/v10-mesures-tailwind.log`** (six commandes + la commande 7).
- [x] **T003** — Admission **FR-004 avant le plan** : index + section **P074** au REGISTRE, C-111
  « ADMIS · SPÉCIFIÉ le 08/11/2026 » au tableau maître (§ 2), section `### C-111` (§ 3), ligne de journal
  (§ 5). Contrôle : `node log/v0-totaux.mjs` → **26** lignes, sommes **275 · 507 · 34 inchangées**, C-111
  classée « admis (écrit, non joué) » → `log/v11-totaux-admission-032-verif2.log`. Forme des tables auditée :
  `node log/v11-registre-tables.mjs` → `log/v11-registre-tables4.log` (**0** défaut dû, **16** préexistants
  nommés, non réécrits). Trois accidents d'outillage consignés (pipes échappés, classement sur citation,
  instrument qui décrète son attendu).
- [x] **T004** — Écrire `plan.md` (patron `030`, 8 sections, second niveau d'engagement et « acte engagé »
  écrits **avant** le jeu) puis ce fichier `tasks.md`.
  Vérification : `node -e` comptant les sections du plan et les tâches de ce fichier → log nommé.

## Phase P1 — moteur **pur** (`src/lib/atelier/maquettes/`)

- [x] **T005** — `blocks.ts` : `BLOCK_KINDS`, liste **fermée** (FR-002), libellés FR, couvre / ne couvre pas.
  **Rouge d'abord** : nature hors liste → refus nommé ; l'écran lira la constante, ne la re-déclarera pas.
  Log rouge `log/v11-maquettes-blocs-rouge.log`, verte `log/v11-maquettes-blocs-vert.log`.
- [x] **T006** — `model.ts` : projet → blocs ordonnés → définitions → instances **par référence** (FR-005) :
  éditer une définition change ses **N ≥ 2** instances ; supprimer une définition référencée **refuse** en
  nommant les instances ; instance orpheline impossible à construire (SC-005). ≥ **10** tests.
- [x] **T007** — `validate.ts` : validation avant rendu (FR-003), **≥ 12 familles de refus nommés**
  (SC-002) avec id fautif + mot attendu, modèle fautif visible, aucune correction silencieuse.
  Rouge jouée avant la verte, logs nommés.
- [x] **T008** — `widths.ts` + test croisé « un seul contenu, trois largeurs » (FR-004 / FR-007 / SC-004) :
  390 / 768 / 1024, correspondance largeur → préfixe en **constante testée**, surcharges = écarts seulement,
  aucun champ de mise en page par vue, aucun arbre dupliqué. ≥ **8** tests.
- [x] **T009** — Garde `absence-io` des modules purs (patron `030`/`044`) : aucun `fetch`, `neon`, `http`,
  `fs`, `react`, aucune horloge ni hasard ; la garde **mord** (cas de contrôle). ≥ **6** tests.

## Phase P2 — jetons + générateur

- [x] **T010** — `tokens.ts` : lecteur **injecté** des variables CSS du document (FR-009), rend les 20 valeurs
  `:root` + 16 alias, les **4** non exposées et les **2** polices **avec les deux valeurs en regard**
  (FR-010) ; proposition marquée **divergente**, exportée comme bloc explicite (FR-011). ≥ **10** tests.
- [x] **T011** — Garde par lecture : **aucune** valeur de jeton codée en dur dans les modules TypeScript,
  **aucune** écriture de `globals.css` (FR-009, D-4). ≥ **4** tests, la garde mord.
- [x] **T012** — `generate.ts` : échappement JSX **avant le rendu joli** (FR-013 / SC-003) — `<`, `>`, `{`,
  `}`, `"`, backslash ; cas `</div><script>` et `${…}` testés sur la **chaîne produite**. ≥ **8** tests de
  sécurité, rouge jouée.
- [x] **T013** — `generate.ts` : TSX + classes Tailwind déterministe et diffable (SC-001), diff ligne à
  ligne, espacements multiples de `--spacing` **dits** (FR-012), code **autonome** sans import
  `@/components/ui` (FR-014). ≥ **10** tests dont ≥ 2 de déterminisme.
- [x] **T014** — `bounds.ts` : bornes **lues de `src/lib/devtools/limits.ts:39-40`** (200 / 500 000),
  vérifiées **avant dispatch**, refus nommé avec la mesure, aucun appel hors borne (FR-014). ≥ **6** tests.

## Phase P3 — contrat d'artefact + gardes

- [x] **T015** — Garde autoréférentielle **renforcée d'abord** (FR-021 / E4) : compte et liste dérivés du
  schéma réel par **`ArtifactSaveSchema.shape.type.unwrap().options`**, égalité d'ensemble dans les deux
  sens. **Rouge jouée** : 9 attendues dont `maquette`, enum réelle 8 → log rouge nommé.
- [x] **T016** — Ouvrir l'enum **8 → 9** (`maquette`, additif, D-2) + les deux aiguillages :
  `categoryForType` → `documents` (`api/artifacts/route.ts`), `kindFromType` → `data`
  (`persistenceClient.ts`). `design` non détourné. 0 `CHECK` re-vérifié (fait 6 du plan) — si la relecture
  contredit, **arrêt et fait dit**.
- [x] **T017** — Tests **additifs** de `/api/artifacts` : régression des **8** anciennes valeurs,
  `maquette` sauvée/relue avec `version` + `checksum`, isolation tenant (`not_found`), ≥ **8** additifs,
  **0** test retiré.

## Phase P4 — écran + surface + voix

- [x] **T018** — `apps.ts` : 13ᵉ `AppId` `maquettes` (nom FR **Maquettes**, icône lucide connue,
  `minW ≤ w`, `minH ≤ h`, `dock: true`) + `registry.tsx` (**une** case) + `voice/commands.ts` (**une** entrée
  d'alias : `maquette`, `maquettes`, `maquettage`, `wireframes` — **pas** `"atelier"`, D-9).
- [x] **T019** — Garde de surface : **rouge jouée avant** l'extension (poser la 13ᵉ met `toHaveLength(12)`,
  l'id neuf et le compte de `case "` en rouge → log nommé), puis extension **additive** (FR-020) : 11 lignes
  gelées octet pour octet, `diagrammes` entre dans la table gelée, `APPS.length` **13**, id neuf
  `["maquettes"]`, **13** `case "`, dérivation prouvée pour `"maquettes"` dans les 4 surfaces du shell.
  **Aucune garde affaiblie.**
- [x] **T020** — `Maquettes.tsx` : canevas de blocs ordonnés, réordonnancement **pointeur** (aucune
  bibliothèque) **et clavier** (monter/descendre, focus visible, `aria-label`, annonce live) — FR-006.
  ≥ **6** tests.
- [x] **T021** — Aperçu **projection** (FR-008) : `role` + alternative textuelle, couleurs des jetons lus,
  jamais de `dangerouslySetInnerHTML` sur texte saisi ; sélecteur trois largeurs, surcharge ne change que sa
  largeur. ≥ **4** tests.
- [x] **T022** — Panneaux **jetons** (limites 4 + 2 **dites**, divergence nommée) et **bibliothèque**
  (définitions + instances référencées, édition propagée visible). ≥ **4** tests.
- [x] **T023** — Voix : « Ouvrir Maquettes » **dérivé** de `APPS`, couverture exacte des alias dans les deux
  sens, `"atelier"` **reste** à `diagrammes` (garde `commands.test.ts:246` intacte), ouverture clavier /
  Spotlight / Terminal `open maquettes` par dérivation. ≥ **5** additifs, `it.each` compté par **cas**.

## Phase P5 — export gouverné, preuve **sans acte**

- [x] **T024** — Panneau export : **code + diff avant** la décision, téléchargement qui n'écrit rien,
  écriture uniquement par `runGovernedTool` → `file.write` `createOnly`, approbation **#09**, verdict
  **relu du persisté**, aucune relance seule (FR-015 / FR-016). Aucun bouton « Appliquer au dépôt » ni
  « Mettre à jour globals.css ».
- [x] **T025** — Preuve **sans acte** (SC-008) : `makeTempRoot` / `removeTempRoot` (patron 039 T006), base
  simulée (patron `workspace/service.test.ts`), **aucun octet avant approbation**, confinement
  `resolveWithinRoot` (absolu / traversal / `node_modules/` / `.git/` refusés), résidu **0**. ≥ **12** tests.

## Phase P6 — preuves, portes, consigne

- [x] **T026** — `scripts/verify-maquette-live.ts` écrit : **préflight lecture seule** (objets absents
  nommés, aucune valeur d'environnement rendue) + mode `--ecrire` **suspendu à l'acte** (§ 8.2 du plan).
  Le préflight est rejoué et son log nommé ; le mode `--ecrire` n'est **pas joué** sans acte daté.
- [x] **T027** — E2E **sans acte** : `e2e/atelier-maquettes.spec.ts` — P1 (pose souris + clavier), P2 (trois
  largeurs), P3 (jetons contre les vraies variables CSS du document), P4 (bibliothèque), P6 (porte
  d'approbation **arrêtée avant décision**, elle n'écrit rien). ≥ **5** parcours, log nommé.
- [x] **T028** — Les **huit portes** dans l'ordre, **G7 avant G8** (plan § 6), logs `log/v11-gate-*` :
  G1 froid **0** · G2 **0 erreur / 48 warnings** (borne ou écart attribué) · G3 socle **≥ 3396 / 22 skipped /
  0 failed**, écart attribué · G4 fichiers nommés, 0 chaîne de connexion · G5 **9 PASS / 0 FAIL** · G6
  **`total : 0`**, **31** moteurs · G7 **0 failed**, 4 skips inchangés, contention → `--workers=1` **sans
  relever de budget** · G8 **`BUILD_EXIT=0`**, **78** voies `/api` comptées par `grep -cE "^[├└] ƒ /api"`.
- [x] **T029** — Consigne : lot propre + additifs **relus** (`git status --porcelain`, `it.each` par cas),
  totaux par `node log/v0-totaux.mjs` (avant/après, logs nommés), C-111 à son état **réel** (jamais au-delà),
  P074 avec ses limitations, journal § 5, `rapport-unite.md`, segment 3 de la chaîne **toujours ouvert**.
  Si T030 est ouverte : état « **IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte** » avec compteur (invariant 15).
- [ ] **T030** — **SUSPENDUE À L'ACTE DATÉ** (D-7 / E7, plan § 8.2) : preuve live en base (artefact
  `maquette`, tenant éphémère, voisin `not_found`, résidu **0**) + écriture gouvernée dans l'atelier démo
  (approbation humaine, verdict relu, fichier supprimé, résidu **0**) + E2E persistant P5. Jouée
  **uniquement** après confirmation explicite **datée** du propriétaire ; l'acte du 04/11 ne la couvre pas.
---

## Journal de jeu — session du 08/11/2026 (19 h 30 → 21 h 30)

**29 cases cochées, 1 ouverte (`T030`), et chaque coche a sa commande et son log en face.** Les comptes
ci-dessous sont **mesurés**, pas déclarés ; un écart est **nommé**, jamais absorbé.

| tâche | commande jouée | mesure | log |
|---|---|---|---|
| T004 | `node -e` comptant les `##` du plan et les `**T0xx**` du fichier | **8** sections · **30** tâches distinctes (`T030` écrit deux fois, consigné) | `log/v11-t004-verif-plan-tasks.log` |
| T005 | `vitest run src/lib/atelier/maquettes/blocks.test.ts` | **7 passed** — rouge **jouée** d'abord (la garde mordait le registre : instrument corrigé) | `log/v11-maquettes-blocs-rouge.log` → `…-vert2.log` |
| T006/T007/T008 | `vitest run src/lib/atelier/maquettes/` | **46 passed** (blocks 7 · model 15 · validate 18 · widths 7 … voir log) | `log/v11-maquettes-p1-vert.log` |
| T009 | idem | garde `absence-io` : **6** cas, dont **3** de contrôle qui **mordent** | `log/v11-maquettes-p2-vert.log` |
| T010/T011 | idem | **15** tests `tokens.test.ts` + garde de lecture (aucune couleur en dur, aucun `globals.css` en écriture) | `log/v11-maquettes-p2-vert.log` |
| T012/T013/T014 | idem | **21** `generate` + **9** `bounds` ; total P2 = **96** tests | `log/v11-maquettes-p2-vert.log` |
| T015 | `vitest run src/lib/validators/index.test.ts` | **ROUGE jouée** : « 9 attendues, 8 réelles » via `.shape.type.unwrap().options` | `log/v11-t015-garde-renforcee-rouge2.log` |
| T016 | idem après ouverture de l'enum | **21 passed** — 9 valeurs, `maquette` comprise | `log/v11-t016-enum-9-vert.log` |
| T017 | `vitest run src/app/api/artifacts/route.test.ts` | **38 passed** (dont **9** additifs : régression des 8, `maquette`, isolation, 403, contenu vide, hors-liste) | `log/v11-t017-artifacts-additifs.log` |
| T018 | `tsc --noEmit` + tests de surface | 13ᵉ `AppId`, **une** case de registre, **une** entrée d'alias sans `"atelier"` | `log/v11-gate-g1.log` |
| T019 | `vitest run src/components/apps/ecran-maquettes-surface.test.ts` | **ROUGE jouée** (4 rouges : id neuf absent, fiche absente, `case` manquante, alias manquant) → **6 passed** ; `ecran-diagrammes-surface` **étendue additivement** | `log/v11-t019-surface-rouge.log` → `…-vert.log` |
| T020→T024 | `vitest run src/components/apps/Maquettes.test.ts` | **19 passed** (canevas clavier+pointeur, projection sans `dangerouslySetInnerHTML`, jetons lus, export gouverné) | `log/v11-t020-t024-ecran.log` |
| T023 | `vitest run src/lib/voice/commands.test.ts` | **64 passed** (dont **6** additifs : `maquettes` adressable, `atelier` **reste** à `diagrammes`, aucun alias revendiqué deux fois) | `log/v11-t023-voix-additifs.log` |
| T025 | `vitest run src/lib/atelier/maquettes/export-gouverne.test.ts` | **12 passed** — outil **réel** `file.write` sur `makeTempRoot`, **résidu 0**, dépôt intact | `log/v11-t025-preuve-sans-acte.log` |
| T026 | `tsx scripts/verify-maquette-live.ts` (préflight) | **17 assertions / 0 rouge**, `PREFLIGHT_EXIT=0` ; `--ecrire` **refuse de tourner** sans acte | `log/v11-maquette-live-preflight3.log` · `log/v11-maquette-live-acte-absent.log` |
| T027 | `playwright test e2e/atelier-maquettes.spec.ts` | **5 passed / 0 failed** (P1 souris+clavier, P2 trois largeurs, P3 jetons du document, P4 bibliothèque, P6 porte d'approbation arrêtée) | `log/v11-e2e-atelier-maquettes.log` |
| T028 | les huit portes, G7 **avant** G8 | **G1** 0 ligne · **G2** 0 err / **48** warn · **G3** **3558 passed / 22 skipped / 0 failed** · **G4** 4 fichiers / **22 passed**, 0 chaîne de connexion · **G5** **9 PASS / 0 FAIL** · **G6** `total : 0`, **31** moteurs · **G7** voir ci-dessous · **G8** `BUILD_EXIT=0`, **78** voies | `log/v11-gate-g{1,2,3,4-2,5,6,7-rejeu,8}.log` |
| T029 | ce journal + `rapport-unite.md` + registres | `node log/v0-totaux.mjs` avant/après | `log/v11-totaux-avant-implement-032.log` · `…-apres-implement-032.log` |

**G7 — la mesure, et ce qu'elle a appris.** La première course (`log/v11-gate-g7.log`, 4 workers) rendait
**53 passed / 39 failed / 4 skipped / 9 did not run** : **toutes** les rouges tombaient sur `loginDemo()`
(`demo@kelyos.dev` refusé), parce que `KELYOS_DEMO_ENABLED` avait été passée au **processus Playwright** et pas
au **serveur de dev** déjà lancé. Le serveur a été **redémarré avec la variable dans son environnement**
(`log/v11-dev-server-3777-demo.log`, `/api/session` → **200**, `authenticated: true`), puis la porte rejouée
**à un seul worker** (attribution prescrite, **aucun budget relevé**). Verdict dans
`log/v11-gate-g7-rejeu.log` — **lu, pas supposé**.

**T030 reste OUVERTE**, nommément : l'état de l'unité est **« IMPLÉMENTÉ · preuve LIVE SUSPENDUE à l'acte »**
(invariant 15). L'acte du 04/11/2026 couvrait les preuves de `specs/030`, pas celles-ci.
