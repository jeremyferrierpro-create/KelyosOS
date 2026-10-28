# Contract: state-machine module (LOT 17)

**Module**: `src/lib/kernel/state-machine.ts` — pur, sans I/O, sans import
des modules store/journal (feuillet inversible de dépendances).

## API exportée

```ts
// États
export type OrchMissionState = ...            // 9 états mission (déplacé depuis orchestrated-store)
export type StepJournalState = ...            // 7 états étape (dont uncertain, cancelled)
export type EngineStepState = ...             // 10 états moteur (dont CANCELLED, UNCERTAIN)

// Tables (Readonly, uniques auteurs)
export const MISSION_TERMINAL_STATES: ReadonlySet<string>
export const MISSION_VALID_TRANSITIONS: Readonly<Record<string, ReadonlySet<string>>>
export const MISSION_VALID_SOURCES: Readonly<Record<string, readonly string[]>>
export const STEP_TERMINAL_STATES: ReadonlySet<string>
export const STEP_VALID_TRANSITIONS: Readonly<Record<string, readonly string[]>>

// Mappings et verdicts
export function verdictToJournalState(s: EngineStepState): StepJournalState | null
export function isMissionTerminal(s: string): boolean
export function isStepTerminal(s: string): boolean
export function canTransitionMission(from: string, to: string): boolean
export function canTransitionStep(from: string, to: string): boolean

// Validation FR-004
export function reportCoversAllDeclaredSteps(
  declaredStepIds: readonly string[],
  report: { steps: readonly { stepId: string }[] },
): boolean

// Dispatch outcome (type partagé asyncutil/orchestrator)
export type DispatchOutcome =
  | { kind: "done"; value: unknown }
  | { kind: "cancelled-confirmed" }
  | { kind: "timeout-confirmed" }
  | { kind: "uncertain"; reason: "ignored-abort" | "ignored-timeout"; lateResult?: unknown }
```

## Règles normatives

- **SM1** : `orchestrated-store.ts` et `step-journal.ts` N'ONT PAS le droit
  de redéfinir une table de transition ; ils importent (re-export de types
  autorisé pour compatibilité d'imports existants).
- **SM2** : toute écriture d'état (DB ou mémoire) passe par un UPDATE gardé
  `WHERE state IN (valid sources)` ou par la vérification mémoire
  équivalente ; target terminal ∧ source terminal ⇒ refus
  `already_terminal:*`, aucune écriture.
- **SM3** : `verdictToJournalState` est la SEULE fonction de mapping
  verdict→journal ; `TIMED_OUT ↦ uncertain` (jamais blocked).
- **SM4** : aucune fonction de réconciliation ne produit une transition
  `pending→running` ; seules `→blocked` et `pending→cancelled` sont admises.
- **SM5** : `updateMissionState` refusant un terminal (`!ok`) incrémente le
  compteur de module `lateWritesRejected` exporté en lecture par le store.
- **SM6** : `updateMissionState(id, tenant, terminalState, {report})` retourne
  `{ok:false, reason:"incomplete_report"}` si
  `reportCoversAllDeclaredSteps` est faux — à condition que la déclaration
  soit lisible (mode mémoire/DB). Non applicable aux transitions non
  terminales.
- **SM7** : le dispatch d'outil applique `min(budget étape, budget mission
  restant, tool.timeoutMs si défini)` ; le résultat d'un dispatch dont le
  verdict est `uncertain` est journalisé `uncertain` et NOURRIT les
  dépendances en `blocked` (une issue inconnue ne propage pas un succès).
- **SM8** : `withTimeout` conserve sa signature existante (Callers LOT 1–16
  non cassés) ; la détection de coopérativité passe par une nouvelle fonction
  `withTimeoutTracked` (retournant `DispatchOutcome`) que le dispatch du
  LOT 17 utilise seule.

## Non-régression

Les exports actuels consommés par les tests (TERMINAL_STEP_STATES,
STEP_VALID_TRANSITIONS via step-journal ; OrchMissionState, VALID_* via
orchestrated-store) restent accessibles sous les mêmes noms (ré-export).
