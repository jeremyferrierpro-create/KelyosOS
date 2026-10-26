# Feature Specification: Registre de phases SDD — import des phases 0 à 17 et suivantes

**Feature Branch**: `001-migration-registre-des`

**Created**: 2026-10-26

**Status**: Draft

**Input**: User description: "la phase 0 à 17 et les suivantes" — migrer tout
l'historique des unités de travail du projet (phases/LOT 0 → 16) dans Spec Kit
et instaurer la règle canonique pour la phase 17 et toutes les suivantes.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Registre unifié de l'historique (Priority: P1)

En tant qu'opérateur du projet, je consulte un seul index qui recense toutes
les unités de travail passées (documents KELYOS_PHASE_0 → 4M, pistes
Conductor archivées, lots LOT 5 → 16), chacune reliée à ses artefacts sources
vérifiables dans le dépôt et à un statut de résultat conforme à la
constitution.

**Why this priority**: sans registre, la source de vérité reste dispersée entre
docs racine, archive/conductor et historique de conversation — c'est exactement
la double source de vérité que la migration Spec Kit doit éliminer.

**Independent Test**: ouvrir le registre et vérifier que chaque unité déclarée
existe : pour chaque ligne, l'artefact source pointé est trouvé dans le dépôt
(fichier, migration SQL, test ou commit nommé). Délivre de la valeur même sans
aucune autre évolution.

**Acceptance Scenarios**:

1. **Given** le dépôt dans son état actuel, **When** je consulte le registre,
   **Then** toute unité de travail antérieure apparaît avec identifiant
   unique, titre, artefact(s) source(s) et statut de résultat.
2. **Given** une unité dont aucune preuve vérifiable n'existe, **When** elle
   est importée au registre, **Then** son statut est NOT_PROVEN ou BLOCKED —
   jamais PROVEN sans preuve nommable.
3. **Given** le registre, **When** je cherche « où en est le projet »,
   **Then** je le déterminé sans ouvrir archive/conductor ni les docs phase
   un par un.

---

### User Story 2 - Standard pour la phase 17 et les suivantes (Priority: P2)

En tant qu'opérateur, toute nouvelle unité de travail à partir de la phase 17
est créée comme feature Spec Kit (spec → plan → tasks → implement) puis
enregistrée dans le registre avec son état d'avancement.

**Why this priority**: c'est la règle de continuité — sans elle, de nouveaux
LOTS hors SDD réintroduiraient la double source de vérité.

**Independent Test**: simuler l'enregistrement d'une future phase : vérifier
que le flux exige une feature Spec Kit avant toute implémentation, et qu'une
tentative d'enregistrer une phase sans spec est refusée (règle documentée).

**Acceptance Scenarios**:

1. **Given** aucune feature pour la phase 17, **When** l'opérateur déclare la
   phase 17, **Then** elle reçoit une entrée de registre liée à un dossier
   `specs/NNN-...` créé par `/speckit.specify`.
2. **Given** une phase livrée, **When** sa dernière porte de qualité passe,
   **Then** l'entrée de registre passe à « livrée » avec les statuts probants
   de ses critères.

---

### User Story 3 - Cohérence des références projet (Priority: P3)

En tant qu'agent de développement, je trouve dans AGENTS.md et la constitution
le pointeur vers le registre, et dans archive/conductor le pointeur de
non-retour ; aucune autre destination de spécification n'est proposée.

**Why this priority**: les garde-fous documentés rendent la règle auto-appliquée
et protègent contre les futures dérives de numbering.

**Independent Test**: recherche textuelle dans le dépôt des consignes de
spécification : toutes pointent vers Spec Kit + registre ; aucune n'invite à
écrire une spec dans conductor/ ou ailleurs.

**Acceptance Scenarios**:

1. **Given** AGENTS.md, **When** je lis la section specification, **Then** le
   registre y est désigné comme index canonique de l'état du projet.

### Edge Cases

- Unité historique sans artefact vérifiable (mémoire de conversation seule) →
  statut NOT_PROVEN, référence à la source documentaire la plus proche, sans
  réécriture du passé.
- Double systéme de numbering (KELYOS_PHASE_4F…4M vs LOT 7…16) → le registre
  fournit une table d'équivalence explicite ; aucun identifiant n'est inventé.
- Phase 17 non encore décrite → le registre ouvre un emplacement « à spécifier »
  (pas de contenu anticipé).
- Conflit futur entre un document de phase importé et la constitution →
  la constitution prime (Governance) ; le registre signale le conflit au lieu
  de modifier l'archive.
- Artefact source déplacé ou supprimé plus tard → l'entrée devient « preuve
  introuvable » lors du prochain contrôle de cohérence, statut rétrogradé.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le registre MUST indexer toutes les unités de travail passées du
  projet (documents de phase 0 → 4M, pistes Conductor archivées, lots LOT 5 →
  16) sous un identifiant unique par unité.
- **FR-002**: Chaque entrée MUST référencer au moins un artefact source
  vérifiable dans le dépôt (document, migration, script de test, commit) ;
  aucune entrée orpheline.
- **FR-003**: Les statuts de résultat MUST utiliser exclusivement l'échelle de
  la constitution VII : PROVEN, CONTRACT-PROVEN, BLOCKED, NOT_PROVEN. Une
  entrée sans preuve exécutée ou test nommable MUST être NOT_PROVEN.
- **FR-004**: À compter de la phase 17, toute nouvelle unité MUST être créée
  comme feature Spec Kit (`/speckit.specify`) puis liée au registre avant
  `/speckit.plan`.
- **FR-005**: Chaque entrée de phase livrée MUST pointer les portes de qualité
  du principe V (tsc, vitest, playwright, race-atomicity, build) avec leur
  résultat quand elles ont été exécutées.
- **FR-006**: `archive/conductor/` MUST rester en lecture seule : le registre
  la cite comme source, ne la modifie pas.
- **FR-007**: Le registre MUST être versionné avec le dépôt et placé dans
  l'espace Spec Kit (sous `specs/` ou `.specify/`), jamais à la racine hors
  système.
- **FR-008**: Une table d'équivalence MUST relier explicitement les deux
  systés de nommage historiques (PHASE_4x ↔ LOT) pour éviter toute ambiguïté
  de traçabilité.
- **FR-009**: Le registre MUST permettre l'ajout d'entrées futures sans
  renumérotation des entrées existantes (identifiants stables).

### Key Entities

- **Entrée de registre**: unité de travail (phase/LOT) — identifiant stable,
  titre, périmètre résumé, statut global, artefacts sources, portes exécutées.
- **Artefact source**: preuve dans le dépôt (document, migration, test, commit)
  qui étaye une entrée.
- **Statut probant**: l'un des quatre statuts de la constitution VII.
- **Feature Spec Kit**: dossier `specs/NNN-...` porteur de spec/plan/tasks
  pour les phases à venir (17+).
- **Table d'équivalence**: mapping PHASE_* / tracks Conductor / LOT.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100 % des unités de travail antérieures (au moins 18 entrées :
  phases 0→16 + emplacement 17) sont trouvables dans un seul document de
  registre, sans recherche manuelle dans plus d'un fichier.
- **SC-002**: 0 entrée sans au moins un artefact source vérifiable ; un audit
  aléatoire de 5 entrées retrouve les preuves nommées.
- **SC-003**: La phase 17 est engagée via la chaîne SDD complète sans
  réclamation de gouvernance (aucune violation des principes I–VII relevée par
  `/speckit.analyze`).
- **SC-004**: Une seule destination de spécification subsiste dans les consignes
  du dépôt (AGENTS.md, constitution, registre) — vérifié par recherche texte
  des invitations à spécifier.

## Assumptions

- « Phase 0 à 17 » couvre toute l'histoire numérotée du projet : documents
  KELYOS_PHASE_0_AUDIT → KELYOS_PHASE_4M, pistes Conductor (3 tracks), et lots
  LOT 5→16 tels que conduits en sessions ; la numérotation unifiée est la
  charge du registre (FR-008), pas une réécriture historique.
- Choix du backfill : le registre est un index synthétique (une entrée par
  unité + liens), PAS la régénération de 17 spec.md complètes — coût/bénéfice,
  et l'import rétroactif de specs complètes violerait FR-003 faute de preuves
  granulaires pour les premières phases. La chaîne complète s'applique à
  partir de 17.
- Les statuts importés des LOT 7–16 s'appuient sur les rapports de livraison
  des sessions et les suites de tests du dépôt (355 tests unitaires, 20 E2E,
  race-atomicity 7/7, crash-recovery 10/10) = PROVEN ; phases antérieures sans
  preuve exécutée nominative = CONTRACT-PROVEN ou NOT_PROVEN.
- L'emplacement exact du registre (dossier sous `specs/` vs `.specify/`) est
  une décision de plan, pas de spec.
- Dépendance : Spec Kit 1.2.3 installé et constitution v1.0.0 ratifiée
  (2026-10-26) — toutes deux satisfaites.
