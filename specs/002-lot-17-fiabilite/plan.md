# Implementation Plan: LOT 17 — Fiabilité opérationnelle du moteur de missions

**Branch**: `002-lot-17-fiabilite` | **Date**: 2026-10-26 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-lot-17-fiabilite/spec.md`

## Summary

Centraliser les règles de transition d'états (mission / étape / verdict
d'outil) aujourd'hui réparties dans trois modules ; rendre les annulations
et timeouts à issue démontrée (coopératif vs non coopératif → état prudent
« issue incertaine », jamais de relance) ; appliquer réellement le timeout
au dispatch des outils et rendre impossible l'écrasement tardif d'un terminal ;
traiter explicitement les incohérences journal↔mission en réconciliation.
Tests unitaires + Playwright ciblés. Six portes de validation.

## Technical Context

**Language/Version**: TypeScript strict (Node 20+), Next.js 16 App Router

**Primary Dependencies**: existants — drizzle-orm, zod, vitest, playwright ;
**aucune dépendance nouvelle** (contrainte LOT 17)

**Storage**: Neon PostgreSQL via Drizzle (schéma inchangé — pas de migration :
la colonne `state` des étapes est une varchar sans contrainte CHECK, donc
`cancelled`/`uncertain` côté journal s'expriment sans DDL) ; memory fallback
préservé pour les tests de crash recovery

**Testing**: vitest (unitaires, registry isolée), playwright e2e (spécifiques
annulation/timeout/tardif), scripts existants `race-atomicity.mjs` et
`journal-crash-recovery.mjs`

**Target Platform**: Next.js persistent dev process (loopback), Windows/PowerShell

**Project Type**: Backend + tests (single app, module kernel)

**Performance Goals**: pas de métrique nouvelle ; les gardes ajoutés restent
O(1)/O(n étapes) et n'ajoutent pas de round-trip DB sur le chemin chaud

**Constraints**: préserver LOT 7→16 ; réutiliser `withTimeout`, transitions
atomiques `UPDATE...WHERE state IN...RETURNING`, `runGuarded/resolveAuth/
requireScope` ; aucune relance automatique ; isolation tenant SQL ; aucune
migration appliquée en production ; aucun commit/push

**Scale/Scope**: 5 modules kernel édités, 1 module kernel nouveau
(centralisation), 1 suite de tests unitaires nouvelle, 1 spec e2e nouvelle,
~3 scripts de validation étendus

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Verdict | Justification |
|----------|---------|---------------|
| I. Atomicité des transitions | PASS | Le LOT renforce ce principe : centralisation + gardes WHERE state IN étendus aux écritures de verdicts. |
| II. Reprise conservatrice | PASS | Issue incertaine = état prudent, jamais relancé ; réconciliation traite les incohérences sans redémarrer. |
| III. Isolation tenant | PASS | Toute écriture/lecture nouvelle garde la clause tenant_id SQL. |
| IV. Exposition minimale | PASS | Nouveaux codes d'erreur = machine code + message ≤300 chars, chemins redigés ; rien de raw. |
| V. Test-first / 5 portes | PASS | Tests ciblés d'abord (crash, tardif, non-coopératif, dépendances, incohérence) sur registres isolés préfixés ; portes existantes non régressées. |
| VI. Additif & préservation | PASS | Aucune dépendance nouvelle, aucune migration DDL, refactorings bornés aux fichiers kernel touchés ; les acquis 7→16 restent vérifiés par leurs tests. |
| VII. Discipline git & statuts | PASS | Aucun commit/push ; rapport en statuts VII uniquement, simulé vs réel distingué. |

**Gate initial : PASS — aucun viol.**

## Project Structure

### Documentation (this feature)

```text
specs/002-lot-17-fiabilite/
├── plan.md              # Ce fichier
├── research.md          # Décisions D1–D7
├── data-model.md        # Machine à états centralisée (missions, étapes, verdicts)
├── quickstart.md        # Scénarios de validation LOT 17
└── contracts/
    └── state-machine.md # Contrat API du module state-machine + invariants
```

### Code touché (repo)

```text
src/lib/kernel/
├── state-machine.ts         # NOUVEAU — transitions centralisées (missions+étapes+mapping), importé par les trois modules
├── orchestrator.ts          # EDIT — verdicts CANCELLED/UNCERTAIN, timeout par outil appliqué au dispatch, dépendances en cascade, terminal seulement si toutes étapes connues
├── orchestrated-store.ts    # EDIT — consomme state-machine.ts ; garde anti-écrasement tardif déjà présent préservé ; incohérences mission/journal consignées
├── step-journal.ts          # EDIT — état 'cancelled' distinct de 'blocked' ; écritures tardives refusées et comptées ; helper de détection d'incohérence
├── asyncutil.ts             # EDIT — withTimeout retourne la coopérativité observée (la promesse s'est-elle résolue après abort ?)
├── state-machine.test.ts    # NOUVEAU — transitions, gardes, mappings
├── lot17-reliability.test.ts# NOUVEAU — verdicts, non-coopératif, tardif, cascade, incohérence
e2e/
└── lot17-cancel-timeout.spec.ts # NOUVEAU — e2e annulation/timeout/incertitude sur ?sync=1 et async
scripts/
├── race-atomicity.mjs       # EDIT — + cas « résultat tardif après terminal » si needed
└── journal-crash-recovery.mjs # EDIT — + cas « issue incertaine non relancée » si needed
```

**Structure Decision**: un module `state-machine.ts` unique devient l'autorité
de transition ; `orchestrated-store.ts` (missions), `step-journal.ts` (étapes)
et `orchestrator.ts` (verdicts d'exécution) l'importent au lieu de dupliquer
leurs tables de transition. Aucun changement d'architecture : mêmes fichiers,
mêmes responsabilités, règles centralisées.

## Phase 0 → Phase 1 (research + design, exécutés inline)

- `research.md` : D1 centralisation ; D2 représentation de l'issue incertaine
  sans DDL ; D3 détection de coopérativité ; D4 timeout dispatch effectif ;
  D5 politique de réconciliation des incohérences ; D6 non-écrasement tardif ;
  D7 politique de tests (simulé vs réel).
- `data-model.md` : machine fusionnée (états mission, étape, verdict),
  transitions autorisées, mapping orchestrator→journal, invariants.
- `contracts/state-machine.md` : API exported + règles normatives SM1–SM7.
- `quickstart.md` : scénarios de validation V1–V7 avec commandes.

**Re-check Constitution après Phase 1 : PASS** (mêmes motifs ; le design
n'introduit ni dépendance, ni DDL, ni relance automatique).

## Complexity Tracking

> Non requis — aucune violation de principe.

## Traçabilité d'implémentation (exécutée — LOT 17 livré)

Règles SM → réalisation → preuve :

| Règle | Réalisation | Preuve (statut) |
|-------|-------------|-----------------|
| SM1 autorité unique | `state-machine.ts` importé par store/journal/orchestrator | tsc:0 + 15 tests `state-machine.rules.test.ts` (SIMULÉ) |
| SM2/S5 non-écrasement tardif | garde terminal + compteur `lateWritesRejected` | lot17 late-1/late-3 (SIMULÉ) + race T9 (Neon RÉEL) |
| SM3 mapping verdict→journal | `verdictToJournalState` (TIMED_OUT↦`uncertain`) | lot17 verdictToJournalState + e2e E3 (Neon RÉEL) |
| SM4 pas de relance | `reconcileIncoherentMissions` conservateur ; reclaim WHERE pending | lot17 reconcile + crash-recovery `s_unc` (Neon RÉEL) |
| SM6 FR-004 report complet | garde `incomplete_report` | lot17 incomplete_report (SIMULÉ) |
| SM7 timeout dispatch effectif | `dispatchMs = min(budget, tool.timeoutMs)` | lot17 it-3 (SIMULÉ) |
| §2 issues démontrées | `withTimeoutTracked` → DispatchOutcome | lot17 tracked-1..8 + it-1..4 (SIMULÉ) + e2e E1 (RÉEL) |
| §1 incohérences | `detectMissionJournalInconsistencies` (pur) | lot17 inconsist (SIMULÉ) |

**Écarts assumés** : test de module nommé `state-machine.rules.test.ts` (collision avec la
suite LOT 10 `state-machine.test.ts`) ; `cancellation.test.ts` A1/A6/B4 et `state-machine.test.ts`
A8 adaptés aux nouveaux états `CANCELLED`/garde FR-004 (comportement amélioré, tests non supprimés).

**Portes (T014), réelles** : tsc=0 · vitest=0 (395) · playwright=0 (24) · race-atomicity=0
(9/9, Neon) · journal-crash-recovery=0 (12/12, Neon) · next build=0. Aucun commit.
