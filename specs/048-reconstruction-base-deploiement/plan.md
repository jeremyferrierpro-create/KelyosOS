# Implementation Plan: 048 · Reconstruction de la base et porte de déploiement

**Branch**: `048-reconstruction-base-deploiement` · **Spec**: [spec.md](./spec.md) ·
**Checklist**: [checklists/requirements.md](./checklists/requirements.md) · **Created**: 2026-11-03

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

| Fait | Valeur mesurée | Source |
|---|---|---|
| Entrées de `drizzle/meta/_journal.json` | **5** (`0000`–`0004`), version 7, dialecte `postgresql` | `log/v4-probe-journal.log` |
| Fichiers `.sql` présents | **27** (`0000`–`0004`, `0009`–`0030`) → **22** hors journal | idem |
| Enregistrements `drizzle.__drizzle_migrations` (base live) | **24** · **1** orphelin (`8f249588e08b…`, 29/10) · **4** fichiers non enregistrés (`0009`, `0010`, `0012`, `0021`) | idem |
| Tables : live vs produites par les fichiers | **45** vs **45** · écart **0** dans les deux sens | idem |
| Index / contraintes publiques | **174** / **614** | idem |
| Serveur cible | PostgreSQL **18.6** ; extensions `plpgsql`, `vector` ; schémas hors système `drizzle`, `neon_auth`, `public` | requête `current_setting('server_version')`, `pg_extension` |
| `0005`–`0008` | absents du disque, **absents de `git log --diff-filter=A`**, absents du journal live, **aucune** table orpheline qui les accuse | idem + `git log` |
| Snapshots `drizzle/meta/` | **4** seulement (`0000`–`0003`) — `0004`, qui **est** au journal, n'a pas le sien | `ls drizzle/meta/` |
| `drizzle-kit migrate` ici | consigné comme **exécutant le SQL sans écrire la ligne de bookkeeping** | en-tête de `scripts/apply-migrations.mjs` (23/10) |
| Chaîne d'application réelle | **19** scripts `apply-00NN.mjs` un par un, chacun enregistrant son propre hash | `ls scripts/ apply-*` |
| Base vierge disponible | `psql` et `pg_ctl` **absents** ; **aucune** clé d'API Neon dans `.env.local` (noms vus `NEON_S3_*`) ; démon Docker **29.8.2** démarré pour cette unité avec l'accord du propriétaire ; image **`pgvector/pgvector:pg18`** téléchargée (`log/v4-docker-pull.log`) | mesures du 03/11 |
| `CREATE EXTENSION` dans les fichiers | `vector` — requis par `0001` L1 et `0013` L6 → l'image Postgres **standard** ne suffit pas | `grep` |
| Ce que publie `deploy-pages.yml` | `build:static` → `scripts/build-static.sh` **déplace `src/app/api` hors du dépôt** (`mv` + `trap restore`), build en `STATIC_EXPORT=1` → `output: "export"`, `basePath: /aria` | relecture du 03/11 |
| E2E et serveur servi | `playwright.config.ts` : `baseURL` depuis `E2E_BASE_URL` (défaut `:3777`), `webServer.command` = `next dev --port <port>`, `reuseExistingServer: true` → un serveur **`next start`** déjà à l'écoute est réutilisé **sans modifier le config** | relecture du 03/11 |
| Formes de commande validées | socle `vitest` **sans** `--env-file` ; intégrations **avec** ; `next build` **et** `next dev` **jamais avec** ; scripts live via `node --env-file=.env.local` ; `verify-*` en `async function main()` (pas de top-level await en sortie CJS) | `docs/GUIDE-PREUVES-KELYOS.md` § 1.2, 1.3, 1.3 bis, 3.3 |

## 2. Architecture de la correction

Le plan ne « répare pas Drizzle ». Il rend le dépôt **capable de dire ce qu'il contient** et de le
**prouver sur une base vierge**, avec quatre artefacts qui se tiennent les uns les autres.

### 2.1 Le journal, dérivé et non tapé (FR-001, FR-002, FR-018)

`scripts/build-journal.mjs` (nouveau) reconstruit `drizzle/meta/_journal.json` à partir de :

- la **liste** des fichiers `drizzle/*.sql` triés par préfixe numérique → un `entry` par fichier,
  `idx` = préfixe (les trous `0005`–`0008` restent des trous, **dits**, jamais comblés par une entrée
  fantôme — D-8), `tag` = nom sans extension, `version: "7"`, `breakpoints: true` ;
- le **`when`** : `created_at/1000` de l'enregistrement live dont le hash égale celui du fichier
  (24 fichiers sont datés **par la base**), sinon la date d'ajout du fichier au dépôt
  (`git log --diff-filter=A --format=%at -1 -- <fichier>`), sinon — et ce cas sera écrit — la date est
  **dite manquante** et l'entrée porte `when: 0` nommément (D-3) ;
- `--check` : mode lecture seule qui compare le journal au produit et sort **1** avec l'écart nommé
  (c'est ce que joue la CI, FR-008).

**Aucun snapshot n'est écrit** (D-2) et le plan l'écrit noir sur blanc : le journal complété sert
l'**ordre** et la **reconstruction**, pas `drizzle-kit generate`, qui reste inutilisable tant que les
snapshots manquent. Cette limite est une **sortie** de l'unité, pas un échec.

### 2.2 `scripts/apply-all.mjs` — le patron du dépôt, rendu ordonné (FR-003, FR-004)

Il reprend ce que `apply-0030.mjs` a prouvé le 03/11 (2ᵉ exécution = `SKIP`, **aucune** instruction
rejouée, `EXIT 0`) et le généralise :

- lit le **journal** (pas le système de fichiers) → l'ordre est une donnée, pas une habitude ;
- cible : `--target-url <chaîne>` ou `--target-env <NOM_DE_VARIABLE>` ; l'URL n'est **jamais**
  imprimée (seule sa longueur, FR-014) ;
- par fichier : hash SHA-256 du contenu → déjà enregistré ? `SKIP` compté. Sinon exécution
  **une transaction par fichier** des instructions séparées par `--> statement-breakpoint`, puis
  **enregistrement explicite** de la ligne `(hash, created_at)` dans `drizzle.__drizzle_migrations` —
  c'est le point où le dépôt se passe de `drizzle-kit migrate`, dont l'en-tête de
  `scripts/apply-migrations.mjs` consigne la défaillance mesurée ici ;
- arrêt **au premier échec**, sans enregistrer la suite, code de sortie non nul, instruction en cause
  citée (sans donnée) ;
- `--dry-run` : produit le **plan** (liste `APPLY`/`SKIP` avec raison) et **n'ouvre aucune écriture**
  — la garde FR-012 asserte sur ce plan ;
- `--confirm-live` : **obligatoire** si l'URL cible n'est pas un hôte local (`127.0.0.1`, `localhost`,
  nom de conteneur de test). Sans lui, sur une URL qui ressemble à l'atelier Neon, le script refuse
  **avant** toute connexion. C'est la traduction technique de FR-015 et du § 6.

### 2.3 L'empreinte de schéma, la seule chose qui réponde à la vraie question (FR-006, FR-007)

`scripts/schema-fingerprint.mjs` (nouveau) produit un texte **canonique** et son SHA-256, par
schéma `public` :

1. tables (`information_schema.tables`, triées) ;
2. pour chaque table : colonnes = `nom|type|is_nullable|column_default` (trié) ;
3. contraintes = `pg_get_constraintdef` jointe à `pg_class.relname` (trié) ;
4. index = `pg_get_indexdef` hors contraintes (trié) ;
5. vues et séquences (triées) — mesurées d'abord, pas supposées.

`--diff <fichierA> <fichierB>` rend l'écart **objet par objet** (ligne absente / présente / différente),
jamais un simple « hachages différents ». C'est ce qui départage les deux branches de D-8/FR-017.

### 2.4 L'épreuve de reconstruction (SC-001 → SC-006)

`scripts/reconstruct-blank.mjs` (nouveau) orchestre, dans cet ordre et avec ces logs :

1. `docker run -d --name kelyos-p072-<uuid> -e POSTGRES_PASSWORD=<généré, jamais affiché>
   -p 127.0.0.1:<port libre>:5432 pgvector/pgvector:pg18` ;
2. attente du serveur (`pg_isready` par requête SQL bornée, pas par `sleep`) ;
3. `CREATE SCHEMA drizzle;` — le bookkeeping de Drizzle vit là, mesuré sur la live ;
4. `apply-all.mjs --target-url <locale>` → **27 APPLY**, puis **rejoué** → **27 SKIP** (SC-002) ;
5. empreinte de la base reconstruite ; empreinte de la base **live** (lecture seule) ; `--diff` ;
6. **branche D-8** : écart **0** → écrit tel quel. Écart **N** objets live non produits → restitution
   de leur DDL **depuis la base** dans des fichiers nommés, journal régénéré (`build-journal`),
   **second replay** jusqu'à écart 0 ou écart nommé (FR-017, SC-006) ;
7. `docker rm -f` et **compte de résidu** : conteneurs nommés **0**, volumes **0** (FR-007) ;
8. tout est archivé dans `log/v4-*.log`, l'URL locale n'y apparaît que par son port.

### 2.5 Réconciliation des 4 non-enregistrés et de l'orphelin (FR-005) — **acte engagé**

Sur la base **live**, la réconciliation ne **rejoue aucun DDL** : pour chacun des quatre fichiers,
vérification **nommée** que ses objets existent (`information_schema` / `pg_constraint`), puis
`INSERT` de la ligne de bookkeeping au hash **actuel** du fichier. L'orphelin `8f249588e08b…` est
**expliqué avant d'être touché** : identification du fichier qu'il a produit (le hash des versions
successives de `0021_mail_outbox.sql`, `git log -p`), cause de la dérive écrite, et **décision
conservatrice** — l'enregistrement live n'est pas effacé (principe VI : ce qui est écrit en base ne se
réécrit pas), la dérive devient une ligne du registre. Cette passe est le § 6.

### 2.6 Gardes vitest (FR-011, FR-012, FR-004)

`src/lib/db/migrations/journal.test.ts` :

- égalité d'ensemble **dans les deux sens** journal ↔ fichiers, liste d'exceptions **gelée** (un
  fichier ajouté sans entrée **échoue**, une entrée sans fichier **échoue**) — SC-003, rougeur
  **jouée** en retirant une entrée, pas décrite ;
- `idx` strictement croissant, `tag` = nom du fichier, `when` **daté depuis une source nommée**
  (base ou dépôt), aucun `when` inventé ;
- reproductibilité : `build-journal --check` sur l'état du dépôt → **0 écart**.

`src/lib/db/migrations/apply-all-plan.test.ts` :

- le **plan** de `apply-all` sur un jeu de hashes simulé (aucune base) : déjà-enregistré → `SKIP`,
  absent → `APPLY`, ordre = ordre du journal, `--dry-run` n'émet **aucun** appel d'écriture (FR-012) ;
- idempotence **logique** : même entrée deux fois → second passage ne produit que des `SKIP` (FR-004).

### 2.7 Porte de déploiement : retirer le mensonge, prouver l'artefact (FR-009, FR-010, FR-008)

- **suppression** de `.github/workflows/deploy-pages.yml` (D-7). Le motif est la mesure :
  `scripts/build-static.sh` retire `src/app/api` du build, donc l'artefact publié ne contient **pas**
  les routes que `specs/046` viennent de gouverner. `scripts/build-static.sh` et le mode
  `STATIC_EXPORT` **restent** (ils servent une démo statique hors dépôt) : ce qui disparaît est la
  **porte** qui prétendait déployer le produit. La décision est écrite au registre, pas seulement dans
  un message de commit.
- **`ci.yml`** gagne un job `reconstruct` : service `pgvector/pgvector:pg18`, `node
  scripts/build-journal.mjs --check`, `node scripts/apply-all.mjs --target-url <service>`, puis
  l'empreinte de la base reconduite et sa **propre** cohérence (le job ne compare **pas** à Neon : la
  base d'un locataire n'a rien à faire dans un CI public — FR-014 ; la comparaison avec la live est
  l'épreuve **locale** § 2.4, et le job le dit en clair).
- **`e2e/prod-serve-smoke.spec.ts`** : après `next build` **nu**, `next start` sur `:3877`, suite
  jouée avec `E2E_BASE_URL=http://127.0.0.1:3877` (le config réutilise le serveur déjà à l'écoute,
  `reuseExistingServer: true`, sans modification). La jambe asserte ce que le dépôt n'a **jamais**
  asserté : que l'**artefact de production** sert l'application **et** répond sur `/api/session`
  (statut **200** avec la projection assainie de P013 — donc les routes existent), alors que sur un
  export statique ces mêmes voies n'existeraient pas.

## 3. Preuves exigées (aucune case cochée sur intention)

| Ce qu'on promet | Comment c'est joué | Log nommé |
|---|---|---|
| Journal complet et dérivé | `build-journal.mjs` puis `--check` ; garde vitest | `log/v4-build-journal.log`, `log/v4-journal-check.log` |
| Reconstruction depuis rien | replay des **27** fichiers sur conteneur vierge | `log/v4-reconstruct-blank.log` |
| Idempotence | 2ᵉ passage → **27 SKIP**, `EXIT 0` | même log, section 3 |
| Zéro dérive (ou écart nommé) | empreinte live vs empreinte reconstruite, `--diff` | `log/v4-fingerprint-diff.log` |
| Réconciliation live | vérification nommée des 4 effets puis 4 `INSERT`, orphelin **expliqué** | `log/v4-reconcile-live.log` |
| Résidu 0 | `docker rm -f` + comptage conteneurs/volumes nommés | `log/v4-reconstruct-blank.log` (dernière ligne) |
| Porte de déploiement vraie | `next build` `EXIT 0` + `next start` + smoke navigateur | `log/v4-gate-build.log`, `log/v4-e2e-prod-smoke.log` |
| CI | job `reconstruct` écrit **et** son script joué en local, dit comme tel | `log/v4-ci-job.log` (diff du workflow + sortie locale du même script) |
| Non-régression | les 9 portes du 03/11 rejouées | `log/v4-gate-*.log` |

## 4. Phases

| Phase | Quoi | Tâches |
|---|---|---|
| P0 | Cadrage, mesures, admission | T001–T004 |
| P1 | Journal dérivé + garde (rougeur jouée) | T005–T010 |
| P2 | `apply-all.mjs` (dry-run, plan, idempotence, garde-fou live) | T011–T015 |
| P3 | Empreinte + épreuve de reconstruction sur conteneur vierge | T016–T020 |
| P4 | Réconciliation live (acte engagé) + branche D-8 | T021–T022 |
| P5 | Porte de déploiement : Pages retiré, CI, smoke sur build servi | T023–T026 |
| P6 | Portes agrégées et clôture des deux registres | T027–T029 |

## 5. Ce que ce plan ne fait PAS (scope guard)

Aucune **nouvelle** migration de domaine ; aucune retouche du DDL des 27 fichiers (sauf, si et seulement
si la branche D-8 se déclare, l'ajout de fichiers de **restitution** issus de la mesure) ; **aucun
snapshot** fabriqué (D-2) ; aucune suppression d'un enregistrement `__drizzle_migrations` existant ;
aucune donnée de locataire lue, déplacée ou copiée ; la base vierge est **jetée** à la fin de chaque
passage ; `drizzle-kit generate` n'est pas remis en service ; `scripts/build-static.sh` et le mode
`STATIC_EXPORT` restent en place ; **pas de `npm install`** ; **aucun commit, aucun push** (principe VII
/ G12) ; aucune valeur de `.env.local` affichée ; aucune garde affaiblie pour rendre une porte verte.

## 6. Point d'engagement (écrit **avant** l'acte, pas après coup)

**L'acte** : écrire **dans la base Neon de l'atelier** — les 4 lignes de bookkeeping de la réconciliation
(§ 2.5) et, si la branche D-8 se déclare, les restitutions associées. Tout le reste (journal, scripts,
gardes, conteneur, CI, smoke) s'écrit et se joue **sans** toucher à la live.

**Garde jouée rouge avant** : le garde-fou `--confirm-live` de T012 est écrit, puis **joué en échec**
(la commande sans le flag contre l'URL de l'atelier doit refuser **avant** de se connecter, et sa
rougeur est archivée) — sinon le garde-fou n'est pas une preuve, c'est une intention.

**Confirmation** : la passe T021 sur Neon est jouée **après** la reconstruction vierge verte (T016–T020)
et **après** une confirmation explicite du propriétaire, consignée dans `tasks.md` avec sa date, comme
pour `apply-0030.mjs` le 03/11.

**Sortie de secours** : la réconciliation est **additive** (4 `INSERT` dans `drizzle.__drizzle_migrations`,
aucun DDL rejoué). Si un doute subsiste sur un effet non présent, le fichier est **dit** non réconcilié
et l'unité le porte au registre — jamais elle ne l'enterre avec un `INSERT` de complaisance.
