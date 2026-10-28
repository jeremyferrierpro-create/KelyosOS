# Research: LOT 17 — Fiabilité opérationnelle du moteur de missions

## D1 — Centralisation des règles de transition

**Decision**: créer `src/lib/kernel/state-machine.ts`, module pur (sans I/O,
sans import de `orchestrated-store`) qui exporte : les états et tables de
transition des MISSIONS (`OrchMissionState`, `VALID_TRANSITIONS`,
`TERMINAL_STATES`, `VALID_SOURCES`), les états et tables de transition des
ÉTAPES (`StepJournalState`, `STEP_VALID_TRANSITIONS`, `TERMINAL_STEP_STATES`),
les états du moteur (`StepState` orchestrator), et le mapping
`verdictToJournalState()`. `orchestrated-store.ts` et `step-journal.ts`
réimportent ces définitions (re-export pour compatibilité des imports
existants) au lieu de les redéfinir.

**Rationale**: trois tables de transition indépendantes existent aujourd'hui
(orchestrator.ts:37, orchestrated-store.ts:145, step-journal.ts:33) — la
dérive entre elles EST la classe de bug que le LOT doit rendre impossible.
Un seul auteur de règles = une seule revue, une seule matrice de tests.

**Alternatives rejected**: héritage côté DB (CHECK constraints → migration
DDL interdite par les contraintes du LOT) ; duplication commentée « keep in
sync » (statu quo responsable du problème).

## D2 — Représentation de l'issue incertaine sans DDL

**Decision**: deux états terminaux distincts ajoutés au vocabulaire journal :
`cancelled` (annulation confirmée — arrêt démontré) et `uncertain` (issue
inconnue — coopérativité non démontrée). `state` de
`kernel_orchestrated_mission_steps` est une `varchar(20)` sans CHECK → aucun
DDL nécessaire. Côté mission, les états existants (`cancelled`, `timed_out`,
`blocked`) suffisent ; la nuance vit dans les étapes et le report.

**Rationale**: distinguer échec confirmé / annulation confirmée / issue
inconnue (FR-008) sans toucher la base de production ; `blocked` restant
réservé à « bloqué par dépendance / réconciliation » (sémantique LOT 13/15
préservée).

**Alternatives rejected**: encoder l'incertitude uniquement en `error.code`
sur un `blocked` (invisible pour les compteurs et les lectures groupées) ;
migration ajoutant un type enum (DDL production interdit).

## D3 — Détection de coopérativité au dispatch

**Decision**: `withTimeout` (asyncutil.ts) est étendu pour observér le
comportement après abort : si la promesse interne se résout REJETÉE avec le
KernelError de la ctrl (code `timeout`/`canceled`) → coopératif, verdict
`TIMED_OUT` (timeout) ou `CANCELLED` (annulation). Si elle se résout
RÉSOLUE (ou rejetée d'une autre erreur) ALORS QUE le signal avait déjà été
aborté → non coopératif, verdict `UNCERTAIN`. `StepState` gagne `UNCERTAIN`
et `CANCELLED`.

**Rationale**: « ne pas déclarer interrompue une opération dont l'arrêt
effectif n'est pas démontré » — la seule preuve accessible au dispatch est
la façon dont l'operation réagit au signal. Un outil qui ignore le signal
et retourne un résultat a pu produire des effets en double ou partiels :
seul « issue inconnue » est honnête.

**Alternatives rejected**: attendre la settling réelle de la promesse orphan
(bloquer la mission sur un outil infini — déni de service) ; marquer
`failed` par défaut (transforme un succès possible en échec certain —
contredit l'exigence).

## D4 — Timeout par outil appliqué au dispatch

**Decision**: `executeStep` calcule `min(stepTimeout résiduel,
tool.timeoutMs ?? ∞)` et l'applique via `withTimeout` au dispatch — la
déclaration `timeoutMs` de `ToolDefinition` devient effective (elle était
inhonorée). Le plafond mission existant (min avec temps restant) est conservé.

**Rationale**: FR-010 exige une application réelle, pas déclarative.

**Alternatives rejected**: timer parallèle racing le tool (double source de
vérité temporelle).

## D5 — Réconciliation des incohérences journal↔mission

**Decision**: nouvelle fonction `detectMissionJournalInconsistencies(mission,
journalRows, declaredStepIds)` (pure, dans step-journal.ts) classant les
incohérences : `terminal_mission_open_steps` (mission terminale, étapes
pending/running), `running_mission_all_steps_terminal` (mission en vol, plus
aucune étape active), `missing_step_records`. Au démarrage (instrumentation),
la passe de réconciliation traite chaque cas de façon conservatrice :
terminal + étapes ouvertes → steps pending→`cancelled` (jamais relancés) ;
running + toutes étapes terminales → mission `blocked` avec error
`journal_mismatch` (pas de recomposition de terminal par devinette — la
règle FR-004 « terminal après tous les résultats » interdit d'inventer le
verdict). En mode mémoire, mêmes logiques testées sur memoryJournal.

**Rationale**: principe II — détecter, consigner, ne jamais rejouer.

**Alternatives rejected**: reconstituer l'état mission depuis le journal
pour les cas incertains (pourrait déclarer `succeeded` sur des evidences
partielles) ; ignorement consigné (statu quo).

## D6 — Non-écrasement tardif

**Decision**: (a) `blockPendingSteps` doit passer par la transition gardée
(pending→blocked uniquement, comme `completeStep`) — corrige l'écriture sans
garde WHERE state. (b) compteur de refus de terminal (déjà présent via
`already_terminal:*`) remonté dans le report de mission :
`lateWritesRejected` incrémenté par le store quand une écriture de terminal
est refusée. (c) le mapping verdict→journal refuse toute écriture vers un
état non terminal. Rien d'autre : les gardes atomiques LOT 13/15 existants
sont la mechanism, on ferme juste la brèche (a).

**Rationale**: un résultat tardif ne DOIT pas écraser un terminal (FR-002) ;
la seule faille identifiée est blockPendingSteps, pas les UPDATE WHERE IN.

**Alternatives rejected**: verrou applicatif en mémoire (inefficace multi-
process, le garde SQL suffit).

## D7 — Politique de tests : simulé vs réellement exécuté

**Decision**: trois couches — (1) unitaires purs (state-machine, mapping,
détection d'incohérence, withTimeout avec outils fictifs coopératif/
non-coopératif dans une registry isolée) = EXÉCUTÉS par vitest ; (2) tests
d'intégration memory-fallback (journal/store mémoire) = EXÉCUTÉS par vitest ;
(3) e2e Playwright + scripts race/crash sur dev server loopback = EXÉCUTÉS
réellement. Aucun test n'écrit en production ; les cas DB-réel restent
ceux des scripts existants (préfixe isolé). Le rapport final distinguera
ces couches.

**Rationale**: principe V + exigence de rapport « tests simulés vs réellement
exécutés ».

**Alternatives rejected**: mock du dispatcher pour les verdicts (le verdict
EST la logique à tester — doit tourner pour de vrai sur outils fictifs).
