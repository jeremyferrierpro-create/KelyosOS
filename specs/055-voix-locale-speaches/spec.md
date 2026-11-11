# Spec — Voix locale Speaches (STT faster-whisper + TTS Kokoro)

- **Unité** : `specs/055-voix-locale-speaches` · chantier **C-128** · index **P079**
- **Admission** : 11/11/2026, sur demande explicite du propriétaire : « Remplacer la chaîne par
  Speaches… STT faster-whisper medium int8, TTS Kokoro-82M voix ff_siwis, API OpenAI-compatible,
  loopback-only » (audit web des solutions vocales locales exécuté le même jour).
- **Débloque** : la condition d'entrée de **P060** (`specs/026`, voix continue locale) — mesure du
  29/10 : « whisper/faster-whisper/kokoro/piper/ffmpeg absents, aucune voie :8000 ne répond ».
  Le moteur local exigé **existe désormais et répond** ; le périmètre continu/barge-in de P060
  reste une unité à part.

## 1. Contexte mesuré

- La reconnaissance Web Speech (`src/lib/voice.ts`) dépend du service du navigateur : en session
  réelle elle reste muette indéfiniment (ni résultat, ni erreur, ni fin) — l'orbe affiche
  « Écoute… » sans issue. Mesuré en E2E headless : clic micro → état `listening` > 20 s, aucun
  événement (avant correctif).
- Le TTS local existait en deux maillons : sidecar NeuTTS `127.0.0.1:8765` (installé et prouvé
  le 11/11 : `/health` 200, `/speak` WAV 24 kHz valide) puis repli `speechSynthesis`.
- Audit web du 11/11 : **Speaches** (ex faster-whisper-server, MIT) = « Ollama de la voix » —
  STT faster-whisper + TTS Kokoro/Piper, API OpenAI-compatible, CPU ok. Kokoro-82M : Apache-2.0,
  voix française `ff_siwis`, ONNX ~80-326 Mo.

## 2. Exigences

- **FR-001** — STT local prioritaire : `getUserMedia` + `MediaRecorder` + VAD d'énergie côté
  client (silence 1,4 s clôt, 6 s sans voix rend la main, 20 s borne dure), transcription par
  `POST {voice}/v1/audio/transcriptions` (`model=Systran/faster-whisper-medium`, `language=fr`).
- **FR-002** — TTS local prioritaire : `POST {voice}/v1/audio/speech`
  (`model=speaches-ai/Kokoro-82M-v1.0-ONNX`, `voice=ff_siwis`, `response_format=wav`), joué via
  `AudioContext`. Ordre : Speaches → sidecar NeuTTS legacy → `speechSynthesis` (repli assumé,
  moteur déclaré).
- **FR-003** — Même contrat d'erreurs que `listen()` : `RecognitionFailure` code + message
  français + `fatal`. `getUserMedia` refusé → `not-allowed` ; pas de micro → `audio-capture` ;
  service injoignable → `network` ; aucun son → `no-speech`.
- **FR-004** — Bouclage uniquement : `127.0.0.1`/`localhost`/`[::1]`, URL surchargeable par
  `NEXT_PUBLIC_KELYOS_VOICE_URL` / `NEXT_PUBLIC_KELYOS_TTS_URL`, refus nommée sinon.
- **FR-005** — Web Speech conservé en repli STT quand il existe ; la sonde `localSttSupported`
  est mémoïsée et retentable (un service mort ne condamne pas la session).
- **FR-006** — Écoute bornée : un service de reconnaissance muet ne peut plus laisser l'orbe sur
  « Écoute… » — timeout d'inactivité 12 s dans `listen()` → erreur `timeout` **fatale** et dite.
- **FR-007** — Honnêteté des libellés : `(moteur du navigateur, local indisponible)` disparaît
  dès qu'un moteur local répond ; la notice de confidentialité dit « rien ne quitte la machine »
  quand STT **ou** TTS local est actif.
- **FR-008** — Rien n'est persisté : ni audio, ni transcription, ni historique (blob = durée
  d'une requête).
- **FR-009** — Gouvernance inchangée : micro = geste explicite, aucun envoi automatique, aucune
  écriture, aucune portée nouvelle, aucune route nouvelle.

## 3. Critères d'acceptation

- **SC-001** — `POST /v1/audio/transcriptions` sur audio français réel rend la transcription
  (mesuré : `samples/juliette.wav` → texte FR correct, faster-whisper medium int8 CPU).
- **SC-002** — `POST /v1/audio/speech` Kokoro `ff_siwis` rend un WAV 24 kHz valide
  (mesuré : 200, 47 Ko).
- **SC-003** — E2E `e2e/voice-e2e.spec.ts` : 8/8 — orbe, capacités, session, Speaches /health
  + modèles STT/TTS listés, sidecar legacy, clic micro = résultat nommé, libellé FR.
- **SC-004** — `tsc --noEmit` EXIT 0 ; vitest voix + capabilities vert sans régression.
- **SC-005** — Sans service local, le comportement navigateur + messages FR est inchangé
  (repli assumé, jamais de silence).

## 4. Hors périmètre (dit)

- Écoute continue mains libres, barge-in TTS↔STT avancé = **P060** (`specs/026`), débloquée côté
  moteur mais non couverte ici.
- Voice cloning, streaming temps réel, STT autres langues.
- Remplacement de la grammaire fermée / des routes gouvernées : aucun changement.
- Service lancé manuellement (processus détaché) ; l'auto-démarrage Windows n'est pas livré.

## 5. Décisions

- **D-1** Speaches auto-hébergé plutôt que service navigateur : la preuve « micro incompris »
  disparaît avec la dépendance au service du navigateur.
- **D-2** faster-whisper `medium` int8 : compromis FR/CPU mesuré dans l'audit (small perd les
  accents/français québécois, large-v3 trop lourd pour CPU seul).
- **D-3** Kokoro `ff_siwis` : Apache-2.0 sans condition de revenu (NeuTTS nano = licence
  conditionnelle) ; sidecar NeuTTS conservé en repli, pas supprimé.
- **D-4** VAD côté client (énergie) : aucune dépendance serveur, silence 1,4 s / 6 s sans voix /
  20 s max — une prise de parole est un lot, pas un flux.
- **D-5** Timeout `listen()` = issue fatale : un service muet ne se réessaie pas en boucle.
