# Tasks: 047 · FK `ON DELETE SET NULL` qualifiées par colonne

**Feature**: [spec.md](./spec.md) · **Plan**: [plan.md](./plan.md) · **Unité**: P071 / C-101 / D-FK-01
Règle de cochage : **une case ne se coche qu'avec sa commande et sa mesure** (une affirmation qui ne
nomme pas sa commande n'est pas une preuve — leçon consignée au 31/10).

## Phase 0 — Admission (faite, mesurée)

- [x] **T001** relire `D-FK-01` au REGISTRE et **re-mesurer** le terrain en **lecture seule** :
  `node scripts/probe-fk-setnull.mjs` → `log/v2-probe-fk-setnull.log`, `PROBE_EXIT=0`. Mesure retenue :
  **93** FK · **21** en `SET NULL`/`SET DEFAULT` · **3** en défaut · **2** déjà qualifiées · **18**
  correctes mono-colonnes nullables. **Preuve que le défaut était sous-chiffré** : `D-FK-01` nommait
  **2** contraintes, la relecture intégrale (que le défaut prescrivait) en trouve **3**, dont
  `erp_document_attachments_artifact_fk` posée par `0025` le 31/10.
  **Rejouée le 03/11 avant application** (`log/v2-probe-fk-setnull-rejeu-avant-application.log`,
  `PROBE_EXIT=0`) : mêmes chiffres, **mêmes trois noms** — le terrain n'avait pas bougé depuis
  l'admission.
- [x] **T002** écrire `spec.md` (FR-001…FR-014, SC-001…SC-005, décisions **D-1…D-7**, **0**
  `[NEEDS CLARIFICATION]` **compté** par `grep -c` → **0**) et `checklists/requirements.md`.
- [x] **T003** inscrire l'unité au REGISTRE **avant** `/speckit.plan` (règle FR-004) : ligne
  **P071-fk-set-null-par-colonne** + trois lignes ajoutées à `D-FK-01` (reprise, compte re-mesuré,
  ce que la relecture ne change pas) + titre annoté. Rattacher `specs/047` à **C-101** dans
  `CHANTIERS.md`.

## Phase 1 — Migration

- [x] **T004** écrire `drizzle/0030_fk_set_null_columns.sql` : pour chacune des **trois** contraintes,
  `ALTER TABLE … DROP CONSTRAINT IF EXISTS <nom>;` puis `ALTER TABLE … ADD CONSTRAINT <nom> FOREIGN
  KEY (tenant_id, <col>) REFERENCES <cible>(tenant_id, id) ON DELETE SET NULL (<col>);`, séparées par
  `--> statement-breakpoint`. En‑tête du fichier : le **motif** (forme non qualifiée → `23502` sur
  `tenant_id`), la **sonde nommée** et son **log**, les **trois lignes d'origine** (`0019` L84,
  `0018` L83, `0025` L393). **Aucune autre contrainte touchée** — mesuré le 03/11 sur le fichier hors
  commentaires (`grep -v '^--' | grep -c …`) : **3** `DROP CONSTRAINT`, **3** `ADD CONSTRAINT`,
  **3** `ON DELETE SET NULL (`, **6** `--> statement-breakpoint`, **0** `UPDATE`, **0** `DELETE FROM`.
  (Compter sans exclure les commentaires rend **4** et **5** : le bloc de motif cite les deux formes —
  c'est la variante de commande qui est publiée ici, pas une autre valeur.)
- [x] **T005** relire le fichier **ligne à ligne** contre la spec : chaque `ADD` porte la **colonne
  facultative** (`artifact_id`, `source_quote_id`, `artifact_id`), jamais `tenant_id` ; aucune
  colonne ajoutée/retirée ; aucun `UPDATE` ; aucun `DELETE`. **Jouée** par la même lecture, et la
  forme qualifiée est **relecture en base** après application (T013), pas déduite du texte.

## Phase 2 — Garde n° 1 (rouge avant la correction, c'est sa preuve)

- [x] **T006** écrire `src/lib/db/migrations/fk-set-null.test.ts` : parse de tous les
  `drizzle/*.sql`, détection `FOREIGN KEY (a, b) … ON DELETE SET NULL` **non qualifié** (la forme
  qualifiée se reconnaît à `SET NULL (`), **liste gelée** des tolérances = **vide**, et assertion
  d'**égalité d'ensemble dans les deux sens** (patron `routes-governance.test.ts` de `046`).
  Mesure du parse lui-même : **27** fichiers numérotés lus, les **3** déclarations fautives reconnues
  **dans leurs fichiers d'origine** (`0018`/`0019`/`0025`), et « déclaration faisant foi » = la plus
  récente par `table.contrainte` — c'est ce qui permet de ne pas réécrire les migrations appliquées.
- [x] **T007** jouer la garde **avant** la correction : `node_modules/vitest/vitest.mjs run
  src/lib/db/migrations/fk-set-null.test.ts` → **`3 failed / 5 passed`, `VITEST_EXIT=1`**, et l'échec
  **nomme les trois** contraintes (`erp_document_attachments_artifact_fk`,
  `erp_documents_source_quote_fk`, `prd_deliverables_artifact_fk`), consigné
  `log/v2-guard-fk-red-before.log`. **Comment la rougeur a été jouée, écrit parce que ce n'est pas
  évident** : le fichier de correction était déjà écrit (T004) et la garde lit l'état **net** ; la
  rougeur a donc été obtenue en retirant physiquement `0030` du dossier `drizzle/` (déplacement dans
  `log/v0-backup/`, rejeu, remise en place — 5 514 octets vérifiés au retour), ce qui est exactement
  l'état « défaut non corrigé ». Garde rejouée **verte** après remise en place :
  **8 passed**, `log/v2-guard-fk-green-after-file.log`. Le test est rouge **parce que le défaut
  existe**, pas parce qu'il est mal écrit ; la variante « verte avant correction » n'a pas été retenue.
- [x] **T008** ajouter un test de **forme positive** : une fixture en `SET NULL (col)` passe
  (`kernel_notifications_project_fk` rejouée en texte, `qualifiee=true`, colonne lue `project_id`) ;
  un test de **non‑régression** : la liste gelée vide ne tolère **aucune** exception ; et un test
  d'**injection** : une migration fictive `9999_fixture_injection.sql` en forme non qualifiée rend
  l'égalité d'ensemble fausse et **nomme** la contrainte injectée. Les deux formes sont jouées dans
  le même fichier de test, hors base.

## Phase 3 — Application (acte engagé : confirmation du propriétaire, plan § 6)

- [x] **T009** écrire `scripts/apply-0030.mjs` sur le patron `apply-0026`/`apply-0028` : hash →
  journal `drizzle.__drizzle_migrations` → `SKIP` + **EXIT 0** si déjà enregistrée → sinon
  application **instruction par instruction** (découpeur `statement-breakpoint`, blocs `DO $$`
  compris). **6** instructions jouées, aucune autre écriture.
- [x] **T010** dans le même script, **état avant** : relecture `pg_constraint` +
  `pg_get_constraintdef` des trois → **toutes trois lues non qualifiées** :
  `qualification = AUCUNE` sur les trois dans `log/v3-apply-0030.log`, avec la définition complète
  rendue ligne à ligne ; sinon **échec nommé** (la branche existe et refuse d'appliquer sur un état
  déjà corrigé sans le dire).
- [x] **T011** dans le même script, **épreuve AVANT** dans un **tenant éphémère** (D-3 — jamais
  l'atelier de démo, `slug epreuve-0030-1793690482385`) : tenant + principal + espace + 2 artefacts +
  livrable lié + contact + devis + facture dérivée + pièce jointe liée, puis les **trois** `DELETE` de
  cible → **`23502` sur les trois**, colonne citée `tenant_id` (lu dans l'objet d'erreur de Neon, pas
  deviné) :
  `null value in column "tenant_id" of relation "prd_deliverables" violates not-null constraint`,
  idem `erp_document_attachments`, idem `erp_documents`. Les trois lignes filles sont restées
  **vivantes et inchangées**. Le script est écrit pour **s'arrêter avant l'application** si l'une de
  ces trois reproductions manque.
- [x] **T012** **confirmé avec le propriétaire** (03/11, question nommée et réponse enregistrée) puis
  appliqué sur Neon : `node --env-file=.env.local scripts/apply-0030.mjs` (forme § 1.2 du guide ; le
  script se charge aussi lui-même de `.env.local`, et **aucune valeur n'est affichée** — seulement
  `longueur 151`) → **`APPLY_EXIT=0`**, `RECORDED hash=f68272194e09`. **Idempotence jouée** : seconde
  exécution → `SKIP — déjà enregistrée, AUCUNE instruction rejouée. hash=f68272194e09` +
  **`APPLY_EXIT=0`** (`log/v3-apply-0030-second-run.log`). Résidu affiché par le script : **0**.
- [x] **T013** **vérification structurelle en base** (pas dans le fichier) : `pg_get_constraintdef`
  des trois relu **après** application contient `SET NULL (artifact_id)`, `SET NULL (source_quote_id)`,
  `SET NULL (artifact_id)` ; le compte schéma `SET NULL` multi-colonnes non qualifié rendu par le
  script = **0** ; et la sonde rejouée rend **0** contrainte en défaut contre **3** — fossé
  nominatif : `aucun`. Deux logs nommés : `log/v2-probe-fk-setnull.log` (avant, **3**) et
  `log/v3-probe-fk-setnull-after.log` (après, **0**, `PROBE_EXIT=0`, total **93** FK et **21** en
  `SET NULL` inchangés — seule la classe « qualifiée » passe de **2** à **5**, soit 2 + 3 = 5, ce qui
  recoupe le compte).
- [x] **T014** **épreuve APRÈS** : les trois `DELETE` **réussissent** (`SQLSTATE=AUCUNE_ERREUR`), la
  ligne fille **existe encore** dans les trois cas, sa colonne de lien est relue **NULL** (alors
  qu'elle était posée), et son `tenant_id` est **identique** à la valeur relevée avant suppression
  (memé uuid de preuve rendu des deux côtés). **Résidu 0 compté** (pas promis) : `count(*)` par table
  pour le tenant de preuve → **0** sur les sept tables + `kernel_tenants` = **0**. Consigné
  `log/v3-apply-0030.log` § 6 et § 7.

## Phase 4 — Preuve live rejouable

- [x] **T015** écrire `scripts/verify-fk-set-null-live.ts` : les **trois** scénarios de suppression,
  chacun avec (a) création dans un tenant éphémère, (b) suppression de la cible **attendue réussie**,
  (c) lien NULL relu, (d) `tenant_id` intact, (e) **invariant** : aucune ligne d'un **autre** tenant
  n'a bougé (comptage croisé) + un **tenant voisin** créé pour lire le cloisonnement (US‑2), (f)
  nettoyage, (g) résidu compté. Sort `LIVE_EXIT` et un pourcentage d'étapes vertes.
- [x] **T016** jouer la preuve : `node --env-file=.env.local node_modules/tsx/dist/cli.mjs
  scripts/verify-fk-set-null-live.ts` → `log/v3-verify-fk-setnull-live.log` :
  **21 étapes jouées · 21 vertes · 0 pas dit non jouable · COUVERTURE=100 % · LIVE_EXIT=0**.
  **Faite mesurée à consigner** : la première exécution a échoué en `Top-level await is currently not
  supported with the "cjs" output format` (le dépôt n'a pas de `"type": "module"`, et les `verify-*`
  vivants passent par `async function main()` + `void main().then(...)`), corrigée en suivant ce
  patron, puis rejouée verte. Le script est **rejouable** sans appliquer quoi que ce soit.
- [x] **T017** **non-régression des capacités déjà prouvées qui suppriment** : les deux voies sont
  jouées **en unitaire contre le mock de dépôt**, forme que le dépôt permet déjà —
  `src/app/api/artifacts/route.test.ts` `describe("DELETE /api/artifacts")` et
  `src/app/api/erp/documents/route.test.ts` `describe("DELETE /api/erp/documents")`, rejoués avec la
  garde : **53 passed / 0 failed** (3 fichiers). Le contrat (garde, portée, enveloppe, refus) est donc
  attesté **inchangé**. Ce qui **n'est pas** couvert par ces suites est écrit, pas tu : un mock
  n'exécute aucune contrainte de base, donc la **capacité de supprimer** ne peut pas être prouvée par
  eux — elle l'est par T011/T014/T016 en base réelle. La voie **HTTP live** de suppression n'a **pas**
  été jouée, et c'est délibéré : supprimer un artefact ou un document réel passerait par l'**atelier
  de démonstration**, que D‑3 protège. Mesure annexe (lecture seule, `log/v3-probe-volumes.log`) :
  `prd_deliverables`, `erp_documents`, `erp_document_attachments` portent **0 ligne** dans cette base
  et `artifacts` **2 lignes** — donc aucune suppression HTTP n'aurait rien prouvé de plus que
  l'épreuve en tenant éphémère.

## Phase 5 — Modèle typé et écrans

- [x] **T018** `src/lib/db/schema.ts` : les trois FK **disent la forme réelle en base** avec le
  motif et le renvoi à `0030` — `prd_deliverables_artifact_fk` et
  `erp_document_attachments_artifact_fk` (déclarées `.onDelete("set null")`, avec le commentaire qui
  nomme `SET NULL ("artifact_id")`, dit que `drizzle-orm` 0.45.4 ne sait pas exprimer la
  qualification, et désigne la **garde** `fk-set-null.test.ts` comme filet si un `db:generate`
  recréait la forme fautive) ; `erp_documents.source_quote_id` (FK **non déclarée** dans le miroir
  pour cause de TS7022 — le commentaire corrige l'ancienne mention `ON DELETE SET NULL` en
  `ON DELETE SET NULL ("source_quote_id")` et dit pourquoi la base reste l'autorité). **Aucune
  colonne ajoutée.** Précédent suivi : le bloc de `kernel_notifications` (divergence assumée et
  écrite). `tsc --noEmit` **EXIT 0**, `eslint` **0 erreur**.
- [x] **T019** **aucun écran modifié**, et c'est **écrit avec son motif** (invariant 11), pas
  implicite : `git status` ne montre aucun fichier de `src/components`, `src/app/` (hors `api/` non
  touché par cette unité) ni `e2e/` modifié par l'unité. Motif : l'unité répare une **capacité de
  suppression en base** — ce que l'utilisateur voyait (un bouton « supprimer » qui échouait côté
  serveur) ne change pas de **contrat**, il change d'**issue** ; la preuve en est donc la
  **suppression jouée** (T014/T016, `23502` observé puis absent), **pas une capture d'écran**.
  Aucune E2E nouvelle n'est due par cette unité, et le socle Playwright est rejoué **86 passed / 0
  failed** pour le vérifier dans l'autre sens (T021).

## Phase 6 — Portes agrégées

- [x] **T020** les cinq portes + intégrations + socle, **avec la commande exacte et son compte**
  (03/11, logs `log/v3-gate-*.log`) :
  `node node_modules/typescript/bin/tsc --noEmit` **EXIT 0**, log **0 octet** ·
  `node node_modules/eslint/bin/eslint.js .` **0 erreur / 47 warnings** (socle du 02/11 : 46 — le
  warning ajoutard vient de `log/v1-find-prefix.mjs`, outillage de l'unité précédente, **aucun** sur
  les artefacts de 047) ·
  socle `node_modules/vitest/vitest.mjs run` **sans** `--env-file` (guide § 1.3) :
  **2834 passed / 22 skipped / 0 failed**, `VITEST_EXIT=0` — soit le socle du 02/11 (**2826**) plus les
  **8** tests de la garde, et **206 fichiers passés** ·
  intégrations (4 fichiers) **avec** `--env-file` : **22 passed / 0 failed** ·
  `race-atomicity` **9 PASS / 0 FAIL** · `audit-catalogue-evidence` **total : 0 violation** ·
  `node node_modules/next/dist/bin/next build` **sans** `--env-file` : **BUILD_EXIT=0**,
  `✓ Compiled successfully in 44s`.
- [x] **T021** E2E Playwright rejouée **en entier** (86 tests, serveur sur `:3777` + Neon,
  `KELYOS_DEMO_ENABLED=1`) : **86 passed / 0 failed** (2 m 5 s), `log/v3-gate-e2e.log`. Aucun rouge
  nouveau, aucun test touché pour devenir vert (FR-014). **Mesure de forme ajoutée ici** : la commande
  publiée du guide (`KELYOS_DEMO_ENABLED=1 node --env-file=.env.local … next dev --port 3777`) **ne
  passe pas** — `node.exe: --env-file= is not allowed in NODE_OPTIONS`, la même cause que § 1.3 bis
  pour `next build`, mesurée sur `next dev` (`log/v3-dev-server-3777.log`, premier essai). Le serveur
  a été démarré **sans** `--env-file` (Next charge `.env.local` lui-même, log :
  `Environments: .env.local`) et le suite rejouée contre lui.
- [x] **T022** `git diff --stat -- drizzle/` : **SORTIE VIDE** — aucun fichier de migration existant
  modifié ; `git status --short drizzle/` ne rend qu'**un** ajout, `?? drizzle/0030_fk_set_null_columns.sql`.
  La règle « une migration appliquée ne se réécrit pas » est **vérifiée**, pas affirmée (et G8 du
  guide, lue littéralement, attend un diff vide « par un rejeu » : ici le diff est vide parce que
  l'ajout est **nouveau fichier**, pas une retouche).

## Phase 7 — Clôture

- [x] **T023** cases `Done When` de `spec.md` cochées **avec la preuve en face** — le fichier
  `spec.md` ne porte pas de liste `Done When` développée (il renvoie à `tasks.md`, § « Done When ») ;
  la liste est donc **ici**, et les cinq critères sont mesurés un par un :
  **SC-001** les trois suppressions réussissent en base réelle, lien NULL, `tenant_id` intact
  (`log/v3-apply-0030.log` § 6, `log/v3-verify-fk-setnull-live.log`, **21/21**) ;
  **SC-002** sonde rejouée : **0** en défaut contre **3** (`log/v3-probe-fk-setnull-after.log`,
  fossé « aucun », total **93** inchangé) ;
  **SC-003** `APPLY_EXIT=0` au premier passage, **SKIP + EXIT 0** au second, `23502` **observé avant**
  (message cité, colonne `tenant_id`) puis **absent après** ;
  **SC-004** résidu **0 compté** sur les sept tables + le tenant de preuve lui-même ;
  **SC-005** les portes de FR-013 sont vertes avec leur commande et leur code de sortie (T020/T021).
- [x] **T024** REGISTRE : **D-FK-01 radié avec preuve** (les trois noms, l'avant/après de la sonde,
  l'épreuve jouée, le résidu 0) **et** la ligne « ce que cette radiation ne prétend pas » (les
  **18** FK correctes vérifiées **structurellement** seulement ; aucune donnée réelle de locataire
  touchée ; la sonde est **inventaire**, le comportemental est les **trois** scénarios de T015).
  Ligne **P071** → LIVRÉE‑PROUVÉE.
  **Joué le 03/11/2026**, quatre éditions dans `specs/REGISTRE.md` :
  (1) l'**en-tête du défaut** porte la radiation datée (« RADIÉ le 03/11/2026 (P071 / `specs/047`,
  C-101) ») et les « Correspondances ouvertes » du haut de fichier aussi ;
  (2) **deux lignes ajoutées au tableau** D-FK-01 — « **Radiation (03/11/2026, jouée et mesurée)** »
  (les **trois** noms à la forme qualifiée relue `pg_get_constraintdef` ; le `23502` **cité avec sa
  colonne** et sa table fille ; `APPLY_EXIT=0`, **6 instructions**, hash `f68272194e09`, 2ᵉ passage
  `SKIP` ; sonde **3 → 0** sur total **93** inchangé, « qualifiée — OK » **2 → 5** ; preuve live
  **21 ✓**, `COUVERTURE=100 %`, résidu **0 compté**, FR-011 `{0,0,0} → {0,0,0}` ; garde **8 tests**
  avec sa rougeur jouée ; les **sept** portes avec leurs comptes ; périmètre additif **vérifié** :
  `git diff --stat -- drizzle/` **vide** + `git status --porcelain -- drizzle/` = **1** ligne `??`)
  et « **Ce que cette radiation ne prétend pas** » (**six** limites numérotées, dont les 18 FK
  classées **structurellement**, l'**absence** de suppression jouée en HTTP live, les tables filles
  **à 0 ligne** (`log/v3-probe-volumes.log`) et le fait que `drizzle-orm` n'exprime toujours **pas**
  la forme) ;
  (3) la ligne d'**index P071** passe de « **à planifier** » à **Planifiée · Découpée · LIVRÉE‑PROUVÉE
  (03/11/2026, 25/25 …)** et son pied renvoie à § P071 ;
  (4) une **section § P071** complète est ajoutée en fin de fichier (entrée, promesses contredites,
  mesure à l'admission, décisions D-1…D-7, ce qui a été joué, preuves nommées, portes, effet
  d'interface, hors périmètre, **acte engagé**).
  **Deux accidents d'outillage, écrits au lieu d'être effacés** : le premier script d'édition
  échappait mal son contenu — texte corrompu, **le script n'a rien écrit** et a été jeté ; le parseur
  de paires laissait fuiter la balise `@@END` dans le fichier (**6** lignes parasites, dont une
  coupait la ligne d'index P071 en deux) — rétabli par `log/v3-repare-registre.mjs` **après**
  vérification des cibles, la correction du parseur est dans `log/v3-applique-paires.mjs`, et il
  reste **0** occurrence de `@@` dans le fichier. Une ligne **blanche** de mise en forme a aussi été
  emportée — par une **faute de précédence JS** dans une de mes commandes (`l === ""` au lieu de
  `l.startsWith("@@END ")`, qui a visé la première ligne vide du fichier) — puis **restituée** à sa
  position d'origine.
- [x] **T025** `CHANTIERS.md` : C-101 → **LIVRÉ‑PROUVÉ** (étapes, tests, E2E), section détaillée § 3
  mise au réel, **totaux recalculés par la sonde** (`node log/v0-totaux.mjs`), nouvelle ligne de
  journal § 5. **Aucun commit sans demande explicite** (principe VII).
  **Joué le 03/11/2026** : ligne **C-101** du § 2 → statut **LIVRÉ‑PROUVÉ le 03/11/2026** et cellules
  tests/E2E rendues **au mesuré** (**8** unitaires + preuve live **21/21** + sonde avant/après ·
  **0** E2E nouvelle + socle **86 passed / 0 failed**) ; § 3 → statut mis au réel et un **second
  tableau « ce qui a été mesuré »** ajouté **sous** le tableau d'engagement, celui-ci **non réécrit**
  (un engagement s'ajoute, il ne se résume pas a posteriori) ; **totaux recalculés par la sonde**,
  rendus **avant** et **après** l'édition (`log/v3-totaux-avant-cloture-c101.log`,
  `log/v3-totaux-apres-c101-cloture.log`) : **25 lignes — 5 livrés · 2 en cours · 1 bloqué ·
  1 fusionné · 16 à ouvrir** et **221 étapes · 413 tests · 29 E2E**, les trois sommes
  **inchangées** — écart **expliqué dans le paragraphe** plutôt que maquillé : les compteurs de
  `C-101` avaient été **écrits à l'admission** puis **tenus**, et la catégorie
  `admis (écrit, non joué)` disparaît du relevé parce que son état est clos ; **nouvelle ligne de
  journal § 5** (03/11, « CLÔTURE — C-101 LIVRÉ‑PROUVÉ, D-FK-01 radié avec preuve ») ; et un
  **invariant n° 12** ajouté au § 6 — « une FK composite `ON DELETE SET NULL` se qualifie par
  colonne », tenu par **deux gardes** — le compte d'en-tête passant de onze à **douze**.
  **Aucun commit, aucun push** : `git log -1 --format=%h` = **`2476471`** (inchangé depuis
  l'ouverture de la vague), `git status --porcelain` = **103** entrées de travail non enregistrées.

---

## Dépendances et ordre

- T004 → **bloque** T006 (la garde lit les fichiers de migration ; sans `0030` elle ne peut pas
  distinguer « corrigé » de « absent »). **Joué dans l'ordre** : la garde a été écrite avec 0030 en
  place, puis **rouge jouée en retirant 0030** (T007), ce qui teste les deux branches.
- T006/T007 → **bloquent** T012 : la garde est jouée **rouge avant** — c'est sa preuve d'utilité.
  Écrire la garde **après** l'application donnerait un vert sans valeur.
- T012 (application) → **bloque** T013/T014/T015/T016. **C'est le seul acte engagé du plan** : il
  arrive après T004→T011 et **avec confirmation explicite** (plan § 6) — obtenue et consignée à T012.
- T018 → après T013 (le commentaire du modèle typé **cite** la forme vérifiée en base, pas l'inverse).
  Respecté : les trois commentaires datent le 03/11 et citent la relecture `pg_get_constraintdef`.
- T020/T021/T022 → après toutes les écritures ; T023→T025 en dernier.

## Ce que ces tâches ne font PAS (scope guard)

Pas de `RESTRICT`/`CASCADE` (D-1) ; pas de retouche de `0018`/`0019`/`0021`/`0025` ; pas de nouvelle
colonne ni de backfill ; pas de refonte des **90** autres FK ; pas d'`UPDATE`/`DELETE` sur des lignes
réelles d'un locataire (les suppressions sont jouées dans un tenant **éphémère**) ; aucun écran,
aucune portée, aucune API ; pas de `npm install` ; **aucun commit, aucun push**.
