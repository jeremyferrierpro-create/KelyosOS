# Feature Specification: Garde d'approbation humaine par pas dans le chemin orchestré

**Feature Branch**: `045-approbation-par-pas-orchestree`

**Created**: 2026-11-01

**Status**: Draft

**Input**: User description: « Fermer D-FK-11 : la garde d'approbation humaine
(`riskRequiresApproval → argsHash → awaiting_approval → décision humaine → reprise
humaine explicite`) n'existe que sur le chemin mono-outil `executeMission` (specs/008,
P055) et est absente du dispatcher orchestré (`executeStep` / `orchestrateMission`,
0 occurrence). Forme ratifiée par le propriétaire le 01/11/2026 : **(a) par pas** —
chaque palier `high` atteint dans le dispatcher orchestré met la mission en attente
avec demande persistée, l'outil n'est jamais appelé sans décision valide, et la
reprise est humaine et explicite. »

## Clarifications

### Session 2026-11-01

- Q (forme d'application de la garde) : (a) par pas dans `executeStep` avant
  `tool.run`, ou (b) au plan dans son ensemble ? → **A** : forme **(a) par pas**,
  ratifiée par le propriétaire le 01/11/2026 (arbitrage 2, journal CHANTIERS §5 ;
  REGISTRE D-FK-11).

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Pause pour approbation avant effet à risque (Priority: P1)

Un opérateur lance une mission orchestrée dont un pas appelle un outil à risque élevé
(`file.write`). Le runtime doit **s'arrêter avant l'effet** : le pas n'est pas
exécuté, la mission passe en attente d'approbation, une demande lisible (outil,
étape, risque, empreinte des arguments, expiration) est persistée et visible dans le
cockpit. Le pas à risque n'a aucun effet tant que personne n'a décidé.

**Why this priority**: C'est le défaut de sécurité mesuré par D-FK-11 — aujourd'hui
le chemin orchestré exécute `file.write` sans jamais demander. Sans cette pause, la
promesse « rien d'irréversible sans humain » est fausse pour l'orchestré.

**Independent Test**: Lancer une mission orchestrée contenant un pas `file.write`
via la route de soumission ; vérifier que la mission est `awaiting_approval`,
qu'aucun fichier n'a été écrit, et que la demande est listable en vue assainie.

**Acceptance Scenarios**:

1. **Given** une mission orchestrée dont un pas résolu utilise un outil `high`,
   **When** le dispatcher atteint ce pas, **Then** la mission passe en
   `awaiting_approval`, une demande `pending` est persistée pour ce pas, l'outil
   n'est PAS appelé, et les pas antérieurs `succeeded` restent acquis.
2. **Given** la même mission en attente, **When** un relecteur liste les demandes,
   **Then** il voit outil, identifiant d'étape, risque, statut, horodatages et
   expiration — et ne voit JAMAIS l'empreinte d'arguments ni d'arguments bruts.
3. **Given** un pas `high` dont l'empreinte (outil + arguments + projet + étape) a
   DÉJÀ été approuvée et est valide (non expirée), **When** le dispatcher atteint
   ce pas, **Then** il l'exécute sans nouvelle pause (même propriété qu'en #008).
4. **Given** une mission dont TOUS les pas sont `low`/`medium`, **When** elle est
   orchestrée, **Then** elle s'exécute entièrement sans aucune demande (non-régression
   du chemin existant).

---

### User Story 2 — Décision humaine et reprise explicite (Priority: P2)

L'opérateur voit la demande dans le cockpit et décide : **Approuver** ou **Refuser**.
Après approbation, la mission ne reprend JAMAIS seule — l'opérateur déclenche une
reprise explicite, et l'exécution continue à partir du pas en attente, en réutilisant
les résultats des pas déjà réussis. Après refus, la mission est terminée en échec
avec le motif `denied`, sans effet induit.

**Why this priority**: La pause sans surface de décision ni reprise est une
simple panne ; le cycle complet est ce qui rend la garde utilisable.

**Independent Test**: Cérémonie complète navigateur : pause → approuver → reprendre
→ pas exécuté → mission termine ; puis pause → refuser → mission `failed` motif
`denied`.

**Acceptance Scenarios**:

1. **Given** une demande `pending`, **When** l'opérateur approuve (scopes
   d'écriture requis, origine de confiance), **Then** la demande passe `approved`
   (CAS première décision fait foi), la réponse indique `resumed: false`, et AUCUN
   pas n'est exécuté par cette décision.
2. **Given** une demande approuvée, **When** l'opérateur lance la reprise
   explicite, **Then** la mission repasse `running` (CAS atomique), le pas approuvé
   s'exécute, et les résultats des pas `succeeded` antérieurs sont rechargés depuis
   le journal persisté (les `$ref` restent résolubles).
3. **Given** une demande `pending`, **When** l'opérateur refuse, **Then** la demande
   passe `denied` et la mission passe `failed` avec le motif de terminal `denied`,
   sans exécution du pas à risque.
4. **Given** une décision déjà prise, **When** une seconde décision arrive,
   **Then** elle est refusée (CAS) et la première fait foi.
5. **Given** plusieurs pas `high` distincts dans un plan, **When** le premier est
   approuvé et la mission reprise, **Then** le second pas `high` produit sa PROPRE
   pause (`awaiting_approval` séquentiel) — c'est la sémantique « par pas ».

---

### User Story 3 — Attente résiliente (Priority: P3)

Une mission en `awaiting_approval` est un état stable : elle survit aux
redémarrages du runtime, n'est jamais reprise ni relancée automatiquement par la
réconciliation, et l'empreinte d'approbation n'est jamais exposée aux clients.

**Why this priority**: Sans cette propriété, la garde pourrait être contournée par
un redémarrage — ce qui la rendrait théâtrale plutôt que réelle.

**Independent Test**: Mettre une mission en attente, redémarrer/reconcilier,
vérifier que l'état et la demande `pending` sont intacts et qu'aucune exécution
n'a eu lieu.

**Acceptance Scenarios**:

1. **Given** une mission `awaiting_approval`, **When** la réconciliation au
   démarrage passe, **Then** l'état reste `awaiting_approval` (la réconciliation ne
   touche que les états `running`/`cancel_requested`) et la demande reste décidable
   jusqu'à expiration.
2. **Given** une demande expirée sans décision, **When** l'opérateur tente de
   décider, **Then** le refus est explicite (« expirée — refus fail-closed ») et la
   reprise est impossible pour ce pas ; l'effet à risque ne se produit pas.
3. **Given** n'importe quelle réponse client concernant une demande, **When** on
   inspecte la projection, **Then** aucune empreinte (`argsHash`), aucun argument
   brut, aucune matière secrète n'y figure.

---

### Edge Cases

- Le pas `high` échoue à la résolution d'arguments (`$ref` manquant) : behavior
  inchangé par rapport à aujourd'hui (échec du pas avant d'atteindre la garde).
- Mission terminée (`succeeded`/`failed`/`cancelled`) atteinte par une requête
  d'approbation ou de reprise : refus 409, aucune mutation.
- Reprise alors que la mission n'est pas `awaiting_approval` : refus atomique
  (CAS), aucun double démarrage.
- Deux approbations valides pour la même empreinte : la première decision `approved`
  non expirée fait foi ; redondance inoffensive (idempotence par empreinte).
- Outil `high` hors `file.write` (ajout futur) : la garde est pilotée par le niveau
  de risque registry, pas par une liste d'outils en dur.
- Tenant différent : toute lecture/décision/reprise sur une mission d'un autre
  tenant est un 404 (anti-énumération), jamais un 403 discriminant.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le dispatcher orchestré DOIT, avant tout appel d'outil dont le niveau
  de risque exige approbation (`riskRequiresApproval`), vérifier l'existence d'une
  approbation valide liée à l'empreinte de ce pas (outil, arguments résolus, périmètre
  projet, identifiant d'étape) — même propriété fail-closed que la garde mono-outil
  de specs/008.
- **FR-002**: À défaut d'approbation valide, le runtime DOIT persister une demande
  `pending` associée à la mission orchestrée ET à l'étape, faire passer la mission en
  `awaiting_approval` par transition atomique, journaliser l'événement
  `approval_required`, et NE JAMAIS appeler l'outil. L'étape en attente reste `pending`
  au journal des étapes.
- **FR-003**: La décision humaine DOIT être un CAS `pending → approved | denied`
  (première décision fait foi), soumise aux scopes d'écriture et au contrôle d'origine
  de confiance, identiques à la chaîne #008.
- **FR-004**: Une approbation NE DOIT JAMAIS déclencher d'exécution : la reprise est
  une action humaine explicite distincte (`resumed: false` contractuel en réponse
  d'approbation).
- **FR-005**: La reprise explicite DOIT être une transition atomique
  `awaiting_approval → running` et RECHARGER les résultats des pas `succeeded` depuis
  le journal persisté avant de poursuivre, afin que les références `$ref` entre pas
  restent résolubles.
- **FR-006**: Un refus DOIT terminer la mission en `failed` avec le motif `denied`,
  sans effet du pas à risque.
- **FR-007**: Les projections clients (liste des demandes, réponse de décision)
  DOIVENT être assainies : ni empreinte d'arguments, ni arguments bruts, ni
  identifiant interne sensible ; messages d'erreur assainis, propagés tels quels.
- **FR-008**: L'attente d'approbation DOIT survivre aux redémarrages : état stable,
  jamais de relance automatique (principe de reprise conservatrice).
- **FR-009**: Toute accessibilité (lecture, décision, reprise) DOIT être isolée par
  tenant : une mission d'un autre tenant répond 404.
- **FR-010**: La surface navigateur (cockpit Agents) DOIT permettre à l'opérateur de
  voir les demandes d'une mission orchestrée en attente, approuver, refuser et
  reprendre, avec l'issue réelle rendue telle quelle.
- **FR-011**: Le chemin orchestré existant (pas de garde pour `low`/`medium`) et le
  chemin mono-outil #008 DOIVENT rester comportalement inchangés ; la correction est
  additive.
- **FR-012**: Les durées de validité des demandes (expiration, TTL) DOIVENT suivre le
  même contrat que #008 (défaut 15 minutes, bornes 1 minute–24 heures, configuration
  par environnement).

### Key Entities

- **Demande d'approbation orchestrée**: requête humaine associée à une mission
  orchestrée et à une étape ; outil, niveau de risque, empreinte des arguments
  résolus, statut (`pending`/`approved`/`denied`/`expired`), horodatages
  (demandée, décidée, expiration), demandeur.
- **Mission orchestrée en attente**: état non terminal `awaiting_approval` de la
  mission, atteignable depuis `running`, quittable uniquement par décision humaine
  (reprise → `running`) ou refus (`failed`).
- **Empreinte de pas**: empreinte cryptographique liant outil + arguments résolus +
  périmètre projet + identifiant d'étape, jamais exposée aux clients.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Une mission orchestrée contenant un pas `file.write` ne produit
  AUCUN effet d'écriture tant qu'aucune décision `approved` valide n'existe pour
  l'empreinte de ce pas (prouvé par test : fichier absent côté serveur).
- **SC-002**: La chaîne complète pause → approbation → reprise → exécution →
  `succeeded` est démontrée de bout en bout dans le navigateur sur environnement
  réel, en une seule prise de vue E2E.
- **SC-003**: La chaîne pause → refus → `failed` motif `denied` est démontrée,
  et le pas refusé n'a jamais d'effet.
- **SC-004**: Zéro régression : les suites unitaires et E2E existantes (mono-outil
  #008, orchestration LOT 10/19/20) passent comme avant ; les portes agrégées du
  projet restent vertes.
- **SC-005**: Sur mission `awaiting_approval`, un redémarrage/la réconciliation
  laisse état et demande intacts (aucune exécution déclenchée), vérifié par test.

## Assumptions

- La forme « par pas » (a) est ratifiée (arbitrage 2 du 01/11/2026) ; la forme « par
  plan » (b) est hors périmètre.
- Le périmètre outils à approbation reste piloté par `riskRequiresApproval`
  (palier `high` uniquement) ; aucun outil n'est re-qualifié par cette unité.
- La table d'approbations mono-outil `kernel_mission_approvals` ne peut PAS accueillir
  de missions orchestrées (clé étrangère vers `kernel_missions`) ; une structure
  additive liée aux missions orchestrées est nécessaire (décision de plan, pas de
  spec).
- L'expiration des demandes suit le TTL #008 ; aucune nouvelle fenêtre temporelle.
- La surface de décision existe déjà pour le mono-outil (routes + client #055) ;
  l'unité en décline des équivalents gouvernés pour l'orchestré, même discipline.
- Dépendance : environnement de preuve réel (base managée + serveur de développement)
  comme pour les unités précédentes.

## Done When

- [x] Spec, plan et tâches inscrits au REGISTRE et admis avant implémentation (FR-004 d'admission de la constitution du projet). — *P069 § REGISTRE, consigné 01/11 avant `/speckit.plan`.*
- [x] Garde par pas implémentée dans le dispatcher orchestré avec demande persistée, transitions atomiques et reprise humaine (FR-001…FR-006). — *`orchestrated-approval.ts` (pur) + `approvalGate` dans `orchestrator.ts` avant `tool.run` + `state-machine.ts` (`awaiting_approval`) + `resumeOrchestratedMission` ; table `0029` appliquée sur Neon, index partiel = unicité par empreinte.*
- [x] Routes gouvernées (liste, décision, reprise) + surface navigateur vérifiées par tests. — *3 routes sous `runGuarded`/`requireScope` ; `routes-approval.test.ts` **14 verts** ; panneau additif `Agents.tsx` (771 l.) clics réels du E2E.*
- [x] Tests unitaires : pureté (garde, empreinte, transitions), store en mémoire, routes avec dépendances simulées, journal non modifié pour l'étape en attente. — *8 fichiers, **106 passed / 0 failed** (rejoué le 02/11/2026).*
- [x] Épreuve réelle base managée : cérémonie complète approuver/rejeter sur mission orchestrée. — *`scripts/verify-approval-orchestrated-live.ts` → **21 PASS / 0 FAIL**, `LIVE_EXIT=0`, résidu **0** (`log/t020-t017-live-recheck.log`).*
- [x] E2E navigateur : pause → approuver → reprendre → `succeeded` et pause → refuser → `failed`. — *`e2e/orchestrated-approval.spec.ts`, les 2 jambes vertes dans la suite complète **81 passed / 0 failed** (`log/t020-pw-full.log`), contre `:3777` + Neon réels.*
- [x] Portes agrégées vertes ; non-régression #008 et LOT orchestrés prouvée ; D-FK-11 radiation motivée au REGISTRE. — *`tsc`/`eslint`/`next build` **EXIT 0**, `vitest` **2739/22/0**, `race-atomicity` **9/0** ; `approval.test.ts` **22 verts** (garde mono-outil non affaiblie) ; **D-FK-11 radié** au `REGISTRE.md` (preuves T017/T018).*
