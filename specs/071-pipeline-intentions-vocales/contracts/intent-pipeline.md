# Contracts — spec 071 Pipeline d'intentions vocales

## C-1 — Module `intent-router` (interne, client)

```ts
// src/lib/voice/intent-router.ts — PUR, aucune I/O
export function classifyIntent(
  transcript: string,
  ctx?: { now?: Date },
): IntentDecision;

export const VOICE_INTENTS: readonly VoiceIntent[];      // liste fermée
export const INTENT_THRESHOLDS: { action: number; default: number };
```

**Contrat** :
- Entrée : transcription brute (toute langue admise — les motifs FR sont
  prioritaires, l'anglais non-matché retombe sur `conversation`).
- Sortie : `IntentDecision` (data-model.md). `intent` toujours défini ;
  score action < seuil → `conversation` même si des motifs action ont
  matché faiblement.
- Déterminisme : même entrée + même `now` → même sortie (test de
  golden fixtures).

## C-2 — `stopSpeech()` (interne, VoicePanel)

```ts
// orchestre les DEUX voies de sortie
stopSpeech(): void;  // < 300 ms jusqu'au silence
```

- Si session realtime ouverte → `response.cancel`.
- Si synthèse `/api/voice/speak` en vol → abort stream + couper audio.
- File TTS locale vidée ; élément audio actif `pause()` + reset.
- Idempotent : appel sur silence = no-op silencieux.

## C-3 — Payload `/api/voice/status` (enrichi, FR-009)

```json
{
  "stt":     { "state": "ready|unavailable|declared", "backend": "voicestudio", "url": "…" },
  "intent":  { "state": "ready", "intents": 9, "version": 1 },
  "router":  { "state": "ready", "intents": 9 },
  "tts":     { "state": "ready|unavailable", "voices": ["kelyos", "…"] },
  "realtime":{ "state": "…", "url": "…" }
}
```

Champs existants conservés (rétrocompat) ; seuls les nouveaux blocs
sont ajoutés. Aucun secret, aucune URL non-loopback exposée.

## C-4 — Proactivité (interne)

```ts
// src/lib/voice/proactivity.ts — PUR
export function evaluateProactivity(
  snapshot: ProactiveSnapshot,
  budget: { hourWindowStart: number; spokenThisHour: number },
): { event: ProactiveEvent; spoken: string } | null;
```

- `ProactiveSnapshot` = faits déjà collectés par les routes gouvernées
  (approbations pending + âge, routines failed, agenda < 30 min).
- Liste d'événements **fermée** ; budget `N=3/h` glissant ; une décision
  `null` est le résultat normal (pas d'événement).

## Hors contrat (explicitement non exposé)

- Aucune route API nouvelle.
- Aucun endpoint de classification exposé — le routeur ne quitte pas
  le bundle client.
- Aucun format de journal nouveau : `kernel_voice_turns` inchangé.
