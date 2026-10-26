# Quickstart — Valider le registre de phases SDD

**Feature**: 001-migration-registre-des | **Date**: 2026-10-26
Guide de validation de bout en bout du livrable `specs/REGISTRE.md`.
Prérequis : dépôt cloné, git fonctionnel, PowerShell (ou grep équivalent).

## Préalables

- Constitution ratifiée : `.specify/memory/constitution.md` v1.0.0 (FAIT).
- Le registre `specs/REGISTRE.md` existe et suit le contrat
  [contracts/registre-format.md](./contracts/registre-format.md).
- Modèle et règles : [data-model.md](./data-model.md).

## Scénario 1 — Lecture « où en est le projet » (SC-001, US1)

1. Ouvrir `specs/REGISTRE.md`, section Index.
2. **Attendu** : ≥ 18 entrées (phases 0→16 + emplacement 17 « À spécifier »),
   chacune avec type et statut visibles ; aucune recherche dans un autre
   fichier nécessaire pour obtenir l'état global.

## Scénario 2 — Intégrité des sources (SC-002, US1, R3)

```powershell
# Pour chaque jeton de source entre backticks du registre :
Select-String -Path specs\REGISTRE.md -Pattern '`([^`]+)`' -AllMatches |
  ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value } |
  Sort-Object -Unique |
  ForEach-Object { if ($_ -match '^[0-9a-f]{7,40}$') { git cat-file -e $_ }
                    else { git ls-files --error-unmatch $_ } }
```

- **Attendu** : exit 0 sur tous les chemins/commits cités (0 source morte).
- **Audit d'échantillon** : choisir 5 entrées au hasard, ouvrir chaque source
  citée ; vérifier la cohérence titre↔contenu (mispelling d'historique = bug).

## Scénario 3 — Statuts conformes à l'échelle VII (FR-003, R2)

```powershell
Select-String -Path specs\REGISTRE.md -Pattern 'Statut \| (\S+)' |
  ForEach-Object { $_.Matches.Groups[1].Value } | Sort-Object -Unique
```

- **Attendu** : sous-ensemble exact de {PROVEN, CONTRACT-PROVEN, BLOCKED,
  NOT_PROVEN} ; toute autre valeur = violation du contrat.

## Scénario 4 — Unicité et numbering stable (FR-009, R1)

```powershell
(Select-String -Path specs\REGISTRE.md -Pattern '^### (P\d{3})' |
  ForEach-Object { $_.Matches.Groups[1].Value }) | Group-Object |
  Where-Object Count -gt 1
```

- **Attendu** : aucune sortie (zéro id dupliqué) ; vérification manuelle que
  commit/tâche passés n'ont jamais réécrit un id existant.

## Scénario 5 — Chaîne SDD pour 17+ (SC-003, US2, R5)

1. Vérifier l'entrée « phase 17 » : `Type: feature-sdd` interdit tant
   qu'aucun dossier `specs/NNN-…` n'existe ; l'emplacement historique doit
   porter `Statut: NOT_PROVEN` ou note « À spécifier ».
2. Quand la feature 17 sera créée : `git ls-files specs\002-*` non vide et
   `feature.json`/plan alignés avant `/speckit.tasks`.

## Scénario 6 — Source de vérité unique (SC-004, US3, R6/R7)

```powershell
# Aucune consigne active ne doit inviter à spécifier hors Spec Kit :
# 1) les docs de consignes ne mentionnent conductor que comme archive :
Select-String -Path AGENTS.md,CLAUDE.md,README.md -Pattern 'conductor'
# 2) le pointeur canonique existe bien :
Select-String -Path AGENTS.md -Pattern 'REGISTRE'
```

- **Attendu** : zéro invitation à écrire une spec dans `archive/conductor/`
  ou hors `specs/` ; AGENTS.md pointe explicitement vers
  `specs/REGISTRE.md` (Vérifier : `Select-String -Path AGENTS.md -Pattern 'REGISTRE'`
  → ≥ 1 résultat).

## Portes de qualité globales (principe V)

Aucun code modifié par cette feature, mais avant de qualifier le registre de
livré : `node node_modules/typescript/bin/tsc --noEmit` (0), `node
node_modules/vitest/vitest.mjs run` (355+), build inchangés — l'exécution des
355 tests reste la référence pour les entrées PROVEN importées.

## Résidu connu

- Automatisation `scripts/check-registre.mjs` : optionnelle, décidée en
  `/speckit.tasks` (D6).
- Divergences d'alias PHASE↔LOT à relire entrée par entrée lors du backfill.
