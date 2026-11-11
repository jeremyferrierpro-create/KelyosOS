# Implementation Plan: 047 · FK `ON DELETE SET NULL` qualifiées par colonne

**Feature**: [spec.md](./spec.md) · **Branch**: `047-fk-set-null-par-colonne` · **Created**: 2026-11-02
**Unité**: **P071** / chantier **C-101** / défaut **D-FK-01** · Admise au REGISTRE **avant** ce plan (FR-004)

## 1. Ce que le plan tient pour acquis (mesuré, pas supposé)

- Trois contraintes en défaut, **nommées** par la sonde lecture seule `scripts/probe-fk-setnull.mjs`
  (`log/v2-probe-fk-setnull.log`, `PROBE_EXIT=0`) : `prd_deliverables_artifact_fk`,
  `erp_documents_source_quote_fk`, `erp_document_attachments_artifact_fk`. **93** FK relues au total,
  **21** en `SET NULL`/`SET DEFAULT`, **18** correctes, **2** déjà qualifiées.
- La forme corrective **existe déjà dans ce dépôt et est déjà prouvée** : `0020` L121
  `ON DELETE SET NULL ("project_id")`, jouée par `scripts/apply-0020.mjs` étape (e) (liées 2,
  nullifiées 2, tenant intact 2). Le plan **reproduit un précédent**, il n'invente pas.
- Cluster mesuré : **PostgreSQL 18.6** (lu dans le commentaire de `0020` L116, sur le même cluster).
- Le prochain numéro de migration est **0030** (`0029` = dernière appliquée, lue dans `drizzle/`).

## 2. Architecture de la correction

Une **seule** migration additive de contrainte, une **seule** épreuve comportementale live, une
**garde double**. Aucun module applicatif nouveau : le défaut est **en base**, il se répare en base.

```
drizzle/0030_fk_set_null_columns.sql      -- DROP + ADD, trois contraintes, commentaires de motif
scripts/apply-0030.mjs                    -- hash, idempotence, application instruction par instruction,
                                            VÉRIFICATION par pg_get_constraintdef + ÉPREUVE de suppression
scripts/probe-fk-setnull.mjs              -- (déjà écrit) inventaire lecture seule, rejoué avant/après
src/lib/db/migrations/fk-set-null.test.ts -- garde n° 1 : lit les .sql, liste gelée, équivalence stricte
scripts/verify-fk-set-null-live.ts        -- preuve live rejouable (tenant éphémère, résidu compté)
src/lib/db/schema.ts                      -- vérité du modèle typé : commentaires + formes déclarées
```

### 2.1 La migration (`drizzle/0030_fk_set_null_columns.sql`)

Pour chacune des trois contraintes, la **paire** `DROP CONSTRAINT IF EXISTS` puis
`ADD CONSTRAINT … FOREIGN KEY (tenant_id, <col>) REFERENCES … ON DELETE SET NULL (<col>)`, avec, au
dessus de chaque paire, le **motif en une ligne** (forme non qualifiée → `23502` sur `tenant_id` →
suppression de la cible impossible) et la **ligne de la déclaration d'origine** (`0019` L84,
`0018` L83, `0025` L393). Le fichier commence par le bloc de commentaire qui **nomme la sonde** et
son log : une migration qu'on ne peut pas relier à sa mesure est une migration non justifiée.

Elle est **strictement additive au sens du principe VI** : aucune colonne ajoutée, retirée ni
retypée ; aucune ligne réécrite (le `DROP`/`ADD` d'une contrainte ne lit ni ne touche les données).
Elle ne touche **pas** aux **18** contraintes correctes — une correction qui élargit son empreinte
au-delà de sa mesure n'est pas une correction.

### 2.2 L'application et l'épreuve (`scripts/apply-0030.mjs`)

Même discipline que `apply-0026`/`apply-0028` (mesurées, pas copiées) :

1. **Journal** : hash du fichier, lookup dans `drizzle.__drizzle_migrations` → si présent :
   `SKIP — déjà enregistrée. hash=…` et **EXIT 0** (idempotence **prouvée par la 2ᵉ exécution**).
2. **État avant** : relecture `pg_constraint` + `pg_get_constraintdef` des trois contraintes → les
   **three** doivent être lues **non qualifiées** ; sinon le script **échoue en nommant** (il ne
   peut pas prouver une correction sur un état déjà corrigé).
3. **Épreuve AVANT** (c'est la partie que la sonde du 29/10 n'avait pas laissée) : dans un **tenant
   éphémère** créé par le script (décision D-3 — jamais l'atelier de démo), insérer
   cible + ligne fille liée, tenter `DELETE` de la cible, **attendre** `23502` et le **citer** avec
   son message. Un défaut qu'on ne reproduit pas avant de le réparer n'est pas réparé, c'est changé.
4. **Application** instruction par instruction (découpeur `--> statement-breakpoint`, blocs `DO $$`
   compris).
5. **Vérification structurelle** : `pg_get_constraintdef` relu **doit** contenir `SET NULL (<col>)`
   pour les trois, et le compte `SET NULL` multi-colonnes non qualifiées de la sonde doit passer
   de **3** à **0**.
6. **Épreuve APRÈS** : même scène, `DELETE` de la cible **réussit**, la ligne fille **existe
   encore**, son lien est **NULL**, son `tenant_id` est **identique** à la valeur relevée avant.
7. **Résidu** : le tenant éphémère et ses lignes sont supprimés ; le script **compte** le résidu
   (`count(*)` sur chaque table fille pour le tenant de preuve) et l'affiche — il doit être **0**,
   et c'est un **comptage**, pas une promesse.

### 2.3 La garde double (D-6)

- **Garde n° 1 — fichiers** (`src/lib/db/migrations/fk-set-null.test.ts`, vitest, **sans base**) :
  parse les `drizzle/*.sql` à la recherche de `FOREIGN KEY … (…)` à **plusieurs colonnes** avec
  `ON DELETE SET NULL` **non suivi** de `(` ; la **liste gelée** des tolérances est vide (et
  l'est restera), donc **une seule nouvelle** migration écrite à la main dans cette forme fait
  échouer le test. Égalité d'ensemble **dans les deux sens**, comme `routes-governance.test.ts`
  de `046` : une contrainte qui sort de la liste sans arbitrage échoue, une entrée ajoutée à la
  liste sans contrainte correspondante échoue aussi.
- **Garde n° 2 — base** (`scripts/probe-fk-setnull.mjs`, rejouée par la preuve live et archivée) :
  lit `pg_constraint`/`pg_attribute`/`pg_get_constraintdef` et rend le fossé **nommément**. Elle
  attrape ce qui a été **appliqué**, y compris par un tiers ; la garde n° 1 attrape ce qui est
  **écrit** ici. L'une ne remplace pas l'autre et `tasks.md` nomme les deux.

### 2.4 `src/lib/db/schema.ts`

Les trois FK déclarées en Drizzle (`…artifact_fk`, `…source_quote_fk`, `…attachments_artifact_fk`)
passent à `onDelete: "set null"` **accompagné du commentaire nommant la forme réelle en base** —
precedent exact : `schema.ts` L1833 pour `kernel_notifications_project_fk`, où `drizzle-orm` ne sait
**pas** exprimer `SET NULL (colonne)`. Le modèle typé ne doit **pas** prétendre une forme que la
base ne porte pas ; et il ne doit pas **taire** la nuance. La correction est donc : **commentaire
+ renvoi à `0030`**, pas un faux `onDelete` qualifié.

## 3. Preuves exigées (aucune case cochée sur intention)

| Niveau | Artefact | Ce qu'il doit rendre |
|---|---|---|
| Structurel fichier | `fk-set-null.test.ts` | tests passés, liste gelée **vide**, refus d'une forme non qualifiée injectée en fixture |
| Application | `apply-0030.mjs` | `APPLY_EXIT=0`, 2ᵉ exécution `SKIP` + `EXIT=0`, `23502` **observé avant** puis **absent après**, résidu **0 compté** |
| Inventaire | `probe-fk-setnull.mjs` | avant **3** en défaut (déjà archivé), après **0** — deux logs nommés |
| Live rejouable | `verify-fk-set-null-live.ts` | les trois scénarios de suppression, chacun avec lien NULL + tenant intact, `LIVE_EXIT=0`, résidu 0 |
| Non-régression | socle `vitest` **sans `--env-file`** | compte ≥ socle du 02/11 (**2826 passed / 22 skipped / 0 failed**), 0 échec |
| Non-régression | intégrations **avec `--env-file`** | **22 passed / 0 failed** |
| Non-régression | E2E Playwright | socle **86 passed / 0 failed** inchangé (l'unité ne touche **aucun** écran — FR Effet d'interface) |
| Portes | `tsc` · `eslint` · `next build` · `race-atomicity` · `audit-catalogue-evidence` | `EXIT 0` · **0 erreur** · `BUILD_EXIT=0` · **9/0** · **0 violation** |

## 4. Phases

- **P0** — Admission (faite : `spec.md`, checklist, ligne **P071** au REGISTRE, re-mesure en base).
- **P1** — Migration `0030` écrite + relue (forme qualifiée sur les trois, aucune autre touchée).
- **P2** — Garde n° 1 (test vitest sur les fichiers) **avant** l'application : la garde rouge sur
  l'état actuel est la **preuve** qu'elle voit le défaut.
- **P3** — `apply-0030.mjs` : idempotence, épreuve **avant**, application, vérification, épreuve
  **après**, résidu compté. **Application sur Neon live = acte engagé avec le propriétaire** (§ 6).
- **P4** — Preuve live rejouable `verify-fk-set-null-live.ts` + rejeu de la sonde (après).
- **P5** — `schema.ts` mis à la vérité + tests de non-régression des voies qui **suppriment**
  (`/api/artifacts`, ERP documents) : aucune ne change de contrat, le test l'atteste.
- **P6** — Portes agrégées (les cinq + E2E + intégrations), comptes comparés au socle du 02/11.
- **P7** — Clôture : cases `Done When` avec la preuve en face, **D-FK-01 radié** avec ce que la
  radiation ne prétend pas, C-101 → LIVRÉ‑PROUVÉ, totaux recalculés par la sonde, journal.

## 5. Ce que ce plan ne fait PAS (scope guard)

Pas de `RESTRICT`/`CASCADE` à la place (D-1) ; pas de refonte des **90** autres FK ; pas de
`SET DEFAULT` ; pas de retouche de `0018`/`0019`/`0025` (une migration appliquée ne se réécrit
pas — on ajoute `0030`) ; **aucune colonne nouvelle**, donc aucun backfill ; aucun écran, aucune
portée, aucune API modifiée ; aucun `npm install` ; **aucun commit, aucun push** sans demande
explicite (principe VII).

## 6. Point d'engagement (écrit avant, pas après coup)

Ce plan **demande une migration sur la base Neon de production du projet**. Les précédents
(`0026`, `0028`, `0029`) ont été appliqués sur décision du plan en vigueur. La correction est
**réversible sur sa forme** (ré-exécuter la paire inverse remettrait la forme non qualifiée) mais
**le DDL d'une contrainte n'est pas anodin** : `ADD CONSTRAINT` valide l'existant et peut verrouiller
les tables pendant la vérification. Le plan pose donc : écriture complète du fichier + du script +
de la garde **avant** application, et **confirmation du propriétaire** au moment du `apply-0030.mjs`
(P3), avec le texte exact de la commande.
