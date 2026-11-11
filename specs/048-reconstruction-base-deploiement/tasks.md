# Tasks: 048 · Reconstruction de la base et porte de déploiement

**Input**: `specs/048-reconstruction-base-deploiement/plan.md` (ratifié le 03/11/2026) —
**Branch**: `048-reconstruction-base-deploiement` · **Unité registre**: **P072** ·
**Chantier**: **C-125** · **Relève**: `P029` (LOT 14, `BLOCKED`) · **Arbitrages appliqués**: **G11**
(reconstituer depuis la base vivante puis journaliser), **G12** (commit local par vague, push sur
demande), **G13** (les artefacts de log ne sont pas une preuve s'ils ne sont pas cités).

**Règle de tenue** : chaque case cochée porte **la commande jouée, le compte obtenu et le log nommé**.
Aucune case n'est cochée sur intention. Une porte rouge se consigne avec sa cause mesurée.

---

## P0 — Cadrage, mesures, admission

- [x] **T001** SONDE lecture seule de l'état du journal (`log/v4-probe-journal.mjs`) : les **trois**
      questions séparées (ce que le dépôt déclare / ce que la base a enregistré / ce que la base
      contient). Jouée `PROBE_EXIT=0`, `log/v4-probe-journal.log`. Mesures rendues : journal **5**,
      fichiers **27**, hors journal **22**, enregistrements live **24**, orphelin **1**
      (`8f249588e08b…`), non enregistrés **4**, tables en écart **0** dans les deux sens, **174** index,
      **614** contraintes, serveur **18.6**, extensions `plpgsql`+`vector`, schémas `drizzle`,
      `neon_auth`, `public`. **Accident d'outillage consigné** : la première version comptait **47**
      tables « créées par les fichiers » parce que son expression régulière lisait aussi les
      **commentaires** (`0029` L17 : « CREATE TABLE additive (`IF NOT EXISTS`) ») ; les lignes
      d'introduction `--` sont exclues depuis, le compte honest est **45** et l'écart est **0** — sans
      cette correction l'unité aurait ouvert une « table manquante » imaginaire.
- [x] **T002** MESURES d'environnement avant toute promesse de base vierge : `psql` **absent**,
      `pg_ctl` **absent**, démon Docker arrêté au cadrage puis **29.8.2** après démarrage autorisé,
      aucune clé d'API Neon dans `.env.local` (noms seulement), image `pgvector/pgvector:pg18`
      téléchargée (`log/v4-docker-pull.log`, digest `sha256:c29f3068…`) parce que `0001` L1 et `0013` L6
      jouent `CREATE EXTENSION IF NOT EXISTS vector` — **mesuré**, donc l'image Postgres standard ne
      suffit pas.
- [x] **T003** `spec.md` (FR-001…FR-018, SC-001…SC-006, décisions D-1…D-8, **0** marqueur
      `[NEEDS CLARIFICATION]` compté) + `checklists/requirements.md` passés au vert **avec les
      mesures en face de chaque case**.
- [x] **T004** ADMISSION (FR-004) : ligne **P072** à l'index du `REGISTRE.md` + section détaillée
      § P072 ; ligne **C-125** au tableau maître § 2 + bloc § 3 de `CHANTIERS.md` ; **totaux recalculés
      par la sonde** (`node log/v0-totaux.mjs`), pas recopiés ; ligne de journal § 5 « VAGUE 1 —
      admission P072 ». Le statut rendu est **ADMISE (écrite, non jouée)** : rien de ce qui suit n'est
      encore prouvé.
      **Joué le 03/11/2026.** Commandes : `node log/v0-totaux.mjs` **avant** et **après** (`log/v4-totaux-avant-admission-p072.log`
      → 25 lignes · `221 · 413 · 29` ; `log/v4-totaux-apres-admission-p072.log` → **26 lignes · 250 étapes · 416 tests ·
      30 E2E**, delta **exactement** la ligne ajoutée) ; éditions faites par fichier de paires + parseur
      (`log/v4-admission-registre-paires.txt` → `log/v4-admission-registre-application.log` : `ops={rows:1,append:1}`,
      1605 → 1628 lignes ; `log/v4-admission-chantiers-paires.txt` → `…-chantiers-application.log` : `ops={replace:3}`,
      466 → 499 lignes ; `log/v4-totaux-paires.txt` → paragraphe de totaux à la fin du § 2 ; `log/v4-p029-paires.txt` →
      **pointeur écrit dans la section `P029`**, qui **reste `BLOCKED`**). Contrôle structurel en lecture seule
      `log/v4-controle-admission.mjs` → **`CONTROLE_EXIT=0`** (`log/v4-controle-admission.log`) : 26 lignes de chantier
      à **8 colonnes** (largeur d'en-tête), `| C-125 |` en L85 **contiguë** au tableau, bloc `### C-125` unique (L347),
      ligne de journal C-125 unique (L444), index `P072` en L149 **contigu** à `P071` et à **5 colonnes** comme lui,
      section `## P072` unique, **EOL unique** dans les deux fichiers (1628/1628 et 514/514), **aucun** `\r\r\n`.
      **Constat incidentel consigné, non corrigé** (sonde `log/v4-probe-largeur-index.mjs`) : **3** lignes de l'index
      REGISTRE coupent une cellule par un pipe **non échappé** — `P056` (6 colonnes), `P062` (**7**), `P070` (6) ;
      ce sont des lignes appartenant à **d'autres** unités, la corriger pendant cette admission serait retoucher la
      preuve d'autrui (principe VI) ; l'écart est **dit**, pas tu, et rendu réparable par une passe distincte.

## P1 — Journal dérivé (FR-001, FR-002, FR-018)

- [x] **T005** `scripts/build-journal.mjs` : produit les entrées depuis la **liste mesurée** des
      fichiers, `idx` = préfixe numérique (les trous `0005`–`0008` restent des **trous dits**), `tag` =
      nom sans extension, `version "7"`, `breakpoints: true`. Le `when` est **daté depuis une source
      nommée** : `created_at/1000` de l'enregistrement live au même hash (24 cas), sinon date d'ajout au
      dépôt (`git log --diff-filter=A --format=%at -1`), sinon `when: 0` **écrit comme tel** (D-3).
      Écrire aussi `drizzle/meta/RECONSTRUCTION-P072.md` : la provenance de chaque date, la liste des
      trous, et **pourquoi aucun snapshot n'est produit** (D-2).
      **Joué 03/11** — `node scripts/build-journal.mjs --out log/v4-journal-candidat.json` puis
      `node scripts/build-journal.mjs --write` (base live consultée en **lecture seule**, URL
      longueur 151 jamais affichée). **La formule `created_at/1000` de la tâche était fausse, mesurée
      telle quelle** : `drizzle.__drizzle_migrations.created_at` est **déjà en millisecondes**, la
      division aurait décalé chaque date de 1970 ; le script lit donc `Number(created_at)` et
      l'écriture du journal (T007) et la garde (T008) portent cette correction. Comptes obtenus :
      **27** entrées · **23** datées depuis la base live · **4** depuis `git log` (`0009`, `0010`,
      `0012`, `0021` — aucun enregistrement live à leur hash) · **0** `when: 0` · **1** écart de date
      écrit (`0004_orchestrated_missions`). Logs `log/v4-journal-candidat.log`,
      `log/v4-journal-write.log` ; page de provenance `drizzle/meta/RECONSTRUCTION-P072.md` (61 lignes).
- [x] **T006** `--check` : mode lecture seule, compare journal et produit, sort **1** avec l'écart
      nommé. Joué contre l'état du dépôt → `EXIT 0` **après** T005, et **rouge avant** (la rougeur est
      une preuve d'utilité, pas une intention) : archive `log/v4-journal-check-avant.log` et
      `log/v4-journal-check-apres.log`.
      **Joué 03/11** — `node scripts/build-journal.mjs --check` deux fois, avant et après T007.
      Avant : **`CHECK_EXIT=1`**, **22 écarts nommés** (le journal portait 5 entrées pour 27 fichiers)
      + les trous `0005/0006/0007/0008` dits. Après : **`CHECK_EXIT=0`** — « journal 27 entrées ·
      produit 27 entrées · aucun fantôme ». Le mode `--check` **refuse** par ailleurs toute combinaison
      avec `--write` (sortie **2**) : la lecture seule ne peut pas devenir une écriture par inadvertance.
- [x] **T007** Appliquer le journal généré à `drizzle/meta/_journal.json`. Mesure attendue et écrite :
      **27** entrées, `idx` strictement croissant, premier `0000`, dernier `0030`, **aucune** entrée
      pointant un fichier absent.
      **Joué 03/11** — `node scripts/build-journal.mjs --write` : `drizzle/meta/_journal.json` passe de
      **5** à **27** entrées, **idx** `0,1,2,3,4,9…30`, premier `0000`, dernier `0030`, **0** entrée
      sans fichier (garde T008 et `--check` T006 le confirment tous les deux). L'original est sauvegardé
      sous `log/v4-journal-avant-2026-11-03.json` **avant** écriture. `git status --porcelain -- drizzle/`
      rend `M drizzle/meta/_journal.json` + `?? drizzle/0030_fk_set_null_columns.sql` +
      `?? drizzle/meta/RECONSTRUCTION-P072.md` : les trois sont des livrables de l'unité, pas un rejeu
      de DDL — aucun `.sql` n'a été exécuté ici (D-4).
- [x] **T008** GARDE `src/lib/db/migrations/journal.test.ts` : égalité d'ensemble journal ↔ fichiers
      **dans les deux sens** avec liste d'exceptions **gelée**, `idx` croissant strict, `tag` = nom de
      fichier, `when` issu d'une source nommée, reproductibilité par `build-journal --check`. Compte
      rendu : nombre de tests, **tous verts**, et la **rougeur jouée** (SC-003) :
      **Joué 03/11** — `node node_modules/vitest/vitest.mjs run src/lib/db/migrations/journal.test.ts`
      → **6 tests, 6 passed, `Tests 6 passed (6)`** (garde **sans base** : elle ne lit que le dépôt).
      Les six assertions : recouvrement fichier ↔ entrée **dans les deux sens** · `idx` = préfixe du
      `tag` et strictement croissant · métadonnées Drizzle (`version "7"`, dialecte `postgresql`,
      `breakpoints: true`, `when` entier) · trous **gelés** en égalité d'ensemble (`TROUS_GELÉS =
      0005/0006/0007/0008`, ni allongés ni raccourcis) · `when: 0` toléré **seulement** si nommé dans
      la page de provenance, et toute entrée doit porter sa ligne de provenance · snapshots **gelés**
      à 4 (garde anti-fabrication D-2). Log `log/v4-guard-journal-green.log`.
- [x] **T009** ROUGEUR JOUÉE (SC-003) : retirer temporairement une entrée du fichier, rejouer la garde
      → **échec nommé** (le fichier orphelin est cité), rendre l'entrée, rejouer → **vert**. Logs
      `log/v4-guard-journal-rouge.log` / `log/v4-guard-journal-verte.log`. **Aucune assertion retirée
      pour obtenir le vert** (FR-013).
      **Joué 03/11** — `node log/v4-joue-rougeur-journal.mjs` : retire `0025_en16931_full` (27 → 26),
      rejoue la garde → **`Tests 1 failed | 5 passed (6)`** avec l'échec **nommé**
      « fichiers .sql sans entrée de journal : 0025_en16931_full » ; rétablit depuis
      `log/v4-journal-état-courant.json` et compare le sha256 → **`RETABLISSEMENT_EXIT=0`**,
      octet pour octet (`97921122e3d2bcdf…`). Rejeu de la garde **verte** puis `--check` → **0 écart**.
      Logs : `log/v4-guard-journal-red.log`,
      `log/v4-guard-journal-green-after-retablissement.log`, `log/v4-journal-check-apres-rougeur.log`.
      **Écart de nommage consigné** : la tâche promettait `-rouge.log` / `-verte.log`, les archives
      portent `-red.log` / `-green*.log` ; le contenu est celui dû, les deux fichiers existent.
- [x] **T010** Vérifier que la **22ᵉ** ligne du journal n'est pas une régression pour les scripts
      existants : les 19 `apply-00NN.mjs` et `verify-fk-set-null-live.ts` (03/11) ne lisent **pas** le
      journal — mesuré par `grep -l "_journal" scripts/`. Écrire la liste des appelants, sinon l'unité
      modifie un comportement qu'elle croit neutre.
      **Joué 03/11** — **le compte attendu était faux, la mesure est écrite à la place** : appelants
      **comportementaux** du journal = **0**. `grep -l "_journal" scripts/` rend 6 fichiers
      (`apply-0018` → `apply-0019/0020/0021/0022/0023`) où la chaîne n'apparaît que dans un
      **commentaire** (aucun `readFileSync` du journal), plus `scripts/build-journal.mjs` créé par
      T005. Dans `src/`, les 5 occurrences sont `mission_steps_journal` / `empty_journal`, un nom de
      **table**, sans rapport avec `_journal.json`. `verify-fk-set-null-live.ts` ne le lit pas.
      Conclusion : passer de 5 à 27 entrées ne casse **aucun** lecteur existant.
      Log `log/v4-appelants-journal.log`.
      **Ce que la mesure impose à T011** : la forme du hash enregistré en base est vérifiée séparément
      (`log/v4-probe-forme-hash.log`, 27 fichiers) → **sha256 brut du fichier tel quel**, comme Drizzle
      (forme « sans commentaires » : **0** reconnaissance). Sur 27 fichiers : **23** reconnus en base,
      **4** non reconnus (`0009`, `0010`, `0012`, `0021`), **1** enregistrement orphelin laissé en
      place (`id=15`, `8f249588e08b4c4b…`, 29/10). La règle de `SKIP` de `apply-all` est donc fondée
      sur cette **mesure**, non sur une hypothèse.

## P2 — `apply-all.mjs` ordonné et idempotent (FR-003, FR-004, FR-012, FR-015)

- [x] **T011** `scripts/apply-all.mjs` : lecture du **journal** (pas du système de fichiers), une
      **transaction par fichier**, séparation sur `--> statement-breakpoint`, arrêt au premier échec
      sans enregistrer la suite, hash SHA-256 **calculé depuis le fichier lu** (le même que
      `build-journal`), enregistrement explicite de `(hash, created_at)` dans
      `drizzle.__drizzle_migrations` — le dépôt **ne demande pas** à `drizzle-kit migrate` d'écrire le
      bookkeeping, dont l'en-tête de `scripts/apply-migrations.mjs` consigne l'échec mesuré ici.
      **Joué 03/11** — `scripts/apply-all.mjs` (livré en `.mjs`, comme le nomme la tâche ; les fonctions
      du planneur sont **exportées** pour que la garde les teste sans les dupliquer). Deux mesures ont
      **changé le design**, et elles sont consignées ici plutôt que dans une note informelle :
      (a) `neon(url).query("BEGIN; …; COMMIT")` est **refusé** — « cannot insert multiple commands into
      a prepared statement » — alors que la **session** `new Pool({connectionString})` avec
      `BEGIN`/`COMMIT` et une instruction par requête **fonctionne** (`log/v4-probe-transport-neon.log` :
      forme 1 ÉCHEC, forme 2 OK sous `read committed`) — c'est donc la session qui porte la transaction ;
      (b) le bookkeeping est `(id serial PK, hash text NOT NULL, created_at bigint)` : structure **lue**
      en base et non recopiée de mémoire (`log/v4-probe-bookkeeping-ddl.log`), et l'`INSERT` part
      **dans la même transaction** que le DDL du fichier — un fichier est enregistré ou ne l'est pas.
      Deux transporteurs au choix : `neon` (session `Pool`) et `--container <nom>` (`psql` dans un
      conteneur Docker nommé, `BEGIN…COMMIT` par fichier, `ON_ERROR_STOP=1`) — le second sert à l'épreuve
      de base vierge (T018). La tâche écrivait aussi « `created_at/1000` » : la colonne est **déjà en
      millisecondes** (correction consignée à T005), `apply-all` écrit `Date.now()`.
- [x] **T012** GARDE-FOU `--confirm-live` : sans lui, le script **refuse avant toute connexion** si
      l'URL cible n'est pas locale (`127.0.0.1`, `localhost`, nom de conteneur de test). **Rougeur
      jouée** : la commande sans le flag contre l'URL de l'atelier doit sortir **non nul sans
      connexion** ; le log ne porte que la **longueur** de l'URL (FR-014). Archive
      `log/v4-apply-all-gardedefuse.log`. C'est le § 6 du plan, écrit **avant** l'acte.
      **Rougeur jouée 03/11** — `node --env-file=.env.local scripts/apply-all.mjs` (sans drapeau, cible =
      URL de l'atelier) → **`EXIT=3`**, `cible : longueur d'URL 151 (valeur jamais affichée)` puis
      `REFUSÉ avant toute connexion`. **Preuve de l'absence de connexion, pas seulement la promesse** :
      la ligne que le script écrit **en construisant le transport** (`transport : … · journal 27 entrées`)
      est **absente** du log — le refus est rendu avant elle. `estLocale()` n'accepte qu'un hôte de
      bouclage ou un nom **sans point** : un hôte qualifié (`ep-….aws.neon.tech`) est donc non local par
      construction ; `--dry-run` ne peut pas écrire puisqu'il n'atteint pas `appliqueFichier`.
- [x] **T013** `--dry-run` : produit le plan (`APPLY`/`SKIP` + raison) **sans aucun appel d'écriture**,
      et l'écrit sur la sortie standard. Comptes du plan sur l'état du dépôt (live) mesurés et écrits :
      **23** `SKIP`, **4** `APPLY`-théoriques-ou-`RECORD` selon T021, **0** DDL rejoué.
      **Joué 03/11** — `node --env-file=.env.local scripts/apply-all.mjs --dry-run` → **`EXIT=0`**,
      dernière ligne `--dry-run : APPLY 4 · SKIP 23 · écriture tentée 0 · DDL rejoué 0` (24 enregistrements
      lus en base pour 27 entrées du journal). **L'attente de la tâche est tombée juste** : les 4 `APPLY`
      sont nommés — `0009_executor_id` (1 instruction), `0010_mission_steps_journal` (1),
      `0012_real_auth_us1` (9), `0021_mail_outbox` (8) — exactement les 4 fichiers non reconnus mesurés à
      T010, **et rien d'autre**. Aucun des quatre n'a été joué : l'écriture en base live reste l'acte
      T021, non encore engagé. Log `log/v4-apply-all-dry-run-live.log`.
- [x] **T014** GARDE `src/lib/db/migrations/apply-all-plan.test.ts` : sur un jeu de hashes simulé
      (aucune base), asserte l'ordre = ordre du journal, `SKIP` si hash connu, `APPLY` sinon, et
      **qu'un `--dry-run` n'émet aucune écriture** (FR-012). Idempotence **logique** (FR-004) : même
      état deux fois → second passage ne rend que des `SKIP`.
      **Joué 03/11** — `node node_modules/vitest/vitest.mjs run src/lib/db/migrations/apply-all-plan.test.ts`
      → **14 tests, 14 passed** (`Tests 14 passed (14)`), log `log/v4-guard-apply-all.log`. La garde ferme
      aussi, au-delà de l'énoncé : un ordre **non alphabétique** injecté (11 avant 9) est restitué tel
      quel ; une **entrée de journal sans fichier lève en nommant le tag** ; l'**arrêt au premier échec**
      ne laisse que `["a"]` appliqué avec `arreteA = "b"` ; la **sensibilité du hash** (`+ "\n"` change
      le hash, donc change `APPLY`/`SKIP` — c'est ce qui rend le `SKIP` non décoratif) ; et les **27
      entrées réelles** du journal produisent 27 hashes **distincts** (deux fichiers au même hash en
      masquerait un). **Non-vacuité de « un `--dry-run` n'écrit pas »** : le **même** faux runner sur le
      **même** plan rend `["0002_b"]` en mode écriture et `[]` en `--dry-run` — l'assertion ne peut pas
      être vraie par inattention.
- [x] **T015** Écrire la **sortie** du script dans le guide des preuves (une section, pas une promesse) :
      les trois formes (`--dry-run`, cible locale, cible atelier avec `--confirm-live`) et ce que
      chacune est autorisée à toucher.
      **Joué 03/11** — section **3.4** ajoutée à `docs/GUIDE-PREUVES-KELYOS.md` (343 → **373 lignes**,
      22 157 → 25 089 octets ; édition par paires `log/v4-guide-applyall-paires.txt`, application
      `log/v4-guide-applyall-application.log`) : tableau des trois formes avec la **ligne de sortie
      littérale** attendue et son code (`--dry-run` → `APPLY 4 · SKIP 23`, EXIT 0 ; cible locale →
      `APPLY 27` puis second passage `SKIP 27`, EXIT 0 ; atelier sans drapeau → `REFUSÉ avant toute
      connexion`, EXIT 3), plus les trois choses que le script ne peut pas taire (transaction par
      fichier, arrêt au premier échec, `created_at` en ms). La forme « cible locale » est écrite **avant**
      d'être jouée à T018/T019 : si la mesure diffère, la section est corrigée **à la mesure**.

## P3 — Empreinte et épreuve de reconstruction (FR-006, FR-007, FR-017, SC-001, SC-002)

- [x] **T016** `scripts/schema-fingerprint.mjs` : texte canonique + SHA-256 sur tables, colonnes
      (`type|nullabilité|défaut`), contraintes (`pg_get_constraintdef`), index (`pg_get_indexdef` hors
      contraintes), vues et séquences. `--diff A B` rend l'écart **objet par objet** (absent / présent /
      différent), jamais seulement deux hachages. **Aucune donnée** de table n'est lue : le script ne
      fait que des lectures de catalogues.
      **Joué 03/11** — `scripts/schema-fingerprint.mjs` (267 lignes) : huit requêtes de **catalogues**
      (`information_schema.tables`, `information_schema.columns`, `pg_constraint` +
      `pg_get_constraintdef`, `pg_indexes` **hors index portés par une contrainte** — sinon chaque PK
      serait comptée deux fois, `information_schema.views`, `information_schema.sequences`,
      `pg_type`/`pg_enum`, `pg_extension`), lignes canoniques concaténées **en SQL**, dédupliquées,
      triées, puis SHA-256. **Deux familles ajoutées à la liste de la tâche, et c'est la mesure qui les a
      exigées** : `enum` et `extension` — sans `extension`, l'écart résiduel de T019 (version de
      `vector`) n'aurait été ni visible ni nommable, et le diff aurait rendu « deux hachages
      différents », ce que la tâche interdit. `--diff` écrit les trois listes (absents de B / absents de
      A / présents-mais-différents) avec **les deux définitions côte à côte**, et sort **1** dès qu'un
      écart existe. Aucun `SELECT` sur une table applicative.
- [x] **T017** Empreinte de la base **live** (lecture seule) → `log/v4-fingerprint-live.txt` + son
      SHA-256 dans `log/v4-fingerprint-live.log`. Compte écrit : tables, colonnes, contraintes, index,
      vues, séquences.
      **Joué 03/11** — `node --env-file=.env.local scripts/schema-fingerprint.mjs --out
      log/v4-fingerprint-live.json` → **`EXIT=0`**. Compte mesuré : **1281 objets** —
      `table 45 · col 522 · contrainte 614 · index 99 · vue 0 · sequence 0 · enum 0 · extension 1` —
      SHA-256 **`7b82519936885af463b674c9852bf38d83a88c75befde07687ebd58a3930c0d7`**, URL longueur 151
      jamais affichée. **Écart de nommage consigné** : la tâche promettait le SHA dans
      `log/v4-fingerprint-live.log` ; il est dans `log/v4-fingerprint-live.txt` (stdout du script) et
      l'empreinte elle-même dans `log/v4-fingerprint-live.json` — trois noms, même contenu, la mesure est
      rejouable.
- [x] **T018** `scripts/reconstruct-blank.mjs` : conteneur `pgvector/pgvector:pg18` **nommé et jetable**,
      mot de passe généré **jamais affiché**, port `127.0.0.1` libre, attente **bornée par requête** (pas
      de `sleep`), `CREATE SCHEMA drizzle`, puis `apply-all --target-url <local>`, puis empreinte, puis
      `--diff` contre la live, puis `docker rm -f` et **compte de résidu** (conteneurs nommés **0**,
      volumes **0**).
      **Joué 03/11** — `scripts/reconstruct-blank.mjs` (160 lignes) puis
      `node scripts/reconstruct-blank.mjs`. Les six points sont dans le log, pas dans l'intention :
      conteneur **`aria-blank-p072`** sur `pgvector/pgvector:pg18` (l'image porte `vector`,
      `postgres:16-alpine` n'est pas jouable ici), port **127.0.0.1:51247** pris libre, mot de passe
      généré **longueur 24 jamais affichée**, attente **par requête** `pg_isready` → **PRÊT après 4
      requêtes** (aucun `sleep` à l'aveugle), `CREATE SCHEMA drizzle`, puis `apply-all` **via
      `--container`** (le même script, le même journal, transport `psql`), empreinte, `--diff`, puis
      `docker rm -f`.
- [x] **T019** jouée — l'épreuve complète. `log/v4-reconstruct-blank.log` doit porter, dans cet ordre :
      **27** fichiers appliqués (SC-001), second passage **27 `SKIP` / 0 instruction / `EXIT 0`**
      (SC-002), les deux empreintes, le `--diff`, et le résidu compté (FR-007). **Cas nommé** si les
      extensions disponibles dans l'image diffèrent de Neon : l'écart est écrit, pas gommé.
      **Joué 03/11** — `log/v4-reconstruct-blank.log`, dans l'ordre demandé :
      1. passage 1 → **`apply-all : APPLY 27 · SKIP 0 · ÉCHEC 0`**, `EXIT 0` (**SC-001** : les 27
         fichiers du journal, dans l'ordre du journal, du `0000_init` au `0030_fk_set_null_columns`) ;
      2. passage 2 → **`enregistrements déjà en base : 27`**, **`apply-all : APPLY 0 · SKIP 27 ·
         ÉCHEC 0`**, `EXIT 0` (**SC-002** : 0 instruction rejouée — le log ligne à ligne ne montre
         aucun `[APPLY]`) ;
      3. les deux empreintes : live **1281 objets** `7b82519936885af4…`, vierge **1281 objets**
         `c89fcf3a1612c807…`, **mêmes familles** (`col 522 · contrainte 614 · index 99 · table 45 ·
         extension 1`) ;
      4. `--diff` → **`absents de B : 0` · `absents de A : 0` · `présents ailleurs mais DIFFÉRENTS : 1`**,
         l'unique écart nommé **objet par objet** : `extension|vector` — `A :: … 0.8.6` (Neon) contre
         `B :: … 0.8.7` (image `pgvector/pg18`). C'est **le cas nommé** que la tâche anticipait ; il est
         écrit, pas gommé, et il n'est **pas** un objet de schéma : un fichier du dépôt ne peut pas
         épingler la version d'une extension que le serveur fournit.
      5. résidu compté → `docker rm -f` joué, **conteneurs nommés 0 · volumes 0**, `RECONSTRUCT_EXIT=0`.
- [x] **T020** **Branche D-8 / FR-017** : statuer sur le diff. Soit « **0** objet live non produit par
      un fichier » → rien restitué, la mesure est écrite ; soit « **N** objets » → restitution du DDL
      **depuis la base** (`information_schema`, `pg_get_constraintdef`) dans des fichiers de
      reconstruction nommés, `build-journal` rejoué, **second replay complet** jusqu'à écart 0 ou écart
      **résiduel nommé**. Le registre écrira **lequel** des deux cas s'est produit avec son compte —
      jamais les deux formules.
      **Statué 03/11 — premier cas : « 0 objet live non produit par un fichier », donc RIEN n'est
      restitué.** La mesure est le `--diff` de T019 : **`absents de B : 0`** — aucun des 1281 objets de
      l'atelier n'est absent de la base reconstruite **à partir des seuls fichiers du dépôt** — et
      **`absents de A : 0`** — la reconstruction ne crée **aucun** objet que l'atelier ignorerait. Les
      compte et nom sont écrits ensemble : `45 tables · 522 colonnes · 614 contraintes · 99 index`,
      identiques des deux côtés.
      **Ce que cela règle sur `0005`–`0008`** : ces quatre numéros restent **dits absents au journal et
      nulle part ailleurs**. Aucun DDL n'a été inventé pour les remplir, parce que l'épreuve dit qu'il
      n'y a **aucun objet à rendre**. Le second membre de D-8 (restitution depuis la base, second replay)
      n'est **pas** joué — il n'y a rien à rejouer, et l'écrire aurait été fabriquer un acte.
      **Écart résiduel, nommé et hors de portée des fichiers** : `extension|vector` 0.8.6 (Neon) contre
      0.8.7 (image). Ce n'est ni un objet de schéma ni un objet produit par un `.sql` : consigné comme limite de
      l'équivalence, pas comme succès total. Le SHA des deux empreintes **diffère** (`NON` à
      « SHA IDENTIQUES ») pour cette seule raison, et le log le dit.

## P4 — Réconciliation live (FR-005) — **acte engagé, après confirmation**

- [x] **T021** (⚠️ écriture en base Neon de l'atelier — **confirmation explicite du propriétaire
      requise et consignée ici avant exécution**, § 6 du plan) : sur la live, pour chacun des **4**
      fichiers non enregistrés, **vérification nommée** que ses objets existent (table / colonne /
      contrainte / index cités), puis `INSERT` de la ligne au hash **actuel**. Aucun DDL rejoué.
      L'orphelin `8f249588e08b…` est **expliqué avant d'être touché** : de quelle version de quel
      fichier il vient (`git log -p -- drizzle/0021_mail_outbox.sql`), pourquoi le hash du fichier a
      dérivé depuis, et décision **conservatrice** : la ligne existante n'est **pas** effacée
      (principe VI). Log `log/v4-reconcile-live.log`, compte final `enregistrements` vs `fichiers`.
      **Confirmation du propriétaire, obtenue et consignée AVANT l'acte (03/11)** — la question portait
      sur l'acte exact (4 `INSERT` en `drizzle.__drizzle_migrations`, zéro DDL rejoué, orphelin non
      touché) : réponse **« Oui — enregistrer les 4 (recommandé) »**.
      **Joué en deux temps, dans cet ordre :**
      1. `node --env-file=.env.local scripts/reconcile-live-journal.mjs --check` (lecture seule) →
         **`EXIT=0`**, **19 objets cités · 19 présents** : `0009_executor_id` 1/1 (colonne
         `kernel_orchestrated_missions.executor_id`), `0010_mission_steps_journal` 4/4 (table
         `kernel_orchestrated_mission_steps` + 3 index), `0012_real_auth_us1` 9/9 (2 tables, 1 colonne,
         4 contraintes, 3 index), `0021_mail_outbox` 5/5 (table + 4 index). Log
         `log/v4-reconcile-check.log`, dernière ligne « --check : AUCUNE écriture émise. ».
      2. `node --env-file=.env.local scripts/reconcile-live-journal.mjs --confirm-live` → **4 ×
         `[ENREGISTRÉ]`**, un seul `INSERT` par fichier au hash **actuel**, « 0 instruction de DDL » ;
         base **24 → 28** enregistrements. Log `log/v4-reconcile-live.log`.
      **Ce qui est dit plutôt que gommé** : la seconde exécution a **planté APRÈS les quatre inserts**,
      sur une ligne de compte mal lue (`apres[0].n` au lieu de `apres.rows[0].n` → `TypeError`,
      `EXIT=1`). La sortie `EXIT=1` ne décrivait donc **ni** un échec de l'acte **ni** un état incertain :
      le rejeu en `--check` (`log/v4-reconcile-check-apres.log`, **`EXIT=0`**, « base : 28
      enregistrements · id max 28 », « 4 fichiers · 4 entièrement joués · 0 à statuer ») l'a établi, et la
      ligne est corrigée dans le script.
      **Conséquence mesurée, jouée dans la foulée** : `node scripts/build-journal.mjs --write` refait les
      `when` des quatre entrées — la source nommée est désormais l'**enregistrement** live (03/11),
      postérieur de **8 j / 8 j / 6 j / 3 j** à l'ajout des fichiers au dépôt. La page de provenance porte
      pour chacune « la date portée est celle de l'**enregistrement**, pas celle de l'exécution du DDL » :
      sans cette mention, l'unité daterait une exécution d'une réconciliation. `--check` après écriture →
      **`CHECK_EXIT=0`** (`log/v4-journal-write-apres-T021.log`, `log/v4-journal-check-apres-T021.log`).
      **Vérification de bout en bout** : `node --env-file=.env.local scripts/apply-all.mjs --dry-run` sur
      la live rend **`APPLY 0 · SKIP 27 · écriture tentée 0 · DDL rejoué 0`**, `EXIT=0`
      (`log/v4-apply-all-dry-run-live-apres-T021.log`) — **SC-002 est donc établi sur l'atelier**, pas
      seulement sur la base vierge. Les deux gardes rejouées après l'acte : **20 passed (20)**
      (`log/v4-guards-apres-T021.log`).
- [x] **T022** Croiser la réconciliation avec l'état de la **sonde** : rejouer `log/v4-probe-journal.mjs`
      après T021 → orphelins **1** (dit, non effacé), non enregistrés **0**, journal **27**, et
      **aucun** objet disparu. Archive `log/v4-probe-journal-apres-reconciliation.log`.
      **Joué 03/11** — `node --env-file=.env.local log/v4-probe-journal.mjs` → **`PROBE_EXIT=0`**,
      COMPTE FINAL lu : `journal 27 · fichiers 27 · enregistrements live 28 · orphelins 1 · non
      enregistrés 0 · tables non produites 0`. Les attendus sont atteints et nommés : non enregistrés
      **0** (c'était 4), fichiers **HORS journal 0**, tables déclarées absentes de la base **0** et tables
      en base que nul fichier ne crée **0** (45 des deux côtés), orphelin **1 — dit, non effacé**
      (`id=15`, `8f249588e08b…`, 29/10).
      **L'orphelin est expliqué, pas seulement compté** (`log/v4-probe-orphelin.log`) : les 38 commits de
      l'histoire croisés aux 27 fichiers `.sql` (SHA-256 de **chaque version commitée**) ne produisent
      **aucune** version correspondant à ce hash. Ce n'est donc **pas** un fichier réécrit après
      application — le principe VI n'a pas été violé ici ; la ligne vient d'un fichier **jamais commité**
      ou d'une saisie directe. Décision conservatrice appliquée : la ligne reste, le hash reste
      introuvable, et le registre l'inscrira dans « ce que cette radiation ne prétend pas ».

## P5 — Porte de déploiement (FR-008, FR-009, FR-010, SC-005)

- [x] **T023** Retirer `.github/workflows/deploy-pages.yml` (D-7) et **consigner le motif mesuré** :
      `scripts/build-static.sh` déplace `src/app/api` (`mv` + `trap restore`), donc l'artefact publié ne
      contient **pas** les routes que `specs/046` viennent de gouverner. `build-static.sh` et le mode
      `STATIC_EXPORT` **restent** en place : ce qui disparaît est la **porte** qui prétendait déployer
      le produit, pas l'outil de démo statique. Le retrait est écrit au registre **avant** d'être poussé
      (rien n'est poussé, principe VII).
      **Retiré et consigné (03/11 — motif LU avant l'écriture, pas déduit)** : la porte était jouée
      par `git rm --quiet .github/workflows/deploy-pages.yml`, et `git status --porcelain -- .github/`
      rend `D  .github/workflows/deploy-pages.yml` — **stagé seulement, rien n'est poussé** (principe VII).
      Le motif mesuré est dans l'outil que la porte appelait : `scripts/build-static.sh` fait
      `mv "$API_DIR" "$STASH"` avec `trap restore EXIT`, donc l'artefact publié est **construit sans
      `src/app/api`** — sans aucune des routes que `specs/046` viennent de remettre sous gouvernance.
      Une porte qui publie un produit amputé de ses propres routes gouvernées est plus dangereux que
      pas de porte : elle annonce « déployé » ce qui est mort au premier appel. `build-static.sh` et le
      mode `STATIC_EXPORT` **restent** en place (ils rendent une démo statique assumée) ; ce qui
      disparaît est la prétention. Contre-preuve attendue et jouée en T025 : une voie d'API gouvernée
      doit rendre son code **réel** sur l'artefact servi, ce qu'aucun export statique ne peut rendre.
- [x] **T024** `.github/workflows/ci.yml` : job `reconstruct` avec service `pgvector/pgvector:pg18`,
      étapes `build-journal --check` → `apply-all --target-url <service>` → second passage attendu en
      `SKIP` → empreinte. **Ce que le job ne fait pas, écrit dans le job lui-même** : il ne compare pas
      à Neon (aucune donnée de locataire dans une CI publique, FR-014) ; la comparaison avec la live est
      T019, **jouée en local**. Diff du workflow + **sortie locale du même script** archivés
      `log/v4-ci-job.log` — la CI n'est pas une preuve, le run local en est une.
      **Job écrit, puis réellement joué en local (03/11)** — `log/v4-ci-job.log`, **`V4_CI_LOCAL_EXIT=0`**.
      Le job `reconstruct` de `.github/workflows/ci.yml` (9 étapes, service `pgvector/pgvector:pg18`)
      appelle **les mêmes commandes que l'atelier** : `build-journal --check --offline` → `apply-all --psql`
      → second `apply-all --psql` → `schema-fingerprint --psql` → refus d'une cible non locale. Pour que
      « le même script » soit vrai et pas une formule, il a fallu **ajouter un transport** : `psql` est
      absent de l'hôte (mesuré : « command not found ») et le transport existant — session Neon par
      WebSocket — suppose une clé que la CI publique n'a pas et ne doit pas avoir (FR-014). Le drapeau
      `--psql [binaire]` des deux scripts construit donc la ligne `psql -h -p -U -d -v ON_ERROR_STOP=1 -tA`
      et passe le mot de passe **par l'environnement du fils**, jamais par la ligne de commande.
      **Ce que le job dit de lui-même, écrit dans le job** : il ne compare **rien** à la base Neon
      (aucune donnée de locataire dans une CI publique — la parité avec la live est T019, jouée en local),
      il ne déplore **rien**, il ne valide **aucun** `drizzle-kit generate` (4 snapshots pour 27 fichiers,
      D-2). Un vert ici ne veut donc pas dire que `generate` est en état de marche — il ne l'est pas.
      **Mesures du run local** (topologie miroir de la CI : service conteneur + runner `node:24` + client
      `psql` 15.19, réseau Docker privé, mot de passe généré) : premier passage **`APPLY 27 · SKIP 0 ·
      ÉCHEC 0`**, second passage **`APPLY 0 · SKIP 27 · ÉCHEC 0`** — la ligne est **cherchée** dans la
      sortie (`grep -q` sur le compte recalculé depuis le journal), pas seulement regardée. Empreinte du
      service : **1281 objets**, sha256 `c89fcf3a1612c807…`, **identique** à l'empreinte de la
      reconstruction par conteneur de T017 (`--diff` : **0** objet absent de B, **0** absent de A, **0**
      différent). Garde-fou : cible non locale → **code observé 3** et refus nommé, **aucune connexion
      tentée**. Résidu : **0** conteneur, **0** réseau.
      **Deux défauts trouvés par le run et corrigés dans le code, pas dans le log** : (1) le bookkeeping
      du transport `psql` affirmait « tableau créé (base vierge) » alors que le `IF NOT EXISTS` avait
      sauté — la question de l'existence est désormais posée **avant** le DDL ; (2) hors dépôt git, la
      sonde de date `git log` barbotait **27** lignes `fatal:` dans la preuve — sa stderr est ignorée et
      la règle 3 de D-3 (`when: 0` écrit) reste la réponse. Le bilan du run confronte chaque code
      **observé** au code **attendu** (le 5 est attendu à 3) : une attente n'est pas un succès.
- [x] **T025** `e2e/prod-serve-smoke.spec.ts` : l'artefact **de production** servi, pas le serveur de
      développement. Jambe unique mais **qui mord** : la page ouvre, `/api/session` répond **200** avec
      la projection assainie (la promesse de P013 survit au `next build`), et une voie d'API gouvernée
      répond son code **réel** (401 sans cookie) — ce qu'un export statique ne peut pas rendre, puisque
      ses routes sont déplacées hors du build (T023).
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
- [x] **T026** Jouer T025 dans la forme validée : `next build` **sans** `--env-file` (mesuré
      `ERR_WORKER_INVALID_EXEC_ARGV` avec), puis `KELYOS_DEMO_ENABLED=1 node node_modules/next/dist/bin/next
      start --port 3877`, puis la suite ciblée avec `E2E_BASE_URL=http://127.0.0.1:3877`
      (`reuseExistingServer: true` réutilise le serveur **déjà** à l'écoute ; **aucune** modification du
      `playwright.config.ts`). Archive `log/v4-e2e-prod-smoke.log` avec `PW_EXIT`.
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

## P6 — Portes agrégées et clôture

- [x] **T027** Portes rejouées **entièrement**, avec commande, compte et code de sortie — aucune
      affaiblie (FR-013) : socle `vitest` **sans** `--env-file`, intégrations **avec** (4 fichiers),
      `tsc --noEmit`, `eslint`, `race-atomicity`, `audit-catalogue-evidence`, `next build`, suite E2E
      complète contre le serveur de dev. Logs `log/v4-gate-*.log`. Attendu explicite : le socle porte
      les **nouveaux** tests de T008/T014, le compte E2E porte la jambe de T025 **en plus** des 86.
      **Huit portes, huit codes, toutes rejouées le 03/11.** Pour chacune : la forme publiée au
      `docs/GUIDE-PREUVES-KELYOS.md`, le compte **lu dans le log**, le code de sortie **écrit dans le log**.
      1. **Socle `vitest`, sans `--env-file`** : `node node_modules/vitest/vitest.mjs run` →
         `Test Files 208 passed | 4 skipped (212)` et `Tests 2854 passed | 22 skipped (2876)`,
         **`VITEST_EXIT=0`** (`log/v4-gate-vitest.log`). L'attendu de T027 y est nommé, pas deviné :
         `src/lib/db/migrations/journal.test.ts` **(6 tests**, la garde de T008) et
         `src/lib/db/migrations/apply-all-plan.test.ts` **(14 tests**, la garde de T014) — plus
         `fk-set-null.test.ts` (8), le fichier de migration `0030`.
      2. **Intégrations, avec `--env-file`** : `node --env-file=.env.local node_modules/vitest/vitest.mjs run`
         suivi des **quatre fichiers nommés** (`login`, `rag`, `fail-closed`, `session-lifecycle`) →
         `Test Files 4 passed (4)` / `Tests 22 passed (22)`, **`IT_EXIT=0`** (`log/v4-gate-integration.log`).
         Les quatre sont écrits en toutes lettres : un **glob** en position de filtre rend « No test files
         found » (mesuré) — les positionnels de vitest sont des filtres, pas des motifs de fichiers.
      3. **`tsc --noEmit`** : `node node_modules/typescript/bin/tsc --noEmit` → **`TSC_EXIT=0`**
         (`log/v4-gate-tsc.log`). Ce vert a été **arraché par une rougeur réelle** : le premier passage
         rendait `EXIT=2` avec **4 × TS2345** « Property `quand` is missing … but required » dans
         `apply-all-plan.test.ts`. La correction n'a pas supprimé l'exigence : le test **fournit**
         l'horodatage et **asserte** maintenant `created_at` (`runner.regus` comparé à
         `[{ tag: "0002_b", created_at: QUAND }]`). Un typage plus strict, pas plus souple.
      4. **`eslint`** : `node node_modules/eslint/bin/eslint.js .` → **0 erreur**, `ESLINT_EXIT=0`.
         Le compte de warnings a un **delta nommé** : `log/v4-gate-eslint.log` rend **48** warnings,
         le rejeu `log/v4-gate-eslint-rejeu.log` en rend **47** — la différence est exactement
         `'eols' is assigned a value but never used` à `log/v4-controle-admission.mjs:12`, variable
         supprimée depuis. **Aucune règle désactivée, aucun `--quiet`** : le compteur est rendu tel quel.
      5. **`race-atomicity`** : `node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/race-atomicity.mjs`
         → `=== RESULTS: 9 PASS, 0 FAIL ===`, **`RACE_EXIT=0`** (`log/v4-gate-race.log`).
      6. **`audit-catalogue-evidence`** : `node node_modules/tsx/dist/cli.mjs scripts/audit-catalogue-evidence.ts`
         → **« total : 0 »** violations d'invariant, **`AUDIT_EXIT=0`** (`log/v4-gate-catalogue-rejeu.log`),
         avec ses dénominateurs : **29** moteurs recensés, **174** preuves déclarées dont **160** chemins
         exacts résolus et **0** introuvable dans le dépôt.
      7. **`next build`** : `BUILD_EXIT=0`, compilation `37.8s`, **71** routes `/api/*` dans l'artefact
         (T026, `log/v4-gate-next-build.log`).
      8. **Suite E2E complète contre le serveur de développement** — jouée **deux fois**, et c'est le
         point. Premier passage (`log/v4-gate-e2e.log`) : 90 collectés → **84 passed, 4 skipped,
         1 failed, 1 did not run**, **`PW_EXIT=1`**, le rouge étant
         `e2e/orchestrated-approval.spec.ts:66` (test A) : `getByTestId('orchestrated-approval-item')`
         absent après les **5000 ms** du `toBeVisible()`, alors que le panneau, lui, avait été attendu
         jusqu'à **40 000 ms** sur la ligne précédente.
         **Ce qui a été fait : rien d'affaibli.** Le fichier de spec et `playwright.config.ts` sont
         **intacts** — `git status --short e2e/orchestrated-approval.spec.ts playwright.config.ts` rend
         une sortie **vide**. Les timeouts restent ceux de la spec, les `retries` restent `0`.
         Deux rejeux, dans cet ordre : (a) le fichier seul sur serveur **chaud** → **2 passed (22.1s)**,
         `PW_EXIT=0` (`log/v4-e2e-045-rejeu.log`) ; (b) la suite **entière** sur le même serveur chaud →
         90 collectés → **86 passed, 4 skipped**, **`PW_EXIT=0`** (`log/v4-gate-e2e-rejeu.log`).
         **La cause est mesurée, pas inventée** : le premier passage a été joué juste après
         `next build`, le socle de 2 854 tests et les quatre intégrations — routes non compilées à froid
         sous cette charge, la page met plus de 5 s à rendre son item alors que le panneau arrive dans
         son budget de 40 s. Le second passage, sur le **même serveur** devenu chaud, rend les deux
         tests verts **sans retoucher la garde** ; et le premier passage avait aussi produit
         « 1 did not run », signe d'une exécution interrompue, pas d'une assertion devenue fausse.
         **Attendu de T027 atteint** : le compte E2E porte bien la jambe de T025 **en plus** des 86 —
         **90 = 86 + 4**. Les **4** sauts sont `e2e/prod-serve-smoke.spec.ts` qui **se refuse** à
         prétendre parler de l'artefact servi quand le serveur rendu est en mode `development`
         (contre-jeu archivé `log/v4-e2e-prod-smoke-contre-dev.log`) ; les mêmes 4 sont **passés** contre
         `next start` (`log/v4-e2e-prod-smoke.log`). Un saut motivé et prouvé par l'autre jambe n'est pas
         une porte affaiblie.
- [x] **T028** Registres : `P072` → **LIVRÉE‑PROUVÉE** avec la section qui dit **lequel** des deux cas
      de D-8 s'est produit, le compte des réconciliations, l'écart d'empreinte, le résidu du conteneur,
      et la ligne « ce que cette radiation ne prétend pas » (au minimum : `drizzle-kit generate` reste
      hors service faute de snapshots ; la CI ne prouve pas la parité avec la live ; aucun déploiement
      réel n'a été joué) ; `C-125` → **LIVRÉ‑PROUVÉ** au maître et au § 3 ; **`P029` relevé** (FR-016)
      — radiation avec preuve ou statut maintenu **avec le motif mesuré restant nommé** ; totaux
      recalculés par la sonde ; ligne de journal § 5 ; invariant du § 6 si la leçon mérite d'être tenue.
      **Joué (03/11), 29/29 cases cochées** : `REGISTRE.md` — index `P072` **LIVRÉE‑PROUVÉE** (ligne 149)
      et § P072 (ligne 1609) avec **le cas D-8 rendu** (« **0** objet live non produit par un fichier »,
      donc **rien restitué**), réconciliations **4**, écart d'empreinte nommé (`extension|vector`
      **0.8.6 ↔ 0.8.7**), résidu **0 conteneur / 0 réseau**, ligne « ce que cette radiation ne prétend
      pas » ; `P029` → **RADIÉE‑PROUVÉE** (index ligne 103 et § P029, avec ses **3** limites) ;
      `CHANTIERS.md` — `C-125` **LIVRÉ‑PROUVÉ** (§ 2 et § 3), **ligne de clôture au § 5**, **invariant 13
      au § 6** ; **totaux recalculés par la sonde** `log/v4-totaux-apres-cloture-c125.log`
      (`250 · 416 · 30` → `250 · 433 · 30`, **+17 tests** = écart engagement/mesure écrit).
- [x] **T029** `docs/GUIDE-PREUVES-KELYOS.md` : la forme `apply-all` (trois modes), la forme `next
      start` + `E2E_BASE_URL` pour un smoke sur artefact servi, et le fait que **la CI n'est pas une
      preuve jouée** — une ligne de plus dans les portes, avec son log.
      **Écrit (03/11), trois sections, fichier porté de 373 à 481 lignes** (`log/v4-paires-guide-t029.txt`
      et `…-t029-b.txt`, appliqués par `log/v3-applique-paires.mjs`, ancres vues **1** fois) :
      1. **§ 2 ter — le rejeu des portes de P072 et la porte G10.** Le tableau reprend G1 → G9 avec le
         compte **lu dans le log** (dont le delta d'eslint **nommé** : 48 → 47, `log/v4-controle-admission.mjs:12`),
         et **une ligne de plus** : G10, le job `reconstruct`, avec `log/v4-ci-job.log`. Autour de cette
         ligne, le texte dit ce qu'il faut en lire : la **parité** des deux reconstructions
         (`SHA IDENTIQUES : OUI`, `c89fcf3a…`, 1281 objets des deux côtés) **et** les trois choses que le
         job **ne prouve pas**, telles qu'elles sont écrites **dans le job** — pas de comparaison à Neon
         (FR-014, la live est T019, jouée en local), rien de déployé, aucun `drizzle-kit generate` validé.
         La règle y est énoncée comme une règle, pas comme une note : **un run de CI vert est une
         affirmation ; la preuve est le rejeu local avec son log.**
      2. **§ 4.5 — la jambe sur artefact servi.** Les trois commandes dans l'ordre exact (`next build`
         **sans** `--env-file`, `KELYOS_DEMO_ENABLED=1 … next start --port 3877`, puis le runner **avec**
         `--env-file` et `E2E_BASE_URL=http://127.0.0.1:3877`), et les **quatre mesures** sans lesquelles
         cette jambe mentirait : le mode lu dans le **HTML rendu** (jamais dans une variable, mode
         indéterminé = **échec**), `/_next/webpack-hmr` **non discriminant** (404 des deux côtés, marqueur
         écarté), `APIResponse.text()` et pas `.body()` (Buffer), et la démo **refusée en production** par
         `demoEnabled()` — d'où la voie gouvernée vérifiée **sans** cookie, en 401 réel.
      3. **§ 4.6 — une rougeur motivée ne se règle pas en abaissant la garde.** Le rouge du 1ᵉʳ passage E2E
         complet, ses deux rejeux, la cause mesurée, et la forme de preuve qui en découle : **rejouer puis
         écrire ce qui a changé**, jamais l'inverse. Le § 3.4 (les trois formes d'`apply-all`) était déjà
         en place depuis T015 ; cette clôture ne le **répète** pas, elle s'y branche.

---

## Dépendances et ordre

- T005 → **bloque** T006/T007/T008 : on ne vérifie pas un journal qui n'est pas encore produit.
- T006/T009 (rougeurs **jouées**) → **bloquent** T011 : une garde qui n'a jamais été rouge n'a pas
  prouvé qu'elle garde.
- T012 → **bloque** toute exécution contre une URL non locale. Le garde-fou est écrit **avant** la
  première course de T018, et sa rougeur est archivée — c'est la traduction du § 6 du plan.
- T018/T019 → **bloquent** T021 : la réconciliation live n'est demandée qu'**après** la preuve que les
  27 fichiers rebuildent une base **depuis rien**. Sinon on écrit en base en croyant savoir.
- T020 statue **avant** T023 : la branche D-8 décide s'il y a des fichiers de restitution, donc ce que
  le journal final contient.
- T023–T026 (porte de déploiement) → après T019 ; T027–T029 en dernier.

## Done When (les six critères, mesurés un par un)

- **SC-001** : base vierge → **27/27** appliqués → empreinte produite → `log/v4-reconstruct-blank.log`.
- **SC-002** : second passage → **27 `SKIP`**, **0** instruction exécutée, `APPLY_ALL_EXIT=0`.
- **SC-003** : garde journal **rouge jouée** sur une entrée retirée, **verte** rendue
  (`log/v4-guard-journal-rouge.log`, `…-verte.log`).
- **SC-004** : les 4 fichiers réconciliés **avec objet vérifié nommé** + orphelin **expliqué**, et la
  sonde rejouée rend « non enregistrés **0** » (`log/v4-reconcile-live.log`,
  `log/v4-probe-journal-apres-reconciliation.log`).
- **SC-005** : `next build` `EXIT=0` **et** smoke E2E vert contre `next start` servi (`:3877`),
  `log/v4-e2e-prod-smoke.log`.
- **SC-006** : le diff d'empreinte est **statué** — « 0 objet non produit, rien restitué » ou
  « N objets restitués depuis la base, second replay à écart 0 ou écart nommé » — et le registre écrit
  **lequel**.
- Plus FR-013 (les portes du dépôt vertes, commandes et codes archivés) et FR-016 (`P029` relevé avec
  preuve ou motif mesuré).

## Ce que ces tâches ne font PAS (scope guard)

Aucune migration de domaine nouvelle ; aucune retouche du DDL des fichiers existants ; **aucun
snapshot** `drizzle/meta/*.json` fabriqué (D-2) ; aucune ligne `__drizzle_migrations` **effacée** ;
aucune donnée de locataire lue ou déplacée ; le conteneur de test est **jeté** à chaque passage ;
`drizzle-kit generate` n'est pas remis en service ; `scripts/build-static.sh` et `STATIC_EXPORT`
restent ; **pas de `npm install`** ; **aucun commit, aucun push** (principe VII / G12) ; **aucune valeur
de `.env.local`** lue ni affichée (noms et longueurs seulement) ; **aucune garde affaiblie** pour rendre
une case verte.
