# Quickstart — validation spec 071

## Prérequis

- `next dev` sur `127.0.0.1:3777` + sidecars lancés via `kelyos.bat`
  (VoiceStudio `:3900`, TTS `:3781`, llama `:8080`, bridge `:3778`).
- Session kernel valide (cookie `kelyos_session`).

## 1. Unitaires (routeur — pur, pas de service requis)

```powershell
npx vitest run src/lib/voice/intent-router.test.ts src/lib/voice/proactivity.test.ts
```

Attendu : fixtures FR classées correctement ; « ouvre le CRM » →
`action.app` ; « stop » → `control.stop` ; phrase ambiguë →
`conversation` ; score faible → jamais d'action.

## 2. Sonde live routeur + tour

```powershell
npx tsx scripts/check-voice-intent.ts
```

Attendu : pour chaque fixture, la sonde rejoue le chemin
STT-texte → `classifyIntent` → route choisie, et vérifie que le tour
est journalisé (`intent`/`decision`/`latencyMs` présents dans
`kernel_voice_turns`). Compte de PASS/FAIL imprimé, résidu 0.

## 3. E2E fluidité (navigateur)

```powershell
npx playwright test e2e/voice-bargein.spec.ts e2e/voice-stop.spec.ts
```

- **SC-002** : parole utilisateur pendant `speakLocal` → silence
  mesuré < 300 ms, écoute reprend.
- **SC-003** : « stop » → énonciation stoppée, session conservée.
- **SC-004** : texte réponse visible ≥ fin audio + 3 s.

## 4. Honnêteté d'état

```powershell
curl http://127.0.0.1:3777/api/voice/status
```

Attendu : blocs `stt`/`intent`/`router`/`tts` présents ; un service
down est `unavailable` nommé, jamais masqué.

## 5. Critères de sortie (spec)

- SC-001 : « ouvre le CRM » → action directe, **0** appel LLM
  généraliste (vérifié dans le journal du tour).
- SC-005 : VoiceStudio down → `unavailable` + relance bornée,
  jamais 503 muet.
- SC-006 : ambiguïté → question de clarification bornée
  (`clarification.ts` inchangé).
- SC-007 : journal montre intention + route + latences par maillon.
