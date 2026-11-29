# Data Model — spec 071 Pipeline d'intentions vocales

## Principe

Le routeur est **sans état et sans persistance propre** : il transforme
un énoncé en une décision de routage. La seule persistance est le
**journal des tours** existant (`kernel_voice_turns` via
`turn-audit.ts`). Aucune table nouvelle n'est requise en v1 (voir R-5 :
kind `proactive` non retenu).

## Entités (types TypeScript, module pur)

### `VoiceIntent` (liste fermée)

```ts
type VoiceIntent =
  | "control.stop"
  | "action.app"
  | "action.system"
  | "meta.briefing"
  | "meta.debriefing"
  | "meta.memory"
  | "create.content"
  | "question.knowledge"
  | "conversation";
```

### `IntentDecision` (sortie du classifieur)

| Champ | Type | Règle |
|---|---|---|
| `intent` | `VoiceIntent` | toujours défini — jamais null |
| `confidence` | `number` 0..1 | monotone du score de motifs |
| `matched` | `readonly string[]` | ids des motifs qui ont matché (audit) |
| `params` | `Record<string,string>` borné | extraction légère (ex. nom d'app, query) — clés ≤ 8, valeurs ≤ 120 car. |
| `route` | `VoiceRoute` | dérivé de `intent` (table R-3) |

`VoiceRoute` = `"local" | "catalog" | "briefing" | "memory" | "brain" |
"brain-content" | "converse"`.

### `ProactiveEvent` (évaluateur proactivity.ts)

| Champ | Type | Règle |
|---|---|---|
| `event` | union fermée | `approval_stale` \| `routine_failed` \| `agenda_soon` |
| `severity` | `"high" \| "normal"` | seuils déclarés |
| `facts` | snapshot en entrée | jamais persisté tel quel |

Décision de proactivité : `null` (rien à dire) ou
`{ event, spoken: string }` — le texte parlé est produit par un prompt
borné, pas inventé côté client.

## Journal des tours (existant, réutilisé)

`turn-audit.ts` — champs déjà bornés et suffisants :

| Besoin spec | Champ existant | Valeur v1 |
|---|---|---|
| SC-007 intention détectée | `intent` (≤ 80 car.) | `router:<intent>` ou `<intent>` |
| SC-007 route prise | `decision` (≤ 24 car.) | `route:<VoiceRoute>` |
| SC-007 latences par maillon | `latencyMs` (≥ 0 borné) | stt / intent / llm / tts cumulés par tour |
| FR-007 proactivité journalisée | `kind` + `intent` | `utterance` + `proactive.<event>` (R-5) |
| FR-001 auditabilité | `excerpt` (≤ 160 car.) | transcription clippée (existant) |

**Extension éventuelle (non v1)** : kind `proactive` dans
`VOICE_TURN_KINDS` + migration CHECK — différée, réversible (R-5).

## Transitions d'état

Aucune nouvelle machine à états. Le routeur est une **fonction pure** :
`(transcript: string, now?: Date) → IntentDecision`. Le cycle de vie
d'une clarification reste celui de `clarification.ts` (inchangé,
invariant « une intention à la fois » préservé).

## Validation

- `IntentDecision.intent` ∈ liste fermée — toute autre valeur = bug
  (test unitaire de complétude).
- `confidence` ∈ [0,1] ; `params` clés/valeurs bornées.
- `matched` ne référence que des ids de motifs déclarés (pas de motif
  inventé).
- Un énoncé vide/blanc → `conversation` avec `confidence: 0`
  (fail-safe, jamais d'action).
