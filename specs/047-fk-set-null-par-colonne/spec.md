# Feature Specification: Les trois clés `ON DELETE SET NULL` composites cessent de casser la suppression promise

**Feature Branch**: `047-fk-set-null-par-colonne`

**Created**: 2026-11-02

**Status**: Draft

**Input**: User description: « Exécution du plan par vagues ratifié le 02/11/2026 — Vague 1 :
`specs/046` (C-102, fait), puis **`specs/047` / C-101 / D-FK-01** : deux clés étrangères
composites `ON DELETE SET NULL` **non qualifiées** font **échouer** une suppression que le dépôt
promet (nettoyer un artefact ne doit pas être bloqué par un livrable ; supprimer un devis ne doit
pas être bloqué par la facture qui en dérive). »

## État des lieux mesuré (2026-11-02, base Neon réelle, **sonde lecture seule**)

Sonde `scripts/probe-fk-setnull.mjs` — aucun `INSERT`, aucun `UPDATE`, aucun `DELETE`, aucun DDL ;
sortie archivée `log/v2-probe-fk-setnull.log`, `PROBE_EXIT=0`. Elle relit `pg_constraint` joint à
`pg_attribute` (nullabilité **réelle**, pas celle écrite dans un fichier) et `pg_get_constraintdef`
(la forme **réellement** stockée), puis classe chaque contrainte.

| Mesure | Valeur |
|---|---|
| Clés étrangères du schéma `public` | **93** |
| — dont action `SET NULL` ou `SET DEFAULT` | **21** |
| — dont **SET NULL non qualifié à plusieurs colonnes** | **3** |
| — dont **une colonne locale `NOT NULL`** (donc **cassée à l'exécution**) | **3** |
| — dont SET NULL **déjà qualifié** (forme correcte) | **2** (`kernel_notifications_project_fk` → `(project_id)`, `kernel_mail_outbox_document_fk` → `(document_id)`) |

**Les trois contraintes en défaut, nommées** (déclaration d'origine → forme lue en base) :

| Contrainte | Table → cible | Colonnes locales | Déclaration | Effet mesuré |
|---|---|---|---|---|
| `prd_deliverables_artifact_fk` | `prd_deliverables` → `artifacts` | `tenant_id` (**NOT NULL**), `artifact_id` (nullable) | `drizzle/0019_production_governed.sql` **L84–85** `ON DELETE SET NULL` | suppression d'un **artefact** → `23502 null value in column "tenant_id"` |
| `erp_documents_source_quote_fk` | `erp_documents` → `erp_documents` | `tenant_id` (**NOT NULL**), `source_quote_id` (nullable) | `drizzle/0018_erp_governed.sql` **L83–84** `ON DELETE SET NULL` | suppression d'un **devis** → `23502` sur `erp_documents.tenant_id` |
| `erp_document_attachments_artifact_fk` | `erp_document_attachments` → `artifacts` | `tenant_id` (**NOT NULL**), `artifact_id` (nullable) | `drizzle/0025_en16931_full.sql` **L393–394** `ON DELETE SET NULL` | suppression d'un **artefact** attaché à un document → `23502` |

**Ce que cette mesure ajoute au défaut tel qu'il était écrit** : `D-FK-01` (29/10) nommait **deux**
contraintes. La relecture **intégrale** de `pg_constraint` — que le même défaut prescrivait
(« la liste complète doit être relue dans `pg_constraint`, pas supposée ») — en trouve **trois** :
`erp_document_attachments_artifact_fk`, posée le 31/10 par `0025`, porte la même forme et le même
défaut. Le périmètre de l'unité est donc **trois**, et il est **borné par la sonde**, pas par la
mémoire du registre.

**Le mécanisme est déjà prouvé ici, deux fois** :

- `drizzle/0020_notifications.sql` **L115–121** écrit le mécanisme **avant** de l'employer :
  l'action **non qualifiée** met NULL sur **toutes** les colonnes références, y compris le porteur
  du tenant (`NOT NULL`), et **fait échouer la suppression** ; le DDL, lui, est **accepté** — seule
  une suppression le révèle. C'est précisément pourquoi les portes structurelles d'`apply-0018` et
  `apply-0019` n'ont rien vu.
- `scripts/apply-0020.mjs` (étape (e)) **prouve la forme corrective** sur Neon : notifications
  liées **2**, liens nullifiés **2**, `tenant_id` intact **2**.

## Promesses contredites (ce que le dépôt affirme et que la base ne tient pas)

- `specs/019` (P054, Production) : « la preuve de livraison est une **référence** au stockage #25,
  pas une dépendance — nettoyer un artefact **n'efface pas** le travail livré » (FR-006 / US4.3).
- `specs/018` (P053, ERP) : « le devis d'origine est une **trace**, pas une **dépendance** ».
- `specs/027` (P062, e-facture) : les pièces jointes d'un document sont des **références** à
  l'artefact, pas une copie.

Les trois textes sont **contredits pour les lignes réellement liées** : tant que la contrainte est
non qualifiée, supprimer l'artefact ou le devis **échoue**, ou — si la suppression tentait quand
même — détruirait l'appartenance tenant de la ligne fille. Une **trace** qui bloque la suppression
de ce qu'elle trace n'est pas une trace, c'est une dépendance déguisée.

## User Stories

- **US-0 (P1)** — En tant qu'opérateur, je **supprime un artefact** (stockage #25) dont un livrable
  ou une pièce jointe se réclamait, et la suppression **réussit** : la ligne fille **survit**, son
  lien (`artifact_id`) est **NULL**, son `tenant_id` est **intact**.
- **US-1 (P1)** — Je **supprime un devis** dont une facture est dérivée : la facture **survit**, sa
  `source_quote_id` passe à **NULL**, son `tenant_id` est **intact**.
- **US-2 (P1)** — Un lien **NULL** n'est pas une ligne orpheline : la ligne fille reste **dans son
  tenant**, donc **aucune** lecture multi-tenant ne la voit jamais.
- **US-3 (P2)** — La correction est **jouée en base**, pas affirmée : une épreuve **rejouable**
  (script nommé, résidu compté à **0**) remplace la sonde temporaire du 29/10 qui avait été
  supprimée après mesure — c'est pour cela que `D-FK-01` restait ouvert.
- **US-4 (P2)** — Le **fossé ne se rouvre pas** : une **garde structurelle** relit `pg_constraint`
  et échoue si une contrainte `SET NULL` **multi-colonnes non qualifiée** apparaît dans le schéma,
  y compris une **future**.

## Scope

**Dans** : les **trois** contraintes nommées ci‑dessus ; leur forme en base (`ON DELETE SET NULL
(colonne)` pour la seule colonne facultative) ; le modèle typé `src/lib/db/schema.ts` aligné sur la
forme réelle ; une **migration additive de contrainte** ; le script d'application avec **épreuve
comportementale** ; la garde structurelle rejouable ; les tests de non‑régression.

**Hors** (dit, pas tu) : aucune **colonne** ajoutée, retirée ou modifiée ; aucune **ligne** de
donnée touchée ni reclassée ; pas de `ON DELETE SET DEFAULT` ; pas de refonte des autres **90** FK
(la sonde les a **toutes** lues, **21** sont en `SET NULL`/`SET DEFAULT`, **18** sont correctes) ;
pas de changement d'API, d'écran ou de portée ; `erp_documents` garde son gel à l'émission
(invariant 6) — la nullification d'un lien **ne réécrit pas** un document émis, elle **retire une
référence sortante**.

## Effet sur l'interface (invariant 11 du registre)

**Aucun écran n'est modifié, et c'est motivé, pas oublié** : ce que l'unité répare est une
**-capacité de suppression** en base. Les voies écran qui suppriment un artefact, un devis ou une
facture (`/api/artifacts`, `/api/erp/documents`) **gardent** leur contrat, leurs portées et leur
enveloppe ; seule la **colonne** visée par l'action de FK change. La capacité devient atteignable
**parce que la base l'accepte**, et la preuve en est **la suppression réellement jouée** en live
(US‑0/US‑1), pas une capture d'écran.

## Functional Requirements

- **FR-001** — `prd_deliverables_artifact_fk` est en base `FOREIGN KEY (tenant_id, artifact_id)
  REFERENCES artifacts(tenant_id, id) ON DELETE SET NULL (artifact_id)` — **`(artifact_id)` qualifié**.
- **FR-002** — `erp_documents_source_quote_fk` est en base `… ON DELETE SET NULL (source_quote_id)`.
- **FR-003** — `erp_document_attachments_artifact_fk` est en base `… ON DELETE SET NULL (artifact_id)`.
- **FR-004** — Après suppression de la **cible** (artefact ou devis) : la ligne fille **existe
  encore**, sa colonne de lien est **NULL**, et son `tenant_id` est **identique** à la valeur d'avant.
- **FR-005** — Aucune des trois contraintes n'est en base **non qualifiée** à la clôture : vérifié
  par relecture `pg_constraint` + `pg_get_constraintdef`, **pas** par la lecture d'un fichier `.sql`.
- **FR-006** — La correction passe par une **migration additive de contrainte** (`DROP CONSTRAINT`
  puis `ADD CONSTRAINT` qualifié) numérotée après `0029`, **idempotente** (une seconde exécution
  déclare `SKIP` et sort **0**), enregistrée dans `drizzle.__drizzle_migrations` par hash.
- **FR-007** — L'épreuve est **jouée en base réelle** (Neon), dans un **tenant éphémère** créé par
  le script, et le **résidu est compté à 0** à la sortie (règle des preuves du dépôt).
- **FR-008** — La **garde structurelle** (`scripts/probe-fk-setnull.mjs`, reprise en test vitest
  sur le **fichier de migration** et, en live, sur `pg_constraint`) **échoue** dès qu'une FK
  multi-colonnes `SET NULL` non qualifiée apparaît — **dans les deux sens** : une contrainte
  nouvelle qui sort de la liste gelée fait échouer, comme `routes-governance.test.ts` de `046`.
- **FR-009** — `src/lib/db/schema.ts` **dit la vérité** sur les trois FK : la forme déclarée doit
  correspondre à la forme en base, y compris par **commentaire explicite** là où `drizzle-orm` ne
  sait pas exprimer la forme qualifiée (précédent : `schema.ts` L1833 pour `notifications`).
- **FR-010** — Les **promesses** de `018`/`019`/`027` sont **soulignées au REGISTRE** comme tenues
  à la clôture : `D-FK-01` est **radié avec preuve**, rien n'est effacé.
- **FR-011** — **Aucune donnée** n'est lue, écrite ou déplacée hors du tenant éphémère de preuve ;
  le nombre de lignes des trois tables filles **du tenant de démo** est relevé **avant = après**.
- **FR-012** — **Aucune valeur de `.env.local`** n'est lue ni affichée (noms et longueurs seulement).
- **FR-013** — Les cinq portes agrégées restent vertes et les comptes sont comparés au socle du
  02/11 : `tsc` **EXIT 0**, `eslint` **0 erreur**, `vitest` socle **sans `--env-file`**
  (forme mesurée, `GUIDE-PREUVES` § 1.3), intégrations **22 passed** (avec injection), E2E **socle
  inchangé + celle de l'unité**, `race-atomicity` **9/0**, `audit-catalogue-evidence` **0 violation**.
- **FR-014** — Si un test échoue, **la garde n'est pas affaiblie** pour le rendre vert ; on consigne
  le compte réel et sa cause (principe de `046`/FR-018).

## Success Criteria

- **SC-001** — Les **trois** suppressions (artefact → livrable, artefact → pièce jointe, devis →
  facture dérivée) **réussissent** en base réelle, avec lien NULL et `tenant_id` intact.
- **SC-002** — La sonde rejouée après correction rend **0** contrainte en défaut (contre **3**
  mesurées le 02/11, `log/v2-probe-fk-setnull.log`).
- **SC-003** — `apply-0030.mjs` sort **EXIT 0** au premier passage, **EXIT 0** avec `SKIP` au
  second, et la **23502** est **observed then gone** : le script montre la forme **avant** (erreur
  reproduite sur le tenant de preuve) et son **absence après**.
- **SC-004** — Résidu **0** : le tenant de preuve et ses lignes n'existent plus à la sortie.
- **SC-005** — Les portes de FR-013 sont vertes **avec la commande exacte et son code de sortie**
  (une affirmation qui ne nomme pas sa commande n'est pas une preuve — leçon consignée 31/10).

## Decisions

- **D-1** — Correction **par la forme qualifiée** `SET NULL (colonne)`, pas par `RESTRICT` ni par
  `CASCADE` : les trois liens sont des **traces**, le texte des unités `018`/`019`/`027` le dit,
  et `0020`/`0021` ont déjà retenu cette forme (précédent **prouvé**, pas argumenté).
- **D-2** — `DROP CONSTRAINT` + `ADD CONSTRAINT` dans la **même migration**, exécutés **instruction
  par instruction** (découpeur des `apply-*`), avec **vérification par relecture** du
  `pg_get_constraintdef` — la présence du texte dans le fichier ne compte pas.
- **D-3** — L'épreuve de **suppression réelle** est jouée dans un **tenant éphémère** créé par le
  script : le dépôt contient des lignes de démo réelles, et une preuve qui **modifie** l'atelier de
  démonstration n'est pas une preuve, c'est un effet de bord.
- **D-4** — **Pas** de `ON DELETE SET NULL` sur une FK **mono-colonne** : la forme non qualifiée y
  est correcte (aucune colonne `NOT NULL` porteuse du tenant) ; la sonde le **démontre** en
  distinguant les **18** correctes des **3** en défaut — la garde ne crie donc pas sur tout.
- **D-5** — La **numérotation** suit l'ordre d'arrivée : `0030` (`0029` est la dernière appliquée,
  lue dans `drizzle/` et au journal).
- **D-6** — La **garde structurelle** est **double** : un **test vitest** qui lit les fichiers de
  `drizzle/*.sql` (rapide, hors base, attrape une **nouvelle** migration écrite à la main) **et** la
  **sonde live** qui lit `pg_constraint` (attrape ce qui a été appliqué réellement). Les deux sont
  nommés dans `tasks.md` et l'un ne remplace pas l'autre.
- **D-7** — `D-FK-01` est **radié** à la clôture **avec la liste des trois**, et la radiation écrit
  **ce qu'elle ne prétend pas** : seules les **trois** suppressions du périmètre sont jouées
  **comportementalement** ; les **18** FK `SET NULL` correctes sont vérifiées **structurellement**
  (forme lue + nullabilité réelle), pas en supprimant leurs cibles. La sonde classe par
  **nullabilité lue dans `pg_attribute`**, donc une `SET NULL` non qualifiée qui toucherait une
  colonne `NOT NULL` **ailleurs** serait signalée — mais une FK mono-colonne dont la cible est
  `NOT NULL` n'existe pas en pratique (une FK vers une colonne non nullable n'a rien à nullifier),
  et ce n'est pas l'objet de cette unité.

## Done When

Voir la liste en fin de fichier `tasks.md` ; chaque case ne se coche **qu'avec sa mesure**.

## Environnement de preuve

Serveur de dev sur `:3777` (si un E2E est joué), base managée **Neon**, formes de commande du
`docs/GUIDE-PREUVES-KELYOS.md` — socle `vitest` **sans** `--env-file` (§ 1.3), scripts `verify-*`
**avec** (§ 1.2), `next build` **sans** (§ 1.3 bis).
