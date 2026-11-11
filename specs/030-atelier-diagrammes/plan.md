# Implementation Plan — 030 · Atelier diagrammes et schémas (C-109 / P073)

**Unité** : `specs/030-atelier-diagrammes` · **Chantier** : C-109 · **Feature registre** : P073
(admise le 04/11/2026, **avant** ce plan — FR-004) · **Position** : première de la Vague 3 de l'ordre ratifié
(`docs/CHAINE-PRODUCTION-CLIENT.md` § 7).
**Aucun acte du propriétaire n'est requis pour cette unité** (mesure : `artifacts.type` n'a aucun `CHECK` en
base) — la différence avec `043`/`044` est écrite ici, pas découverte en cours de jeu.

---

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

| # | Fait | Preuve (rejouable) |
|---|---|---|
| 1 | **Aucune dépendance de rendu n'est installée** : 30 dépendances, `mermaid`/`svg`/`png`/`dagre`/`graphlib`/`dompurify` absents | `node -e` sur `package.json`, rendu « AUCUNE dépendance mermaid/svg/png » (consigné dans `log/v8-probe-atelier.log` § 8 pour les dépendances graphiques réellement présentes) |
| 2 | **Aucun code de rendu n'existe** : « mermaid » = 2 fichiers, tous deux catalogue ; « diagram » = 1 fichier (`catalogue/skills.ts`) | `grep -ril` dans `src/` |
| 3 | **Aucune surface** : 11 `AppId` (`src/lib/apps.ts:3-14`), 27 composants `apps/*.tsx`, 77 voies API, aucune `/api/atelier*` | `ls src/components/apps/*.tsx \| wc -l`, `find src/app/api -name route.ts \| wc -l` |
| 4 | **La persistance existe et est prouvée** : `artifacts` 14 colonnes, 3 lignes (`doc`), voie `/api/artifacts` sous `mission:read`/`mission:write`, moteur `#25` `PROVEN` / `PROVEN-LIVE` | `log/v8-probe-atelier.log` § 1–3 ; `src/app/api/artifacts/route.ts:70` |
| 5 | **La borne des types est dans le code** : enum zod de 6 valeurs, aucun `CHECK` en base | `src/lib/validators/index.ts:46` ; `log/v8-probe-atelier.log` § 2 (les 14 contraintes, `artifacts_type_not_null` seule à nommer `type`) |
| 6 | **La matière des deux diagrammes générés est là** : 45 tables · 522 colonnes · 93 FK · 118 colonnes de FK · 77 voies | `log/v8-probe-atelier.log` § 5 et § 7 |
| 7 | **Le patron de lecture `information_schema` existe** | `src/app/api/runtime/diagnostic/route.ts:98`, `withTimeout(…, 8000)`, feature 014 |
| 8 | **La voix dérive de la liste des applications** | `src/lib/voice/commands.ts:275` (`Ouvrir ${APP_MAP[appId].name}`) |
| 9 | **Bornes du dépôt au jour d'ouverture** : socle **3146 passed / 22 skipped**, eslint **0 erreur / 48 warnings**, Playwright **90 passed / 4 skipped**, `next build` **77** voies `/api`, audit catalogue **`total : 0`** (31 moteurs · 223 preuves · 209 exact) | `log/v8-socle-vitest-apres-12.log`, `log/v8-gate-eslint-apres-12.log`, `log/v8-socle-playwright-apres-12-rejeu.log`, `log/v8-gate-g8-build-apres-12.log`, `log/v8-audit-apres-12-description.log` |

## 2. Architecture de l'unité

### 2.1 Moteur **pur** — `src/lib/atelier/diagrams/` (FR-001…FR-006)

Six modules, **aucun** import de `react`, **aucun** import réseau, **aucune** horloge ni `Math.random` :

| Fichier | Rôle | Contrainte tenue |
|---|---|---|
| `kinds.ts` | `DIAGRAM_KINDS` = la liste **bornée et nommée** des cinq natures tenues, plus `usecase` marqué `NOT_HELD` avec son motif | Une seule liste vivante ; l'écran **la lit**, il ne la re-déclare pas (patron `RELANCE_STAGES` de `044`) |
| `parse.ts` | Analyseur du sous-ensemble : `flowchart`/`graph`, `classDiagram`, `sequenceDiagram`, `erDiagram`, `C4Context` → objet de modèle (nœuds, arêtes, acteurs, messages, entités, relations) | Toute ligne hors grammaire → `DiagramDiagnostic { ligne, colonne, attendu, recu }`. **Pas de rendu partiel** |
| `model.ts` | Types du modèle + invariants (un nœud a une identité, une arête a deux extrémités, un message a un acteur émetteur et récepteur) | Le modèle est **indépendant de la mise en page** : c'est ce qui permet MCD/MLD en deux projections (FR-011) |
| `layout.ts` | Mise en page **calculée** : rangs (flux), grille (classes), colonnes (ER), temps vertical (séquence), niveaux (C4). Largeurs dérivées de la **longueur du texte** | Déterminisme : même modèle → même géométrie. Aucun placement stocké par diagramme |
| `svg.ts` | Rendu SVG : échappement systématique, `role="img"` + `<title>` + `<desc>`, liste alternative de nœuds/arêtes | **FR-005** : `script`, `foreignObject`, `javascript:`, tout `on*` sont refusés avant rendu ; sortie construite par assemblage de **chaînes échappées**, jamais par `innerHTML` |
| `templates.ts` | Gabarits **en français** par nature (un squelette par nature, prêt à éditer) | Le gabarit est la **grammaire** du guide, pas un diagramme figé ; il se valide lui-même (test) |

### 2.2 Schémas — `src/lib/atelier/schema/` (FR-011…FR-014)

| Fichier | Rôle | Refus nommé |
|---|---|---|
| `model.ts` | Entités, attributs (`nom`, `type`, `obligatoire`, `identifiant`), cardinalités (`1-1`, `1-N`, `N-M`) | entité sans identifiant, attribut sans type, nom réservé SQL, FK vers entité inexistante, cardinalité impossible |
| `views.ts` | **Deux projections d'un seul modèle** : MCD (entités + cardinalités écrites) et MLD (tables + clés) | aucune : un modèle valide produit les deux, et **aucun** champ de mise en page n'existe dans le modèle (test croisé) |
| `generate.ts` | Texte **DDL PostgreSQL** et texte **drizzle** (`pgTable`), plus **diff** ligne à ligne contre un texte existant fourni par l'appelant | génération bloquée si le modèle n'est pas valide (`SC-006`) |
| `reverse.ts` | Lecture **seule** d'`information_schema` (tables, colonnes, contraintes de FK) → modèle → `erDiagram` horodaté | **aucun** `INSERT`/`UPDATE`/`DELETE`/DDL dans le module — vérifié par garde de **lecture du code**, pas par promesse |

### 2.3 Contrat d'artefact ouvert **sans migration** (FR-007…FR-010)

`ArtifactSaveSchema.type` passe de 6 à **8** valeurs (`diagram`, `schema_model` ajoutés). La voie
`/api/artifacts` reste **la seule** route de persistance. Relecture en base jouée en preuve live : la colonne
`type` n'a aucun `CHECK`, donc **aucune** migration n'est écrite — et si la relecture contredisait la probe,
**le plan s'arrête** et le fait est dit au lieu d'être contourné (invariant 15, comme le `23001` de `0032`).

### 2.4 Voies gouvernées (FR-014, FR-016)

**Une** voie nouvelle, et **une seule** : `GET /api/atelier/reverse-schema` (`project:read`, `runGuarded`,
tenant de la session, anti-énumération, `withTimeout`). La persistance, la relecture et le versionnement
**n'ouvrent aucune voie** — ils réemploient `/api/artifacts`. Dénominateur écrit **avant** le jeu :
**77 → 78** voies `/api`, comptées par `grep -cE "^[├└] ƒ /api"` sur le log de build ; tout écart est **nommé**
et attribué, pas absorbé.

### 2.5 Écran (FR-015, FR-016)

`apps.ts` : `diagrammes` (12ᵉ `AppId`, `dock: true`, nom FR « Diagrammes ») → `Diagrammes.tsx` avec
(i) sélecteur de nature **lu depuis `DIAGRAM_KINDS`**, la nature non tenue affichée **grisée avec son motif**,
(ii) volet **source**, (iii) volet **rendu** (SVG inline échappé), (iv) **liste d'erreurs** ligne/colonne,
(v) actions *enregistrer · recharger · ERD depuis la base · exporter SVG · exporter PNG*, (vi) onglet
**schéma** : canevas d'entités, vues MCD/MLD côte à côte, texte DDL/Drizzle et son **diff** en lecture.
Le PNG est produit par **Canvas dans le navigateur** (`Image` → `drawImage` → `toBlob`), même source SVG.
**Aucun bouton d'application**, aucune écriture dans `drizzle/`.

### 2.6 Catalogue (FR-012 de `041`, règle D-8)

**Aucun moteur n'est créé.** La seule entrée qui peut bouger est `#25 artifact-document` : ses limitations
sont **réécrites par la mesure** si la preuve live change ce qu'elles disent (persistance de deux nouveaux
types, `checksum` sur un texte Mermaid), sinon **laissées telles quelles** et le motif écrit au journal. Le
compteur du catalogue (**31**) reste la sortie de l'audit, pas une décision.

## 3. Ordre TDD de l'unité

1. **Rouge d'abord** sur `kinds.ts` + `parse.ts` : les cinq natures, les refus nommés, et le cas d'usage
   déclaré non tenu → la rouge est **jouée et consignée** avant la verte (patron de toutes les unités).
2. Verte minimale du parseur → `layout.ts` → `svg.ts` ; l'échappement et les refus **hostiles** sont écrits
   **avant** le rendu joli (sécurité en amont, pas en rustine).
3. `schema/model.ts` + `views.ts` + `generate.ts` + `reverse.ts` (pur, garde de lecture sur `reverse`).
4. Contrat : ouverture de `ArtifactSaveSchema`, `route.test.ts` **additifs** sur `/api/artifacts`, puis la
   voie de reverse et ses tests d'accès (401/403/anti-énumération).
5. Écran + garde de surface (aucun appel réseau depuis un module pur), voix dérivée, focus clavier.
6. `scripts/verify-atelier-live.ts` : préflight **en nommant les objets absents**, persistance réelle d'un
   diagramme, relecture, version, tenant voisin qui ne voit **rien**, résidu compté à **0** sur les tables
   touchées.
7. Deux specs E2E (`e2e/atelier-diagrammes.spec.ts`, `e2e/atelier-schema.spec.ts`), puis les huit portes.

## 4. Étapes engagées, et chiffres tenus

| Étape (§ 3 de C-109) | Engagé | Ce qui est tendu ici, avant mesure |
|---|---|---|
| E1 terrain | fait | — (sonde du 04/11, 0 écart de faisabilité) |
| E2 moteur pur | « 4 tests unitaires » (compteur du tableau maître) | **≥ 60** tests : 5 natures × (rendu + gabarit) + ≥ 12 refus nommés + sécurité de sortie (≥ 8) + RGAA (≥ 4) + déterminisme (≥ 2) |
| E3 contrat artefact | — | ≥ 8 (ouverture d'enum, deux nouveaux types, régression des 6 anciens, version + checksum) |
| E4 voies gouvernées | — | ≥ 12 (401/403/anti-énumération, timeout, reverse sans écriture, `route.test.ts` additifs) |
| E5 schémas | — | ≥ 30 (modèle, deux vues, diff, validation bloquante ≥ 10 refus, absence d'IO) |
| E6 écran | — | ≥ 14 (surface gelée additive, voix dérivée, clavier, export SVG/PNG par Canvas, liste d'erreurs rendue) |
| E7 preuves + portes | « 1 E2E » | **2** specs E2E (P1 et P5), + preuve live en base avec résidu **0** |

**Écart engagé ↔ rendu, dit à la clôture, pas gommé** : le tableau maître engage **4** tests et **1** E2E ;
les compteurs ci-dessus sont **plus élevés** et l'écart sera **attribué** (comme les 40↔179 de `C-123`), sans
que la somme d'engagements du registre bouge (**275 · 507 · 34**) — un engagement se corrige en **page 2 du
registre**, pas en modifiant le chiffre engagé à la source.

## 5. Écarts dits (avant l'écriture, pas après)

1. **Cas d'usage non tenu** (D-1) — affiché grisé avec son motif à l'écran, pas supprimé de la liste produit.
2. **Sous-ensemble, pas Mermaid** (D-2) — une syntaxe Mermaid **réelle mais hors liste** (par ex. `stateDiagram`)
   sera **refusée** ; c'est voulu et c'est écrit dans `kinds.ts` comme dans la limitation du catalogue.
3. **Aucune `CHECK` en base ne borne `type`** — la protection est le zod ; la décision d'en poser une est au
   propriétaire, **non demandée** ici (non-additif, et rien ne la réclame).
4. **Le diff n'est pas une application** (D-6) ; l'atelier ne contient **aucune** capacité d'exécution de DDL.
5. **PNG = rastérisation navigateur** du même SVG ; la fidélité pixel hors navigateur n'est pas prouvée.
6. **Reverse = photographie datée** de `information_schema` de la base de **l'atelier**, pas du schéma du
   client ; l'écran doit le dire en une ligne, pas en note de bas de page.
7. **Le hub `specs/042` n'est pas de cette unité** : l'atelier rend et valide des textes que le hub dictera ;
   la chaîne client reste **ouverte** sur ce segment tant que `042` n'est pas livré.
8. **Budget de temps** : les E2E de cette unité ouvrent une fenêtre et rendent du SVG ; si une verte coûteuse
   de contention apparaît (patron des deux rouges du 04/11), l'attribution est **jouée** (`--workers=1`) et
   **aucun budget n'est relevé**.

## 6. Portes (huit, formes de commandes validées)

| Porte | Commande exacte | Attendu |
|---|---|---|
| G1 | `rm -f tsconfig.tsbuildinfo && node node_modules/typescript/bin/tsc --noEmit` | **0 ligne**, `EXIT 0` (froideur exigée) |
| G2 | `node node_modules/eslint/bin/eslint.js src --ext .ts,.tsx` | **0 erreur**, **48 warnings** (borne reprise ou écart attribué) |
| G3 | `node node_modules/vitest/vitest.mjs run` **sans** `--env-file` | socle **≥ 3146**, 22 skipped, **0 failed**, écart **attribué** à la trajectoire des fichiers de test ajoutés |
| G4 | intégrations **avec** `--env-file`, fichiers nommés | **0 failed**, **aucune chaîne de connexion** dans le log |
| G5 | `node scripts/race-atomicity.mjs` | **9 PASS / 0 FAIL**, résidu 0 rendu par le log |
| G6 | `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts` | **`total : 0`** ; dénominateurs **lus du log**, pas recopiés |
| G7 | `KELYOS_DEMO_ENABLED=1 node --env-file=.env.local node_modules/@playwright/test/cli.js test` | **0 failed / 0 did not run**, les 4 skips `prod-serve-smoke` **inchangés** |
| G8 | `node node_modules/next/dist/bin/next build` **sans** `--env-file`, **après** G7 | `✓ Compiled successfully`, `BUILD_EXIT=0`, **78** voies `/api` (77 + la voie de reverse), comptées par `grep -cE "^[├└] ƒ /api"` |

**Ordre imposé** : G7 **avant** G8 (le `.next` partagé fabrique un rouge, leçon consignée).

## 7. Ce que ce plan ne fait PAS (scope guard)

- Pas de maquette ni de jetons de design (`specs/032`), pas de Gantt/Kanban (`specs/031`), pas d'éditeur
  multi-fichiers (`specs/033`), pas de déploiement (`specs/035`).
- Pas de moteur catalogue `#31` (**D-8**), pas de tableau `atelier_diagrams` (**D-3**), pas de migration
  (**D-4**), pas d'acte en base (**D-6**).
- Pas de service de rendu externe, pas de dépendance ajoutée, pas de fournisseur ni de modèle nommé.
- Pas de hub `specs/042` (étape explicite suivante du plan ratifié, avec `specs/032` avant lui).
- Pas de `PROVEN-LIVE` décidé par l'agent : seul l'audit et la résolution réelle des chemins rendent un statut.

## 8. Point d'engagement (écrit avant le jeu)

Cette unité **n'écrit pas** dans la base hors ce que la voie `/api/artifacts` y écrit déjà, **ne touche pas**
`drizzle/`, **n'installe aucune dépendance**, **ne pousse aucun commit**. Elle **ajoute** une application, un
moteur de rendu local, un modèle de schéma avec ses deux vues, une voie de lecture seule, deux specs E2E et
une preuve live dont le résidu est compté à **0**. Si l'une de ces limites doit être franchie, **l'unité
s'arrête et le demande** — c'est la règle sous laquelle `0031` et `0032` ont été joués le 04/11.
