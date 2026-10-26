# Tasks: Registre de phases SDD (phases 0→17 et suivantes)

**Input**: Design documents from `/specs/001-migration-registre-des/`

**Prerequisites**: plan.md, spec.md (user stories P1–P3), research.md (D1–D6), data-model.md, contracts/registre-format.md, quickstart.md

**Tests**: la spec n'exige pas de tests automatisés TDD ; la validation est
le protocole quickstart (6 scénarios) + règles R1–R8 du contrat. Ces
vérifications sont des tâches dédiées en fin de chaque histoire et en Polish.

**Organization**: tâches groupées par user story ; chaque histoire reste
indépendamment livrable après la phase Foundational.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallélisable (fichiers distincts, sans dépendance)
- **[Story]**: US1/US2/US3 (uniquement dans les phases d'histoires)

## Path Conventions

Feature documentaire : chemins réels du dépôt (`specs/`, `AGENTS.md`,
`archive/conductor/`). Aucun `src/` concerné.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: poser le conteneur du registre avant tout contenu

- [x] T001 Créer `specs/REGISTRE.md` avec la structure exacte du contrat (contracts/registre-format.md « Structure du fichier ») : titre + ligne de gouvernance (`<!-- source de vérité : specs/REGISTRE.md ; gouvernance : .specify/memory/constitution.md v1.0.0 -->`), sections vides `## Index`, `## Équivalences (FR-008)`, `## Entrées`
- [x] T002 [P] Consigner dans `specs/REGISTRE.md` la légende des statuts (échelle VII : PROVEN / CONTRACT-PROVEN / BLOCKED / NOT_PROVEN, « nuances en Notes ») sous la section Index — citation du data-model.md §StatutVII

**Checkpoint**: squelette conforme R1/R6 prêt.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: rassembler les faits vérifiables que T003+ ne devront PLUS
inventer (FR-002/FR-003 : chaque future entrée naît avec sa source)

**⚠️ CRITICAL**: aucune entrée d'histoire ne s'écrit tant que cette phase est incomplète

- [x] T003 Inventorier les documents de phase : `Get-ChildItem KELYOS_*.md` (16 fichiers : PHASE_0_AUDIT, 1, 2, 3_EXECUTION, 4, 4F–4M, 4_AUDIT, 4_DECISION, AUTH_DESIGN) → liste `chemin → titre H1 → date` collée en commentaires HTML temporaires en fin de `specs/REGISTRE.md` (sera supprimée à T016)
- [x] T004 [P] Inventorier les tracks Conductor depuis `archive/conductor/tracks.md` : les 3 entrées (core-engine-neon-launcher_20261023 [x], neon-persistence-full_20261023 [x], rag-dwwm-pgvector_20261023 [ ]) avec leurs `index.md` respectifs sous `archive/conductor/tracks/` → mêmes commentaires de travail
- [x] T005 [P] Consigner le faisceau de preuves LOT 7→16 dans les commentaires de travail : commits `ba77600` (LOT 7–16, 325 fichiers) et `675d1c8` (constitution) ; compteurs vérifiés en session — 355 tests vitest/22 fichiers, 20 E2E Playwright, race-atomicity 7/7, journal-crash-recovery 10/10, next build EXIT 0 ; fichiers de test nommés (`step-journal-lot16.test.ts`, `reliability.test.ts`, `orchestrated-integration.test.ts`, `e2e/journal-steps.spec.ts`)
- [x] T006 Repérer les alias croisés pour la table FR-008 : persistance Neon (track 2 ↔ PHASE docs ↔ LOT 8–10), DWWM/pgvector (track 3 ↔ commit `c5aef28` ↔ PHASE docs), launcher unifié (`kelyos.bat`, `scripts/launch.ts`, commit `a905d22` ↔ LOT de la track core-engine) → liste de mapping en commentaires

**Checkpoint**: base de faits prête — les histoires n'ont plus qu'à rédiger
des entrées à partir d'inventaires nommés.

---

## Phase 3: User Story 1 - Registre unifié de l'historique (Priority: P1) 🎯 MVP

**Goal**: ~25 entrées P001→P0nn couvrant phases 0→16, chacune avec alias,
type, statut VII et ≥1 source vérifiable (FR-001/002/003/008).

**Independent Test**: scénarios quickstart 1→4 exécutés sur le registre seul
(US1 est livrable sans US2/US3).

### Implementation for User Story 1

- [x] T007 [US1] Rédiger les entrées `phase-doc` P001→… dans `specs/REGISTRE.md` pour chacun des 16 documents inventoriés en T003 : `### P0nn — <titre>` + tableau champ/valeur ; **Statut: CONTRACT-PROVEN** (politique D4 : document présent, exécution non revécue) ; Sources = le chemin du doc ; Notes = portée en 1 phrase lue dans le doc
- [x] T008 [US1] Rédiger les 3 entrées `track` dans `specs/REGISTRE.md` (core-engine-neon-launcher, neon-persistence-full, rag-dwwm-pgvector) : statut des 2 cochées [x] = CONTRACT-PROVEN (sources `archive/conductor/tracks/*/index.md` + commits liés) ; rag-dwwm = **CONTRACT-PROVEN avec note de divergence obligatoire** : « track marquée ouverte dans l'archive ; code livré (commit `c5aef28`, `src/lib/dwwm/scanner.ts`) » (D4)
- [x] T009 [US1] Rédiger les entrées `lot` LOT 5→16 dans `specs/REGISTRE.md` : LOT 7→16 = **PROVEN** avec lignes `Portes` documentées (tsc:oui(0) vitest:oui(355) playwright:oui(20) atomicité:oui(7/7) build:oui(EXIT 0)) et Sources = commit `ba77600` + fichiers de test nommés (R4 exige preuve nommable) ; LOT 5–6 = NOT_PROVEN si aucune source git/doc nominative trouvée, Notes = « unité de session, preuve à relier »
- [x] T010 [US1] Remplir la table `## Équivalences (FR-008)` à partir des mappings T006 : un alias ↔ un id de registre, lignes multiples autorisées pour un même sujet, **aucune fusion d'entrées**
- [x] T011 [US1] Remplir la table `## Index` triée par id avec alias/type/statut/feature (— pour l'historique) — générer depuis les sections Entrées pour cohérence mécanique
- [x] T012 [US1] Exécuter quickstart §Scénario 1 (lecture unique ≥18 entrées) et §Scénario 2 (intégrité de toutes les sources backtickées via la boucle `git ls-files --error-unmatch`/`git cat-file -e`) ; corriger tout chemin mort en NOTES + rétrogradation NOT_PROVEN de l'entrée concernée (règle « preuve introuvable » du data-model)

**Checkpoint**: US1 fonctionnelle — « où en est le projet » se lit dans
`specs/REGISTRE.md` seul (SC-001/SC-002).

---

## Phase 4: User Story 2 - Standard pour la phase 17 et les suivantes (Priority: P2)

**Goal**: règle FR-004 inscrite et auto-découverte ; emplacement 17 ouvert.

**Independent Test**: quickstart §Scénario 5 sur l'entrée 17.

### Implementation for User Story 2

- [x] T013 [US2] Rédiger l'entrée `### P0<nn> — Phase 17 (à spécifier)` dans `specs/REGISTRE.md` : Type: lot, Statut: NOT_PROVEN, Notes « À spécifier via /speckit.specify avant tout plan/tâches (FR-004) » ; **aucun contenu anticipé** ; `feature: —` tant que `specs/002-*` n'existe pas (R5 : interdit de passer Type feature-sdd sans dossier réel)
- [x] T014 [US2] Insérer en tête de `specs/REGISTRE.md` (sous la ligne de gouvernance) un bloc « Règle d'admission 17+ » citant FR-004 et le cycle de vie du data-model (À spécifier→Spécifié→Planifié→En cours→Livré, rétrogradation BLOCKED si porte manquante)

**Checkpoint**: US2 — la porte d'entrée des futures phases est écrite.

---

## Phase 5: User Story 3 - Cohérence des références projet (Priority: P3)

**Goal**: pointeurs canoniques uniques (SC-004).

**Independent Test**: quickstart §Scénario 6.

### Implementation for User Story 3

- [x] T015 [US3] Ajouter dans `AGENTS.md` (section Spec Kit existante) la ligne : « Index canonique de l'état du projet : `specs/REGISTRE.md` — toute question « où en est le projet ? » se répond là » ; vérifier par `Select-String -Path AGENTS.md -Pattern 'REGISTRE'` → ≥1 résultat (R7 : ne diriger aucune écriture vers `archive/conductor/`)

**Checkpoint**: US3 — AGENTS.md, constitution et registre forment un circuit
fermé de références.

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T016 Supprimer les commentaires HTML de travail (inventaires T003–T006) du bas de `specs/REGISTRE.md` — le fichier final ne contient que Index + Équivalences + Entrées + règles d'admission
- [x] T017 Exécuter quickstart §Scénario 3 (statuts ∈ échelle VII exacte) et §Scénario 4 (unicité des Pnnn) sur le fichier final ; corriger les écarts
- [x] T018 [P] Audit d'échantillon SC-002 : tirer 5 entrées au hasard, ouvrir chaque Source, confirmer titre↔contenu (edge case « mispelling d'historique = bug »)
- [x] T019 [P] Vérifier que les portes globales restent vertes sans code modifié : `node node_modules/typescript/bin/tsc --noEmit` puis `node node_modules/vitest/vitest.mjs run` (attendu inchangés : 0 erreur, 355 tests)
- [x] T020 (Optionnelle, décidée en D6) Créer `scripts/check-registre.mjs` implémentant les scénarios 2–4 du quickstart si l'exécution manuelle T012/T017 a révélé des oublis ; sinon NE PAS créer (YAGNI)
- [x] T021 Mettre à jour la note de traçabilité dans `specs/001-migration-registre-des/plan.md` (case Lifecycle : Livré avec statuts) uniquement après T017–T019 verts — statut VII, pas d'auto-déclaration

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (P1 phase 1)** : aucune dépendance.
- **Foundational (phase 2)** : après Setup — BLOQUE T007+ (FR-002/003 : pas
  d'entrée sans fait vérifié).
- **US1 (P1)** : après Foundational.
- **US2 (P2)** : après US1 (l'entrée 17 suit la numérotation des backfills).
- **US3 (P3)** : après US2 (le pointeur AGENTS.md cite le registre complet).
- **Polish** : après les histoires retenues.

### Within Each User Story

- Entrées avant Index (T007–T010 → T011), rédaction avant vérification
  (T011 → T012).

### Parallel Opportunities

- T002/T003/T004/T005 (inventaires sur fichiers/distincts sujets) [P] ; T006
  vient APRÈS T003–T005 (il mappe leurs résultats).
- T018 et T019 en parallèle (fichiers distincts) [P].
- US1 interne : les trois familles d'entrées (T007 docs / T008 tracks / T009
  lots) touchent le MÊME fichier → **exécuter séquentiellement** (pas de [P]).

---

## Implementation Strategy

### MVP First (US1 seule)

1. Phase 1 (T001–T002) → Phase 2 (T003–T006) → Phase 3 (T007–T012).
2. **STOP & VALIDATE** : quickstart scénarios 1+4 verts = valeur livrée
   (historique intégralement traçable dans un fichier).
3. Option commit MVP (sur demande explicite, principe VII).

### Incremental Delivery

US2 (T013–T014) puis US3 (T015) puis Polish (T016–T021) ; chaque incrément
re-vérifie ses scénarios quickstart avant le suivant.

## Notes

- [P] = fichiers distincts, sans dépendance ; jamais deux tâches sur
  `specs/REGISTRE.md` en parallèle.
- Respect const des principes VI (additif, rien de régressé) et VII
  (commit/push uniquement sur demande explicite de l'opérateur).
- Éviter : entrées inventées, statuts hors échelle, alias sans id.
