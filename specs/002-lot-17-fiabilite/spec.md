# Feature Specification: LOT 17 — Fiabilité opérationnelle du moteur de missions

**Feature Branch**: `002-lot-17-fiabilite`

**Created**: 2026-10-26

**Status**: Draft

**Input**: User description: "Renforcer le moteur d'orchestration existant pour gérer de façon cohérente les échecs, les annulations, les timeouts et les résultats incertains, en s'appuyant sur le journal d'étapes livré aux LOT 15 et 16. Implémenter directement dans le dépôt existant. Pas de nouvelle phase d'audit."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Cohérence des états mission/étapes (Priority: P1)

L'opérateur observe une mission multi-étapes en cours. Quel que soit le
chemin d'exécution (succès, échec, annulation, timeout, redémarrage), la
mission et ses étapes ne peuvent atteindre que des états logiques : les
transitions sont gouvernées par des règles centrales, une étape échouée
bloque ses dépendances sans perdre les résultats déjà persistés, et une
mission ne devient terminale qu'après prise en compte de tous les résultats
d'étapes disponibles.

**Why this priority**: sans machine à états cohérente, chaque autre
comportement (annulation, timeout, reprise) peut corrompre l'historique et
le dashboard — c'est le socle du LOT.

**Independent Test**: scénarios de transition en tests unitaires — transition
terminale invalide rejetée, écrasement tardif après état terminal ignoré et
journalisé, dépendances d'une étape échouée passées en bloquées, résultats
persistés intacts, mission non terminale tant qu'un résultat d'étape est
manquant.

**Acceptance Scenarios**:

1. **Given** une mission `running` avec étapes A→B (B dépend de A), **When** A échoue, **Then** A est `failed`, B passe en état bloqué, aucun résultat persisté antérieur n'est modifié, et la mission n'est pas marquée terminale avant que toutes les étapes atteignent un état final ou bloqué.
2. **Given** une mission `cancelled`, **When** une étape tardive tente d'écrire un résultat terminal, **Then** l'écriture est refusée (l'état terminal existant est préservé) et l'incident est consigné de façon observable.
3. **Given** une réconciliation de démarrage, **When** le journal des étapes contredit l'état de la mission (ex. mission `running` mais toutes les étapes terminales), **Then** l'incohérence est traitée explicitement (correction prudente selon politique de reprise conservatrice) et non ignorée silencieusement.

---

### User Story 2 - Annulations et timeouts à issue démontrée (Priority: P2)

L'opérateur annule une mission ou un timeout expire. Le système ne déclare
une opération « interrompue » que si son arrêt effectif est démontré
(outil coopératif ayant honoré `AbortSignal`) ; sinon l'opération reste
dans un état prudent indiquant que son résultat peut être incertain, et
aucune réexécution automatique n'a lieu. Les trois issues — échec confirmé,
annulation confirmée, issue inconnue — sont distinctement représentées.

**Why this priority**: c'est le risque de sécurité opérationnelle majeur
(double exécution d'effets externes) ; il présuppose l'US1 pour représenter
l'état « issue inconnue » de façon cohérente.

**Independent Test**: tests avec outil coopératif (honore le signal) et outil
non coopératif (l'ignore), annulation avant/pendant/après étape, timeout en
cours d'opération externe ; vérification des états produits et de l'absence
de relance.

**Acceptance Scenarios**:

1. **Given** une étape en cours avec un outil coopératif, **When** l'annulation est signalée, **Then** l'opération s'interrompt réellement (démontré par le signal honoré) et l'étape est `cancelled`.
2. **Given** une étape en cours avec un outil qui ignore `AbortSignal`, **When** l'annulation ou le timeout frappe, **Then** l'étape/opération est marquée d'un état prudent (issue incertaine), jamais « interrompue confirmée », et n'est jamais relancée automatiquement.
3. **Given** une opération en issue incertaine, **When** la réconciliation tourne, **Then** elle reste distinguée d'un échec confirmé et d'une annulation confirmée dans le journal et l'API de lecture.

---

### User Story 3 - Fiabilité du dispatch d'outils (Priority: P2)

Un outil enregistré s'exécute sous limite de durée appliquée effectivement
au niveau du dispatch. Un outil en retard ne peut pas écraser un résultat
terminal déjà enregistré. L'isolation par tenant, les contrôles
d'autorisation et la persistance des résultats sont intacts.

**Why this priority**: le timeout non appliqué et l'écrasement tardif sont
les deux vecteurs concrets d'invalidation de l'état ; dépend d'US1 (écritures
gardées) et d'US2 (représentation du retard).

**Independent Test**: tests de dispatch : outil dépassant sa durée est
interrompu ou son résultat traité en conséquence selon coopérativité ; écriture
tardive après terminal refusée au niveau SQL/stockage ; garde tenant préservée.

**Acceptance Scenarios**:

1. **Given** un dispatch d'outil avec timeout configuré, **When** l'outil dépasse la limite, **Then** la limite est effective (verdict timeout pris au niveau dispatch, pas seulement déclaré).
2. **Given** une mission déjà `timeout`/`cancelled`, **When** l'outil en retard returning son résultat, **Then** le résultat ne modifie pas l'état terminal ; il est consigné comme tardif.
3. **Given** un tenant B, **When** il tente de lire ou toucher une étape/mission du tenant A, **Then** refus (404 isolation) — non-régression des LOT 7–16.

---

### User Story 4 - Non-régression prouvée par les six portes (Priority: P3)

L'opérateur relance la chaîne de validation complète et constate que rien
des acquis LOT 7→16 n'est régressé, en modes asynchrone et `?sync=1`.

**Why this priority**: validation transversale ; elle matérialise la preuve
des trois histoires précédentes.

**Independent Test**: exécution des six portes — `tsc --noEmit`, `vitest run`,
`playwright test`, `race-atomicity.mjs`, `journal-crash-recovery.mjs`,
`next build` — plus les nouveaux tests ciblés LOT 17.

**Acceptance Scenarios**:

1. **Given** le dépôt avec le LOT 17 appliqué, **When** les six portes exécutent, **Then** toutes passent, y compris les scénarios existants du journal (asynchrone et `?sync=1`).

---

### Edge Cases

- Annulation arrivée entre le moment où l'outil termine son effet externe et
  l'enregistrement du résultat : le résultat doit être traité selon la règle
  d'écrasement terminal (US1/US3), pas perdu silencieusement.
- Timeout d'une opération externe non résiliable (HTTP déjà parti) : état
  prudent, jamais de relance automatique.
- Mission dont toutes les étapes sont bloquées par un échec amont : la
  mission atteint un terminal cohérent (aucun statut intermédiaire infini).
- Réconciliation au démarrage sur des données écrites par une version
  antérieure du moteur : incohérences traitées explicitement, conservatrices.
- Outil coopératif qui honore le signal mais dont la promesse ne se résout
  jamais : le dispatch doit néanmoins produire un verdict.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Le système MUST centraliser les règles de transition d'états
  des missions et des étapes (une seule autorité de décision), et rejeter
  toute transition terminale invalide.
- **FR-002**: Le système MUST refuser qu'un résultat tardif écrase un état
  terminal déjà enregistré (mission ou étape), et MUST consigner
  l'incident de façon observable.
- **FR-003**: Lors d'une étape en échec, le système MUST bloquer ses
  dépendances en cascade et MUST préserver les résultats déjà persistés.
- **FR-004**: Une mission MUST pouvoir passer en état terminal uniquement
  après prise en compte de tous les résultats d'étapes disponibles.
- **FR-005**: La réconciliation MUST détecter et traiter explicitement les
  incohérences entre journal d'étapes et état de mission, dans le respect de
  la reprise conservatrice (pas de relance automatique).
- **FR-006**: L'annulation MUST être vérifiée effective pour les outils
  coopératifs (`AbortSignal` honoré) ; l'arrêt effectif démontré seul permet
  le verdict « annulation confirmée ».
- **FR-007**: Pour un outil ignorant le signal ou interrompu par timeout en
  cours d'opération externe, le système MUST conserver un état prudent
  indiquant un résultat possiblement incertain.
- **FR-008**: Le système MUST distinguer explicitement échec confirmé,
  annulation confirmée et issue inconnue — dans le modèle d'état, le journal
  et l'API de lecture.
- **FR-009**: Aucune opération en issue incertaine MUST être réexécutée
  automatiquement ; toute stratégie de retry future devra être conçue
  explicitement pour des opérations dont l'idempotence est démontrée.
- **FR-010**: Les limites de durée d'exécution MUST être appliquées
  effectivement au niveau du dispatch des outils (pas seulement déclarées).
- **FR-011**: L'isolation par tenant, les contrôles d'autorisation et la
  persistance des résultats MUST être préservés (non-régression LOT 7–16).
- **FR-012**: Des tests unitaires et Playwright ciblés MUST couvrir :
  annulation avant/pendant/après étape ; timeout outil coopératif et non
  coopératif ; résultat tardif après annulation/timeout ; échec avec
  dépendances ; incohérence mission/étapes en réconciliation ; absence de
  réexécution automatique ; isolation tenant et non-régression du journal en
  modes asynchrone et `?sync=1`.
- **FR-013**: Les six portes de validation MUST passer sans régression :
  `tsc --noEmit`, `vitest run`, `playwright test`, `race-atomicity.mjs`,
  `journal-crash-recovery.mjs`, `next build`.

### Key Entities

- **Mission orchestrée**: unité de travail multi-étapes ; ses états ne
  progressent que selon les règles centrales ; état terminal = tous les
  résultats d'étapes disponibles pris en compte.
- **Étape (journal)** : unité persistée du LOT 15 ; acquiert la capacité de
  représenter l'issue inconnue distinctement de l'échec/annulation confirmés.
- **Dépendance d'étape**: relation empêchant l'exécution d'une étape tant
  que son amont n'a pas réussi ; devient « bloquée » sur échec amont.
- **Verdict d'opération d'outil**: résultat du dispatch d'un outil —
  succès, échec confirmé, annulation confirmée, issue incertaine (timeout /
  non-coopératif), tardif-refusé.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 0 transition terminale invalide et 0 écrasement tardif
  d'un état terminal observables dans les suites de tests LOT 17 et les
  suites existantes du journal.
- **SC-002**: Les trois issues (échec confirmé, annulation confirmée, issue
  inconnue) sont distinguables sans ambiguïté dans les résultats d'API et le
  journal pour toute opération interrompue.
- **SC-003**: Aucune réexécution automatique d'une opération incertaine : 0
  double exécution dans les scénarios de test ; comportement vérifié aussi
  par la reprise après crash (`journal-crash-recovery.mjs` au vert).
- **SC-004**: Les six portes passent ; les compteurs existants (355 vitest,
  20 E2E, 7/7 atomicité, 10/10 crash-recovery) ne régressent pas.

## Assumptions

- Les mécanismes existants sont réutilisés : step journal (LOT 15/16), claim
  atomique et seuil de réconciliation (LOT 13), `runGuarded`/`resolveAuth`/
  `requireScope` (LOT 7–12), hooks `buildJournalHooks`.
- Aucun changement de dépendance npm sans nécessité démontrée ; aucune
  migration appliquée à la base de production (les scripts de validation
  existants tournent sur des données isolées préfixées).
- Le moteur reste single-process dev (loopback) ; les effets externes restent
  ceux déjà gouvernés par `realEngine`.
- « Pas de nouvelle phase d'audit » : l'exploration de code préalable à la
  planification fait partie de `/speckit.plan`, pas d'un livrable séparé.
- Les garde-fous existants (transitions atomiques `UPDATE ... WHERE state IN
  (...) RETURNING`) sont le point de départ des règles centralisées, non un
  artefact à réécrire.
