# Data Model : Feature 009 — Reconstruction d'audit vérifiable (#24)

> **AUCUNE table, AUCUNE migration.** #24 est une **projection pure et en lecture seule** de journaux **déjà existants et PROVEN**. Ce document formalise les **types de sortie** de `reconstructAudit` (client-safe), pas un schéma de persistance.

## 1. Sources lues (existantes, non modifiées)

| source | table / port | statut | rôle pour #24 |
|---|---|---|---|
| Journal de mission | `kernel_mission_events` (`missionstore.listEvents`, newest-first) | **PROVEN** (Operator Core `addEvent` sur chaque CAS) | matière première de la chaîne |
| Mission courante | `kernel_missions` (`getForTenant` → `MissionRecord`) | **PROVEN** | `state` courant (contrôle de divergence) + `error` (terminal résumé) |
| Approbations | `kernel_mission_approvals` (`ApprovalStore.listForMission`) | **PROVEN-LIVE** (Feature 008) | enrichissement additif des décisions humaines |

> Machine de référence pour la légalité des transitions : **`canTransition`/`MissionState`** (`src/lib/kernel/mission.ts`) — la même autorité que l'`Operator Core`. `OrchMissionState`/`state-machine.ts` **hors périmètre**.

## 2. Types de projection (sortie de `reconstructAudit`)

### `AuditEntry` (une ligne de la chaîne, origine cycle de vie)
| champ | type | sens |
|---|---|---|
| `seq` | number | rang **chronologique** (0-based) après tri (`at` asc, puis `id` asc) |
| `at` | string (ISO) | horodatage de l'événement |
| `type` | `MissionEvent["type"]` | `created`/`started`/`cancelled`/`completed`/`failed`/`approval_required`/`approved`/`denied` |
| `fromState` | `MissionState \| null` | état de départ (`null` pour `created`) |
| `toState` | `MissionState` | état d'arrivée |
| `correlationId` | string | corrélation portée par la ligne (contrôle FR-006) |
| `origin` | `"lifecycle"` | discriminant d'origine (extensible ; V1 = lifecycle uniquement dans `entries`) |

### `AuditIssue` (écart typé — jamais une exception)
| champ | type | sens |
|---|---|---|
| `code` | `"gap" \| "illegal_transition" \| "state_divergence" \| "missing_correlation" \| "empty_journal"` | nature de l'incohérence |
| `seq?` | number | index de la ligne en cause (si applicable) |
| `detail` | string | description **assainie**, non technique de préférence |

### `AuditApprovalView` (décision #09 assainie — additif)
| champ | type | sens |
|---|---|---|
| `tool` | string | outil concerné (ex. `file.write`) |
| `risk` | `RiskTier` | palier figé à la demande |
| `status` | `"pending" \| "approved" \| "denied" \| "expired"` | état de la décision |
| `requestedAt` | ISO | horodatage demande |
| `decidedAt` | ISO \| null | horodatage décision (null si pending) |

> **Jamais** `argsHash`, **jamais** `requestedBy`/`decidedBy` (identifiants internes), **jamais** le contenu des arguments.

### `AuditTerminal` (résumé terminal assaini)
| champ | type | sens |
|---|---|---|
| `state` | `MissionState` | état courant |
| `code?` | string | de `mission.error.code` si échec (déjà structuré) |
| `message?` | string | de `mission.error.message` si échec (public, jamais de fuite interne) |

> `result` d'outil **jamais** recopié (contenu sensible). Mission non terminale → `{ state }` seul.

### `AuditTrail` (document de sortie)
```
{
  missionId: string
  correlationId: string                       // = mission.correlationId
  entries: AuditEntry[]                        // chaîne ordonnée (FR-002)
  approvals: AuditApprovalView[]               // additif #09 (peut être vide)
  terminal: AuditTerminal                        // résumé assaini
  verdict: { consistent: boolean, issues: AuditIssue[] }  // FR-007 honnête
  attestationHash: string                       // SHA-256 hex canonique borné (FR-008)
}
```

## 3. Invariants

- **Continuité** : `entries[0].fromState === null && entries[0].toState === "queued"` ; ∀ i>0, `entries[i].fromState === entries[i-1].toState` (sinon `gap`).
- **Légalité** : ∀ i>0 avec `fromState !== null`, `canTransition(fromState, toState)` (sinon `illegal_transition`).
- **Convergence** : `entries.at(-1).toState === mission.state` (sinon `state_divergence`).
- **Corrélation** : ∀ i, `entries[i].correlationId.trim() !== ""` (sinon `missing_correlation`).
- **Journal non vide** : `entries.length > 0` (sinon `empty_journal` → `consistent=false`).
- **Honnêteté** : `verdict.consistent === (verdict.issues.length === 0)` — jamais l'un sans l'autre.
- **Déterminisme d'attestation** : `attestationHash` = SHA-256 hex de la forme canonique **triée** (`at`,`id`) et **bornée** des lignes ; indépendantly de l'ordre d'arrivée en entrée ; même ensemble → même empreinte ; un ajout/altération → empreinte différente.
- **Additivité #09** : `approvals` reflète exactement `listForMission` (assaini) ; une mission sans approbation → `approvals: []` (aucune section inventée).

## 4. Forme canonique de l'empreinte (définition normative)

`canonical = JSON.stringify( entries.map(e => [ e.seq, e.at, e.type, e.fromState, e.toState, e.correlationId ]) )`
(chaînes tronquées à une borne fixe si dépassement, `limit` noyau).
`attestationHash = sha256Hex(canonical)`.
Le tri d'entrée étant déterministe (§2 `seq`), la même chaîne de mission produit toujours la même empreinte, quel que soit l'ordre renvoyé par `listEvents` (newest-first en base → tri croissant ici).
