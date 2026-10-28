# Data Model: LOT 17 — Machine à états centralisée

Source unique de vérité des transitions : `src/lib/kernel/state-machine.ts`.
Les trois consommateurs (orchestrator, orchestrated-store, step-journal)
l'importent ; aucune table de transition ne doit plus exister ailleurs.

## 1. États de mission (inchangés, désormais centralisés)

`pending · running · cancel_requested · succeeded · partial · failed ·
blocked · timed_out · cancelled`

Terminaux (immuables) : `succeeded, partial, failed, blocked, timed_out,
cancelled`.

Transitions (existantes, préservées) :

| source | cibles autorisées |
|--------|-------------------|
| pending | running, cancel_requested, cancelled, failed, blocked |
| running | cancel_requested, succeeded, partial, failed, blocked, timed_out, cancelled |
| cancel_requested | cancelled, succeeded, partial, failed, blocked, timed_out |
| (terminaux) | ∅ |

**Nouvelle règle LOT 17 (FR-004)** : une écriture vers un état terminal de
mission n'est légale par `updateMissionState` que si le `patch.report` fourni
contient un résultat pour CHAQUE étape déclarée dans la déclaration de
mission (validation `reportCoversAllDeclaredSteps(def, report)` — sinon refus
`reason: incomplete_report`). Le chemin LOT 7–16 existant satisfait déjà
cette condition par construction ; la garde la rend structurelle.

## 2. États d'étape — journal (étendus)

`pending · running · succeeded · failed · blocked · cancelled · uncertain`

- `cancelled` : arrêt DÉMONTRÉ (annulation coopérativement honorée, ou étape
  jamais démarrée d'une mission annulée).
- `uncertain` : NOUVEAU — issue inconnue (outil non coopératif : le signal a
  été aborté mais l'opération a terminé d'elle-même, ou timeout pendant une
  opération externe sans preuve d'arrêt).
- `blocked` : sens strict conservé — bloqué par dépendance ou réconciliation.

Terminaux : `succeeded, failed, blocked, cancelled, uncertain`.

Transitions :

| source | cibles autorisées |
|--------|-------------------|
| pending | running, blocked, cancelled |
| running | succeeded, failed, blocked, cancelled, uncertain |
| (terminaux) | ∅ — aucune écriture tardive, refus `already_terminal:*` |

## 3. États d'étape — moteur orchestrator (étendus)

`PENDING · READY · RUNNING · SUCCEEDED · FAILED · BLOCKED · SKIPPED ·
TIMED_OUT` + NOUVEAUX `CANCELLED · UNCERTAIN`

| source | cibles |
|--------|--------|
| PENDING | READY, BLOCKED, SKIPPED, CANCELLED |
| READY | RUNNING, BLOCKED, SKIPPED, CANCELLED |
| RUNNING | SUCCEEDED, FAILED, TIMED_OUT, CANCELLED, UNCERTAIN |
| (terminaux) | ∅ |

## 4. Mapping verdict → journal (`verdictToJournalState`)

| StepState moteur | StepJournalState | condition |
|------------------|------------------|-----------|
| SUCCEEDED | succeeded | — |
| FAILED | failed | — |
| BLOCKED | blocked | — |
| SKIPPED | cancelled | jamais démarrée, mission annulée |
| CANCELLED | cancelled | arrêt démontré (coopératif) |
| TIMED_OUT | uncertain | timeout = effets externes possibly achevés — **plus mappé sur blocked** (changement D2 ; la politique conservatrice devient explicite) |
| UNCERTAIN | uncertain | non-coopératif observé (D3) |
| RUNNING/PENDING | (null) | pas d'écriture terminal |

`mapStepState` (orchestrated-store) est supprimé au profit de ce mapping
central.

## 5. Verdict de dispatch (résultat observable de `withTimeout`)

```
DispatchOutcome =
  | { kind: "done", value }                       // achevé avant/indépendamment de tout abort
  | { kind: "cancelled-confirmed" }               // abort externe + rejet coopératif (code canceled)
  | { kind: "timeout-confirmed" }                 // deadline + rejet coopératif (code timeout)
  | { kind: "uncertain", reason: "ignored-abort" | "ignored-timeout", lateResult?: unknown }
```

`uncertain` : la promesse s'est résolue (ou est restée pendante) APRÈS abort,
ou a rejeté d'une erreur autre que le motif d'abort. Le `lateResult` n'est
JAMAIS persisté comme succès (principe : pas d'écrasement ; l'incertitude
interdit aussi de revendiquer le résultat).

## 6. Incohérences mission↔journal (détection D5)

`detectMissionJournalInconsistencies(missionState, journalRows, declaredStepIds)`
retourne une liste typée :

| code | condition | traitement réconciliation |
|------|-----------|---------------------------|
| `terminal_mission_open_steps` | mission terminale ∧ ∃ step pending/running | mission `cancelled` : pending → `cancelled` ; autres terminaux : pending/running → `blocked` (garde WHERE state) ; consigné ; JAMAIS relancé |
| `running_mission_all_steps_terminal` | mission running/cancel_requested ∧ toutes steps terminales ∧ steps declared couverts | mission → `blocked` error `journal_mismatch` (pas de devinette de terminal) |
| `missing_step_records` | ∃ declared step sans ligne journal | consigné seulement (la création a posteriori mentirait sur l'exécution) |

## 7. Invariants globaux (testés)

- SM1 : aucune transition hors table n'est écrite (unit + SQL guard).
- SM2 : un état terminal (mission ou étape) est immuable — tout écrit tardif
  renvoie `already_terminal:*` et est compté (`lateWritesRejected`).
- SM3 : `uncertain` n'est jamais produit pour un outil coopératif dont le
  rejet porte le motif d'abort, et jamais mappé vers `failed`/`cancelled`.
- SM4 : aucune réexécution automatique : `reconcileStale*` ne produisent que
  `blocked`/`cancelled`, jamais `pending→running`.
- SM5 : toute écriture journal/store porte `tenant_id` dans le WHERE.
- SM6 : mission terminal écrit seulement si report couvre toutes les étapes
  déclarées (FR-004).
- SM7 : le `timeoutMs` déclaré d'un outil borne réellement son exécution
  (FR-010).
