# Phase 1 Data Model — Registre de phases SDD

**Feature**: 001-migration-registre-des | **Date**: 2026-10-26
Modèle documentaire (aucune table DB) : entités et règles du fichier
`specs/REGISTRE.md`.

## Entité : EntréeDeRegistre (`P0nn`)

| Champ | Type | Règles |
|-------|------|--------|
| `id` | `P<nnn>-<slug>` | UNIQUE, stable à vie (FR-009) ; nnn séquentiel non réutilisable. |
| `titre` | texte libre | Résumé de l'unité de travail (≤ 120 caractères). |
| `alias` | liste | Identifiants historiques : `PHASE_4F`, `LOT 13`, id de track Conductor, nom de feature `specs/NNN-*`. Au moins l'id ou un alias doit exister. |
| `type` | enum | `phase-doc` \| `track` \| `lot` \| `feature-sdd`. |
| `statut` | enum VII | `PROVEN` \| `CONTRACT-PROVEN` \| `BLOCKED` \| `NOT_PROVEN` (FR-003). |
| `sources` | liste de chemins | ≥ 1 chemin/version commit vérifiable dans le dépôt (FR-002) ; chemins relatifs uniquement, jamais de secret. |
| `portes` | 5 cases | tsc / vitest / playwright / race-atomicity / build : `oui(date ou ref)` \| `non` \| `n/a` — remplissage obligatoire si statut PROVEN (FR-005, D4). |
| `feature` | chemin | `specs/NNN-.../` si unité ≥ 17 (règle FR-004) ; vide pour l'historique importé. |
| `notes` | texte libre | Divergences (ex. track ouverte vs code livré), limitations, renvois d'alias. |

## Entité : StatutVII (enum)

Uniquement les 4 valeurs de la constitution principe VII. Règle de
rétrogradation : si une `sources` citée devient introuvable lors d'une
vérification quickstart, l'entrée passe d'office à `NOT_PROVEN` avec note «
preuve introuvable » (edge case de la spec).

## Entité : LigneEquivalence (table FR-008)

`alias ↔ id-registre` — au plus une ligne par alias ; un même sujet
(persistance Neon, RAG DWWM…) peut relier plusieurs entrées sans les fusionner.

## Transitions de cycle de vie (phases 17+)

```text
À spécifier ──/speckit.specify──▶ Spécifié ──/speckit.plan──▶ Planifié
     ▲                                │(clarify)              │/speckit.tasks
     │                                ▼                       ▼
  BLOCKED ◀──porte manquante─── En cours ◀──/speckit.implement── Tâches définies
                                │
                                └──5 portes vertes──▶ Livré (statut VII attesté)
```

- Toute transition s'accompagne de la mise à jour des champs `portes`/`statut`.
- `Livré` exige FR-005 (portes renseignées) ; sinon `NOT_PROVEN`.
- Une régression prouvée sur un LOT antérieur rétrograde l'entrée concernée
  et ouvre une note (principe VI).

## Validations (du modèle)

- V1 : unicité de `id` et de chaque alias dans tout le fichier.
- V2 : `statut` ∈ échelle VII (aucune valeur hors enum, y compris « Terminée »,
  « Done », etc. — celles-ci vivent dans `notes`).
- V3 : `sources` non vide et chaque chemin résolvable (`git ls-files` ou
  `git cat-file` pour un commit).
- V4 : `statut = PROVEN` ⇒ au moins une porte documentée avec preuve nommée.
- V5 : une entrée `type = feature-sdd` ⇒ champ `feature` non vide (FR-004).
- V6 : registre dans `specs/` uniquement (FR-007) ; `archive/conductor/` jamais
  cité comme destination d'écriture (FR-006).
