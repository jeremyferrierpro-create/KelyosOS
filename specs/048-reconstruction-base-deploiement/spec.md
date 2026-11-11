# Feature Specification: Le dépôt peut reconstruire sa base — et la porte de déploiement dit la vérité sur ce qu'il déploie

**Feature Branch**: `048-reconstruction-base-deploiement`

**Created**: 2026-11-03

**Status**: Draft

**Input**: User description: « Exécution du plan par vagues ratifié le 02/11/2026 — Vague 1,
unité **P072** : `_journal.json` complet + `0005`–`0008` reconstitués depuis la base, un
`scripts/apply-all.mjs` ordonné, une CI qui joue `migrate` sur une base vierge, 6 étapes,
3 tests unitaires (ordre idempotent, hash journal, zéro dérive schéma), 1 smoke E2E sur build de
prod servi. **Relève `P029` (LOT 14, `BLOCKED` : porte de déploiement)**. Arbitrage ratifié
**G11** : « reconstituer l'état depuis `pg_get_constraintdef`/`information_schema` sur la base
vivante, **puis** journaliser » — et **G12** : un commit de consolidation local par vague, push
uniquement sur demande explicite. »

## État des lieux mesuré (2026-11-03, sonde **lecture seule** `log/v4-probe-journal.mjs`, `PROBE_EXIT=0`, log `log/v4-probe-journal.log`)

Trois questions différentes, trois mesures différentes. Les confondre est exactement le défaut que
cette unité ferme.

| # | Question | Mesure du 03/11 |
|---|---|---|
| 1 | Que **déclare** le dépôt ? | `drizzle/meta/_journal.json` : version **7**, dialecte `postgresql`, **5** entrées (`0000`–`0004`). Fichiers `.sql` présents : **27** (`0000`–`0004`, `0009`–`0030`) → **22** fichiers hors journal. |
| 2 | Qu'est-ce que la **base live** a enregistré ? | `drizzle.__drizzle_migrations` : **24** lignes. **1** enregistrement **orphelin** (hash `8f249588e08b…`, daté du 29/10) : aucun fichier du dépôt ne produit ce hash. **4** fichiers présents **non enregistrés** : `0009_executor_id`, `0010_mission_steps_journal`, `0012_real_auth_us1`, `0021_mail_outbox`. |
| 3 | Qu'est-ce que la base live **contient** ? | **45** tables `public` ; **45** tables créées par un `.sql` du dépôt ; **0** table en base que nul fichier ne produit ; **0** table produite par un fichier et absente de la base. **174** index publics, **614** contraintes publiques. Serveur **PostgreSQL 18.6** ; extensions `plpgsql`, `vector` ; schémas hors système : `drizzle`, `neon_auth`, `public`. |

**Sur `0005`–`0008`, la mesure dément deux histoires.** (a) Ils ne sont pas « perdus après coup » :
`git log --all --diff-filter=A -- drizzle/0005* … drizzle/0008*` ne rend **aucune** ligne — ces
fichiers n'ont **jamais** été committés. (b) Ils n'ont pas laissé d'objet orphelin : la comparaison
des **tables** (question 3) est à **zéro** écart dans les deux sens. Ce qui reste **réellement**
inconnu n'est donc pas « quelle table manque », mais **ce que ces index de migration contiennent de
colonnes, de contraintes et d'index** — une question que seule une comparaison d'**empreinte de
schéma complet** peut trancher, et que le dépôt n'a **jamais** jouée. Écrire « les migrations
0005–0008 sont reconstituables » sans cette épreuve serait la promesse de la question 3 avec les
preuves de la question 1.

**Pourquoi `drizzle-kit migrate` ne suffit pas, et c'est écrit dans le dépôt** : l'en-tête de
`scripts/apply-migrations.mjs` (23/10) consigne la mesure — « `drizzle-kit migrate` reliably executes
SQL against Neon here but exits **before writing** the `__drizzle_migrations` bookkeeping row ». Le
journal de la base n'est donc **pas** garanti par l'outil ; les 26 migrations suivantes ont été
appliquées par des scripts `apply-00NN.mjs` **un par un**, qui enregistrent le hash eux-mêmes. C'est
ce patron, pas un outil importé, qui doit devenir ordonné.

**Le dépôt ne peut pas non plus régénérer son histoire `drizzle-kit`** : `drizzle/meta/` ne porte que
**4** fichiers de snapshot (`0000`–`0003`) — même `0004`, qui **est** au journal, n'a pas le sien.
`drizzle-kit generate` à partir d'un journal complété mais sans snapshots produirait des migrations
**inventées** à partir de `schema.ts` **aujourd'hui** — c'est-à-dire une fausse histoire. L'unité est
donc interdite de fabriquer des snapshots (D-2).

**La porte de déploiement est mesurée incohérente, pas seulement « ambiguë »** (`P029`, BLOCKED,
source `.github/workflows/deploy-pages.yml`, finding du 26/10). Relecture du 03/11 :
`scripts/build-static.sh` **déplace `src/app/api` hors du dépôt** le temps du build
(`mv "$API_DIR" "$STASH"`, `trap restore EXIT`), parce qu'« un `output: export` ne peut pas contenir
de routes serveur » (`next.config` L10 : `output: "export"` sous `STATIC_EXPORT`). L'artefact publié
sur Pages est donc **un frontend sans aucun backend** : les routes gouvernées de `specs/046`, la
session, le cockpit, l'ERP n'y existent pas. Le workflow n'est pas « en attente de décision » : il
**publie autre chose que ce que le dépôt est**.

**Contraintes d'environnement mesurées le 03/11, avant de promettre une base vierge** : `psql` et
`pg_ctl` sont **absents** de ce shell ; le démon Docker était **arrêté** au moment du cadrage (démarré
avec l'accord du propriétaire pour cette unité, serveur **29.8.2** obtenu) ; `.env.local` ne porte
**aucune** clé d'API Neon (les seuls noms vus sont `NEON_S3_*`) — un branch Neon piloté depuis le
dépôt n'est donc **pas** une option. La base vierge est **locale** (conteneur
`pgvector/pgvector:pg18`, parce que `0001` et `0013` jouent `CREATE EXTENSION IF NOT EXISTS vector` —
mesuré — et que l'image Postgres standard ne l'embarque pas), et le **même** script est branché dans
la CI.

## Décisions de cadrage (ratifiées ici, pas à l'exécution)

| # | Décision | Motif mesuré |
|---|---|---|
| **D-1** | Le **fichier `.sql`** reste la source de vérité du **contenu** ; `_journal.json` ne devient que la source de l'**ordre**. | Les 27 fichiers sont suivis (26 commités + `0030` en `??`) et 24 d'entre eux correspondent à un enregistrement live par **hash**. Le journal n'a jamais porté le contenu. |
| **D-2** | **Aucun snapshot `drizzle/meta/NNNN_snapshot.json` n'est fabriqué.** | Il n'en existe que 4 ; en inventer 23 ferait de `drizzle-kit generate` une machine à réécrire l'histoire à partir de l'état présent. Un artefact qu'aucune mesure ne soutient n'entre pas dans le dépôt. |
| **D-3** | Le `when` de chaque entrée de journal est **daté depuis la base quand la base sait** (le `created_at` de l'enregistrement correspondant), et **depuis le dépôt sinon** (`git log` de la date d'ajout du fichier), la source étant écrite dans le journal lui-même. | 24 lignes live datées ; `0009`/`0010`/`0012`/`0021` n'ont pas d'enregistrement au hash du fichier — leur date d'ajout au dépôt est une mesure, une date inventée non. |
| **D-4** | `apply-all.mjs` **ne rejoue jamais** une instruction dont l'effet est déjà en base : il saute par hash **et**, pour un fichier non enregistré dont les objets existent, il **vérifie nommément** puis enregistre — jamais il n'applique deux fois. | La 2ᵉ exécution de `apply-0030.mjs` (03/11) a prouvé le patron : `SKIP — déjà enregistrée, AUCUNE instruction rejouée`. C'est ce patron qui devient ordonné. |
| **D-5** | L'épreuve de reconstruction se joue **en local sur conteneur vierge**, et la **CI rejoue le même script**. | `psql` absent, aucune clé API Neon, Docker disponible. Un job CI qui ne fait qu'**affirmer** ce que personne n'a joué est le défaut même de `P029`. |
| **D-6** | L'empreinte de schéma comparée porte sur **tables, colonnes (type, nullabilité, défaut), contraintes (`pg_get_constraintdef`), index** — pas sur les données. | Les données d'un locataire n'ont rien à faire dans une preuve de schéma ; l'isolation est déjà prouvée ailleurs (`specs/046`, `specs/047`). |
| **D-7** | `deploy-pages.yml` est **tranché** : supprimé, et la porte de déploiement devient « artefact de serveur + migrations rejouées sur base vierge », prouvée par `next build` **puis** `next start` servi et le smoke E2E. | Le workflow publie un frontend sans API (mesuré ci-dessus, `build-static.sh`). Le garder « en attendant » laisse une porte qui **ment** sur ce qu'elle déploie. |
| **D-8** | `0005`–`0008` ne sont **pas réinventés**. L'épreuve d'empreinte (FR-006) **dit** : si elle ne nomme **aucun** objet live non produit par un fichier du dépôt, ces numéros restent **dits absents** au journal et nulle part ailleurs ; si elle nomme des objets **sans fichier qui les crée**, leur DDL est **restitué depuis la base** (`information_schema`, `pg_get_constraintdef`) dans des fichiers nouveaux, journalisé, puis revérifié par un second replay. | Arbitrage ratifié **G11** : « reconstituer l'état **depuis la base vivante**, puis journaliser ». La source est la mesure, jamais la mémoire du registre — et le premier des deux cas est déjà **à moitié mesuré** : **0** table en écart. Ce que l'empreinte complète dira pour les colonnes, contraintes et index tranche, et l'unité écrit **lequel** des deux cas s'est produit. |

## Ce que cette unité interdit qu'on se raconte

- Que « la base est reconstruisible » parce que les tables correspondent. La question 3 du tableau est
  à **zéro écart sur les tables** et ne dit **rien** des colonnes, contraintes et index. La promesse de
  l'unité est l'**empreinte complète**, jouée sur une base vierge, sinon ce n'est pas une promesse.
- Que le journal « complet » vaut histoire `drizzle-kit` : sans snapshots, `generate` reste
  inutilisable et le dire serait vendre l'inverse de D-2.
- Que `drizzle-kit migrate` enregistre ce qu'il applique : le dépôt a mesuré le contraire le 23/10.
- Que la CI « va jouer » la reconstruction : un job écrit et non joué s'écrit **due**, pas **prouvée** ;
  la version jouée est le run local sur conteneur, avec son log nommé.
- Que `deploy-pages.yml` est une nuance : il **retire `src/app/api`** du build. Ce n'est pas une option
  de rendu, c'est un artefact qui ne contient pas le produit.

## Effet d'interface (invariant 11)

**Aucun écran nouveau, aucune donnée d'écran modifiée.** Le défaut est dans les artefacts de
construction (journal, scripts, workflow). Le seul effet **visible** que cette unité doit nommer est
que **l'artefact servi par `next start`** — celui que la porte de déploiement promet — devient
**prouvé** : le smoke E2E ouvre l'application réellement servie en production-like sur la base
reconstruite, et un échec d'ouverture est un échec de l'unité, pas de l'environnement. Le dépôt ne
gagne pas un écran : il gagne le droit de dire qu'il sait déployer ceux qui existent.

## User Stories (ce que l'opérateur peut obtenir, pas ce que le code fait)

- **US-0** — Un opérateur qui clone le dépôt et lance **une** commande peut obtenir une base
  **complète** à partir de rien, et voir la liste des fichiers appliqués dans l'ordre.
  Aujourd'hui : la commande n'existe pas ; l'histoire est portée par 19 scripts écrits un par un.
- **US-1** — Un opérateur qui demande « de quoi cette base est-elle faite ? » obtient une réponse
  **derivée** (journal + fichiers + enregistrements live comparés), pas reconstituée de mémoire.
- **US-2** — Un opérateur qui déploie peut dire **ce que l'artefact déployé contient** : aujourd'hui
  le workflow Pages en retire `src/app/api` (mesuré), donc la réponse est « un frontend sans
  backend » — et le registre l'ignore.
- **US-3** — Un opérateur qui rejoue la **même** commande sur une base déjà à jour ne casse rien :
  `SKIP` partout, code de sortie 0, et le compte des sauts est écrit.
- **US-4** — Un opérateur qui ajoute une migration **oublie** le journal : la garde est **rouge** et
  nomme le fichier. Le fossé de 22 fichiers ne peut pas se rouvrir par inattention.

## Requirements

### Fonctionnels

- **FR-001** — `drizzle/meta/_journal.json` porte **une entrée par fichier `.sql` présent** (27), avec
  `idx` croissant strict, `tag` égal au nom du fichier sans extension, `when` conforme à D-3.
- **FR-002** — L'ordre du journal **égale** l'ordre lexical des fichiers ; aucune entrée ne désigne un
  fichier absent, aucun fichier ne reste hors journal (sauf `0005`–`0008`, **nommés** comme absents dans
  une section de commentaire du journal, jamais comme entrée fantôme).
- **FR-003** — `scripts/apply-all.mjs` lit le journal, applique les fichiers **dans l'ordre**, un
  fichier = **une transaction**, et s'arrête au premier échec sans enregistrer la suite. URL cible en
  variable d'environnement ; **aucune** valeur affichée.
- **FR-004** — Idempotence **jouable** : même commande rejouée sur la même base → `SKIP` pour chaque
  fichier déjà enregistré, **0** instruction exécutée, code de sortie **0**.
- **FR-005** — Réconciliation des **4** fichiers non enregistrés et de l'**1** enregistrement orphelin,
  avec pour chacun : l'objet vérifié en base, le verdict (`effet présent → enregistré sans rejouer`,
  `effet absent → dit`), et pour l'orphelin le nom du fichier qu'il a produit et la cause mesurée de la
  dérive de hash.
- **FR-006** — Une base **vierge** (conteneur `pgvector/pgvector:pg18`) est créée par le dépôt, les 27
  fichiers y sont appliqués dans l'ordre du journal, puis son empreinte de schéma est comparée à celle
  de la base live (D-6) : l'écart est **zéro** ou **nommé objet par objet** dans le log.
- **FR-007** — La base vierge est **détruite** à la fin de l'épreuve et le résidu est compté
  (`0` conteneur, `0` volume) ; l'épreuve ne laisse rien qui serve de succès à une prochaine.
- **FR-008** — `.github/workflows/ci.yml` contient un job qui joue **le même script** de reconstruction
  sur une base vierge de service et échoue si l'écart de schéma n'est pas zéro ou nommé.
- **FR-009** — `deploy-pages.yml` est **retiré** du dépôt (D-7), et le retrait est justifié par la
  mesure de `build-static.sh` (l'artefact publié ne contient pas `src/app/api`), écrite dans le
  registre, pas seulement dans le message de commit.
- **FR-010** — Le smoke E2E joue `next build` **puis** `next start` (build **sans** `--env-file`,
  forme mesurée § 1.3 bis de `docs/GUIDE-PREUVES-KELYOS.md`) et ouvre l'application servie en
  navigateur ; la jambe asserte sur un rendu **réel** du serveur de production, pas sur le serveur de
  développement.
- **FR-011** — Une garde **vitest** structurelle tient le journal : égalité d'ensemble journal ↔
  fichiers **dans les deux sens**, `idx` strictement croissant, `tag` = nom de fichier, et SHA-256 de
  chaque fichier calculable. Liste d'exceptions **gelée** : un fichier ajouté sans entrée de journal
  **échoue**, une entrée sans fichier **échoue**.
- **FR-012** — Une garde **empêche la régression du patron** : `apply-all.mjs` en mode
  `--dry-run` ne doit émettre **aucun** appel d'écriture ; la garde lit le plan que le script produit
  et asserte le compte des fichiers à appliquer / à sauter.
- **FR-013** — Les portes du dépôt restent vertes **sans affaiblissement** : socle `vitest`,
  intégrations, `tsc`, `eslint`, `race-atomicity`, `audit-catalogue-evidence`, `next build`, suite E2E
  complète — chacune avec commande exacte, compte et code de sortie archivés.
- **FR-014** — Aucune **valeur** de `.env.local` n'est lue, affichée ou archivée ; noms et longueurs
  uniquement ; les identifiants de la base de test sont éphémères et le log ne porte pas de chaîne de
  connexion.
- **FR-015** — La base **live** de l'atelier (Neon) n'est **pas** mutée par cette unité sans
  confirmation explicite du propriétaire : les écritures en base visées par FR-005 y sont **un acte
  engagé**, annoncé, daté, et jouable sur la base vierge d'abord.
- **FR-016** — `P029` (LOT 14, `BLOCKED`) est **relevé** : soit radiation avec preuve (la porte est
  tranchée et jouée), soit statut maintenu avec **le motif mesuré restant** nommément. Le blocage
  hérité d'une « ambiguïté de modèle » ne se transmet pas comme une impression.
- **FR-017** — Branche de **restitution** (D-8) : si l'épreuve FR-006 nomme des objets live que
  **aucun** fichier ne produit, leur DDL est **restitué depuis la base** dans des fichiers de
  migration nommés, journalisé, puis **revérifié par un second replay** jusqu'à écart zéro ou écart
  résiduel **dit**. Si elle n'en nomme **aucun**, l'unité écrit cette mesure et n'invente rien. Dans
  les deux cas, le registre porte **lequel** des deux cas s'est produit, avec le compte.
- **FR-018** — Le journal complété est **dérivé** par un script (ordre, tags, dates mesurées) et
  **recalculable** : la garde FR-011 le reconstruit en mémoire et compare au fichier. Un journal tapé
  à la main est une affirmation ; un journal produit par la mesure est une preuve.

### Scénarios de bout en bout

- **SC-001** (reconstruction) : base vierge → `apply-all` → **27/27** appliqués → empreinte
  identique à la live → `0` écart → conteneur détruit, résidu compté.
- **SC-002** (idempotence) : même commande rejouée sur la base déjà appliquée → **27** `SKIP`,
  **0** instruction exécutée, `APPLY_ALL_EXIT=0`.
- **SC-003** (dérive découverte) : un fichier `.sql` ajouté sans entrée de journal → la garde FR-011
  **rouge** nomme le fichier ; remise en ordre → **verte**. La rougeur est **jouée**, pas décrite.
- **SC-004** (réconciliation) : les 4 fichiers non enregistrés et l'orphelin sont rendus dans un log
  avec, pour chacun, l'objet vérifié et le verdict — et le compte final `enregistrements = fichiers` ou
  l'écart **nommé**.
- **SC-005** (porte de déploiement) : `next build` `EXIT=0`, `next start` servi, smoke E2E **vert**
  dans le navigateur sur l'artefact de production ; le job CI écrit **cite** le script joué en local,
  il ne se substitue pas à lui.
- **SC-006** (branche de restitution, D-8/FR-017) : l'écart d'empreinte est **résolu dans un sens ou
  dans l'autre par la mesure** — soit « **0** objet non produit, rien restitué », soit « **N** objets
  restitués depuis la base en fichiers journalisés, second replay à écart **0** ou écart nommé ». Le
  registre écrit le compte et le cas, jamais les deux à la fois.

## Done When

Les critères sont mesurés un par un dans `tasks.md` (§ « Done When ») : SC-001 → SC-006, plus
FR-013 (portes vertes, commandes et codes de sortie archivés), FR-016 (`P029` relevé avec preuve ou
motif mesuré), et le journal des deux registres tenu par la sonde de totaux (`node log/v0-totaux.mjs`) —
pas recopié à la main.

## Hors périmètre (écrit pour ne pas être franchi par accident)

Aucune **nouvelle** migration de domaine ; aucun DDL modifiant les 27 fichiers existants ; **aucune**
réécriture de l'histoire `drizzle-kit` ni fabrication de snapshots (D-2) ; **aucune** réinvention du
contenu de `0005`–`0008` (D-8) ; aucune donnée de locataire lue ou déplacée ; aucun écran, aucune
portée, aucune route d'API nouvelle ; pas de `npm install` ; **aucun commit, aucun push** sans demande
explicite du propriétaire (principe VII / arbitrage G12) ; le chantier **C-114** (« atelier
déploiement », `specs/035`) ne s'ouvre qu'**après** cette unité et n'est pas traité ici.
