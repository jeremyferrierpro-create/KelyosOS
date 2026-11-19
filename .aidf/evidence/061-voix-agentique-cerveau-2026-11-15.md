# Evidence — Spec 061 (voix agentique : cerveau + transcription réelle) — 15/11/2026

## Mesures jouées

- **STT sidecar** : `ghcr.io/speaches-ai/speaches:latest-cpu` conteneur
  `kelyos-speaches`, port 8001→8000 (8000 = Laragon PHP, mesuré). `/health` OK.
  Modèle `Systran/faster-whisper-medium` installé via `POST /v1/models/{id}`.
  Transcription directe juliette.wav → FR exact (~33 s à froid, ~23 s pour
  15 s d'audio à chaud, CPU).
- **Route `/api/voice/transcribe`** : POST PCM16 16 kHz → WAV → Speaches.
  Preuve live : PCM réel (juliette.wav rééchantillonné 22050→16000) →
  `{"ok":true,"text":"Dans les zones rurales…","model":"Systran/faster-whisper-medium"}`
  en 22,9 s. 401 sans session (auth `voice:write` prouvée).
- **`/api/voice/status`** live : `stt: connected` (sonde KELYOS_STT_URL /health).
- **Boucle audio** : debug Playwright — WS :3778, session.update avec nouveaux
  tools, appends, commit, response.created, 40+ output_audio.delta, response.done.
  Transcript « Pourriez-vous préciser… » visible dans la scène.
- **Benchmark converse** (`scripts/bench-converse.ts`, 5 cas FR, think:false) :
  lfm3:1.7b 3 530 ms moyen (gardé) · qwen3:1.7b 2 373 ms (repli env) ·
  gemma4:e2b 4 900 ms · qwen3:4b 10 185 ms + raisonne en anglais → écarté ·
  lfm2.5:8b/24b hors budget VRAM.
- **Portes** : `tsc --noEmit` EXIT 0 · vitest voice+api 170/170 ·
  launch.test 48/48 · eslint 0 erreur.

## Honnêteté — NON prouvé

- `brain.answer`/`app.open`/`data.query` : handlers écrits, non exercés en
  session vocale réelle (le modèle audio doit émettre le function_call —
  non déterministe). `data.query` sur compte démo → 403 attendu (scopes).
- Consentement « oui » vocal via transcription : câblé, non rejoué en live.
- Voix/accent : non évalué (T012 ouvert).
- `mcp.connector.call` : reste `declared` (spec 062).
