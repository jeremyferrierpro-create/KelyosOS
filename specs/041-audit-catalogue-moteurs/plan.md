# Plan — `specs/041` (C-120 / P065 / D-FK-07)

**Découpé le 03/11/2026** (mode rapide, plan d'implémentation ratifié 02/11, Vague 2).

## 1. Forme de la preuve

Une unité de catalogue se prouve par **trois mesures**, pas par un paragraphe :
1. la **sonde** (`log/v5-probe-catalogue.mjs`) — population, statuts, allégations de committment et ce
   que `git` en dit ;
2. la **garde** (`limitation-freshness.test.ts`) — **rougeur jouée** avant correction, verdeur après ;
3. l'**audit existant rejoué** (`scripts/audit-catalogue-evidence.ts`) — les dénominateurs avant/après
   dans le même format, pour que la nouvelle entrée ne casse pas I1/I2/I3a/I3b.

## 2. Fichiers touchés

| Fichier | Nature |
|---|---|
| `src/lib/catalogue/limitation-freshness.ts` | **nouveau, PUR** : `extractCommitClaims(engines)` + `findStaleClaims(claims, trackedResolver)` |
| `src/lib/catalogue/limitation-freshness.test.ts` | **nouvelle garde** : 5 tests — 4 avec résolveur injecté, 1 avec **vrai** `git` sur `ENGINES` |
| `src/lib/catalogue/engines.ts` | 8 limitations réécrites (FR-001/002) + entrée `dev-delivery` (FR-006) |
| `src/lib/catalogue/catalogue.test.ts` · `src/app/api/runtime/catalogue/route.test.ts` | compte d'entrées **29 → 30** (mesuré, pas décrété) |
| `specs/041-audit-catalogue-moteurs/rapport-audit.md` | rapport **daté**, tableau par moteur + dénominateurs avant/après + limites |
| `specs/REGISTRE.md` · `specs/CHANTIERS.md` | clôture P065 / C-120, **D-FK-07 radié avec preuve**, totaux recalculés par la sonde |

## 3. Ordre (TDD, dans cet ordre et pas un autre)

1. sonde **avant** toute écriture (déjà jouée : `log/v5-probe-catalogue.log`) ;
2. module pur + sa garde, **et la rougeur jouée sur le catalogue tel qu'il est** (les 8 phrases fausses
   sont encore là → la garde doit rougir en les nommant) ;
3. correction des 8 limitations → verdeur ;
4. ajout de `dev-delivery` → mise à jour des deux compteurs → audit rejoué (0 violation) ;
5. rapport daté ;
6. portes agrégées ;
7. registres.

**Point d'engagement** : cet écrit ne comporte **aucune écriture en base, aucun déploiement, aucune
publication**. Les seules écrits sont des fichiers du dépôt et l'appel à `git` en **lecture seule**
(`ls-files`, `log`, `status`). Le push reste une décision distincte (principe VII, invariant 8).

## 4. Ce qui pourrait faire échouer, dit à l'avance

- La garde **peut** rougir sur une phrase correcte si le motif attrape une prose technique (ex.
  « la voie live exige DATABASE_URL ») : le périmètre est donc strictement limité aux **trois** marqueurs
  de committment, et le test de non-fausse-alerte le tient.
- `e2e/ux-startup-boot.spec.ts` attend « au moins 29 points de contrôle » : passer à 30 ne casse pas
  un `>=`. Vérifié en mesurant, pas en relisant.
- `runtime/catalogue/route.test.ts` écrit `29` en dur : c'est un **fait mesuré** devenu faux, pas une
  préférence. Il passe à 30 **après** l'ajout, et le log de la porte le montre.
