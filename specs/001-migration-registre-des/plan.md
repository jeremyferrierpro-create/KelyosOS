# Implementation Plan: Registre de phases SDD (phases 0→17 et suivantes)

**Branch**: `001-migration-registre-des` | **Date**: 2026-10-26 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-migration-registre-des/spec.md`

## Summary

Créer un **registre canonique des unités de travail** du projet (index
Markdown versionné `specs/REGISTRE.md`) couvrant tout l'historique
(documents KELYOS_PHASE_0_AUDIT → 4M, 3 tracks Conductor archivées, LOT 5→16)
et ouvrant l'emplacement phase 17, avec table d'équivalence des deux systèmes
de numérotation, statuts bornés à l'échelle de la constitution VII
(PROVEN/CONTRACT-PROVEN/BLOCKED/NOT_PROVEN) et artefacts sources vérifiables.
La chaîne SDD complète (spec→plan→tasks→implement) devient la règle pour 17+.
Approche : document + règles de validation vérifiables par commandes ; aucune
modification de code applicatif.

## Technical Context

**Language/Version**: Markdown (documents) + Node.js 20+ pour les commandes de
vérification ponctuelles (grep via `Select-String` PowerShell / `git ls-files`)

**Primary Dependencies**: Spec Kit 1.2.3 (templates et scripts `.specify/`),
git ; aucune dépendance npm nouvelle

**Storage**: Fichiers versionnés — `specs/REGISTRE.md` (registre), entrées
liées aux artefacts existants du dépôt (docs racine, `archive/conductor/`,
`drizzle/`, `e2e/`, tests)

**Testing**: Validation par commandes du quickstart (intégrité des liens,
audit d'échantillon, unicité des identifiants) ; portes de qualité du
principe V inchangées pour le reste du dépôt

**Target Platform**: Dépôt git `KelyosOS` (main), environnements Windows/PowerShell

**Project Type**: Gouvernance/documentation (registre de traçabilité)

**Performance Goals**: N/A (document statique) — exigence de lecture :
« où en est le projet » trouvable en 1 fichier (SC-001)

**Constraints**: `archive/conductor/` lecture seule (FR-006) ; aucune
migration de schéma ni table DB ; aucun secret chemin dans le registre ;
aucune entrée inventée (FR-003)

**Scale/Scope**: ~18–25 entrées de registre (16 phases documentées + 3 tracks
+ LOT 5→16 + emplacement 17) ; 1 fichier registre + 1 section AGENTS.md +
liens croisés

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Verdict | Justification |
|----------|---------|---------------|
| I. Atomicité des transitions | N/A | Aucune écriture d'état runtime ; transitions du registre = éditions documentaires revues. |
| II. Reprise conservatrice | N/A | Ne touche pas l'exécution de missions. |
| III. Isolation tenant | N/A | Document interne dépôt, aucune API multi-tenant. |
| IV. Exposition minimale | PASS | Le registre ne cite que des chemins du dépôt ; aucun secret, aucune donnée de session. |
| V. Test-first / 5 portes | PASS | Validation = quickstart reproductible ; les portes existantes restent vertes (aucun code modifié). |
| VI. Additif & préservation | PASS | Aucun changement aux acquis LOT 7–16 ; pas de dépendance nouvelle ; conductor archivé non modifié. |
| VII. Discipline git & statuts | PASS | Échelle de statuts imposée aux entrées importées ; commit/push sur demande explicite uniquement. |

**Gate initial : PASS — aucun viol, Complexity Tracking non requis.**

## Project Structure

### Documentation (this feature)

```text
specs/001-migration-registre-des/
├── plan.md              # Ce fichier
├── research.md          # Phase 0 — décisions (emplacement, format, statuts, mapping)
├── data-model.md        # Phase 1 — modèle de l'entrée de registre + transitions
├── quickstart.md        # Phase 1 — guide de validation/reproduction
├── checklists/
│   └── requirements.md  # (déjà complété, spec)
└── contracts/
    └── registre-format.md   # Contrat de format et règles de validation
```

### Livrables permanents (repo)

```text
specs/
├── REGISTRE.md          # ← livrable canonique (nouveau, FR-007)
└── 001-.../             # artefacts de cette feature
AGENTS.md                # + section « Registre des phases » (pointeur canonique, US3)
archive/conductor/       # INTACT (lecture seule, FR-006)
```

**Structure Decision**: le registre vit à `specs/REGISTRE.md` (décision D1 de
research.md) car il indexe les features `specs/NNN-*` et doit rester dans
l'espace Spec Kit (FR-007). Aucun code source nouveau : feature documentaire.

## Phase 0 → Phase 1 (exécutés)

- `research.md` : décisions D1–D6 (emplacement, numbering stable, format
  d'entrée, politique d'import des statuts, table d'équivalence PHASE↔LOT,
  outillage de validation sans dépendance).
- `data-model.md` : entité `EntréeDeRegistre`, enum `Statut`, transitions
  `À spécifier → Spécifié → Planifié → En cours → Livré` (+ rétrogradation
  `Preuve introuvable`), règles de validation FR-002/003/009.
- `contracts/registre-format.md` : contrat de schéma Markdown + 6 commandes
  de vérification.
- `quickstart.md` : scénarios de validation SC-001→004.

**Re-check Constitution après Phase 1 : PASS** (mêmes motifs ; le contrat
n'introduit ni secret ni exposition, le modèle impose l'échelle VII).

## Complexity Tracking

> Non requis — aucune violation de principe.

## Statut d'exécution (T021 — 2026-10-26)

**Lifecycle** : Livré — tâches T001→T021 exécutées via `/speckit.implement`.

- Registre produit : `specs/REGISTRE.md` — 32 entrées (P001→P032), Index et
  Équivalences cohérents, règle d'admission 17+ en tête.
- Quickstart : scénarios 1–6 verts (48/48 sources backtickées résolues par
  `git ls-files --error-unmatch` ; statuts ⊂ échelle VII ; 32 ids uniques ;
  pointeur AGENTS.md présent).
- Portes principe V : `tsc --noEmit` EXIT 0 ; vitest 355/355 (22 fichiers).
  Playwright non relancé (aucun code applicatif modifié — feature documentaire).
- T020 : `scripts/check-registre.mjs` NON créé (YAGNI — la vérification
  manuelle n'a révélé aucun oubli).
- Incident sans lien avec la feature, solder en Notes : la migration IDE
  Qoder a déplacé `.agent/skills/` → `.qoder/skills/` (26/10, jamais tracké
  par git), cassant `tools-specialized.test.ts` (T019). Résolution non
  destructive : jonction `.agent/skills` → `.qoder/skills` + ignore git ;
  aucun code modifié (principe VI).
