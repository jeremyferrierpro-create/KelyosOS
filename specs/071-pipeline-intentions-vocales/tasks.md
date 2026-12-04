# Tasks: Pipeline d'intentions vocales (pré-LLM → action)

**Input**: Design documents from `/specs/071-pipeline-intentions-vocales/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/intent-pipeline.md, quickstart.md

**Organization** : la spec n'a pas de sections « User Story » — les
phases ci-dessous sont découpées par **groupes de FR** (équivalent US,
ordonnés par priorité de déblocage). Chaque phase est un incrément
testable indépendamment.

## Phase 1 — Setup

- [x] T001 Vérifier l'absence de hooks `.specify/extensions.yml` et créer `specs/071-pipeline-intentions-vocales/tasks.md` (ce fichier)

## Phase 2 — Fondations (bloquant pour US1)

- [x] T002 [P] Définir les types purs `VoiceIntent` (9 intentions liste fermée), `VoiceRoute`, `IntentDecision`, `ProactiveEvent`, `ProactiveSnapshot` dans `src/lib/voice/intent-router.ts` selon data-model.md (intent ≤ 80 car., params ≤ 8 clés / ≤ 120 car./valeur)
- [x] T003 [P] Définir les types purs proactivité dans `src/lib/voice/proactivity.ts` selon data-model.md (`ProactiveEvent.event` union `approval_stale|routine_failed|agenda_soon`, `severity` `high|normal`)
- [x] T004 Écrire les fixtures de test du routeur (énoncés FR classés + cas limites : vide→conversation conf 0, ambigu→conversation, score faible→jamais action) dans `src/lib/voice/intent-router.test.ts` — test-first (constitution V)

## Phase 3 — US1 : Couche d'intention + routage (FR-001/002/003) — priorité max

**But** : chaque transcription est classée puis routée ; le LLM
généraliste ne voit que la conversation.
**Test indépendant** : `npx vitest run src/lib/voice/intent-router.test.ts` + SC-001 (« ouvre le CRM » → action directe, 0 appel LLM généraliste, journal du tour).

- [x] T005 [US1] Implémenter `classifyIntent(transcript, ctx?)` dans `src/lib/voice/intent-router.ts` : scoring déterministe à motifs bornés (exact/ préfixe/regex bornée), confiance 0..1 monotone du score, seuils `INTENT_THRESHOLDS` (action > default), fail-safe → `conversation`, extraction `params` bornée (app name, query) — contrat C-1
- [x] T006 [US1] Couvrir les 9 intentions dans le lexique : `control.stop` (« stop », « tais-toi », « silence »), `action.app`, `action.system`, `meta.briefing`, `meta.debriefing`, `meta.memory`, `create.content`, `question.knowledge`, `conversation` — motifs FR prioritaires, non-match → conversation
- [x] T007 [US1] Journaliser chaque décision dans VoicePanel via `auditTurn` existant : `intent="router:<intent>"`, `decision="route:<VoiceRoute>"`, `latencyMs` stt/intent/llm/tts cumulés — SC-007
- [x] T008 [US1] Insérer le routeur dans `src/components/os/VoicePanel.tsx` après transcription STT et avant converse/realtime : router `local`→stopSpeech, `catalog`→toolcall-bridge/app-actions existant, `briefing`/`memory`→intents spec 070/068, `brain-content`→`/api/brain/ollama` prompt contenu, `question.knowledge`→`web_search` catalogue puis brain, `converse`→comportement actuel
- [x] T009 [US1] Garantir FR-003 : demandes multi-étapes → passage planification via planner gouverné existant quand pertinent, chaque étape journalisée ; jamais d'exécution multi-étapes sans journal
- [x] T010 [US1] Préserver `clarification.ts` : intention incertaine ou catalogue ambigu → question de clarification bornée (SC-006), jamais d'action devinée

## Phase 4 — US2 : Fluidité de la parole (FR-004/008) — priorité max

**But** : barge-in < 300 ms sur les deux voies TTS, « stop » prioritaire,
tour affiché conservé, réponses orales formulées.
**Test indépendant** : E2E `voice-bargein`/`voice-stop` (SC-002/003/004).

- [x] T011 [P] [US2] Implémenter `stopSpeech()` unifié dans `src/components/os/VoicePanel.tsx` : `response.cancel` si realtime ouvert + abort stream `/api/voice/speak` + `pause()`/reset audio actif + vidage file TTS — idempotent, < 300 ms (contrat C-2)
- [x] T012 [US2] Brancher le barge-in : VAD `speech-start` → `stopSpeech()` immédiat pendant toute énonciation (voie speakLocal ET realtime) — SC-002
- [x] T013 [US2] Priorité `control.stop` : « stop »/« tais-toi » détecté par le routeur → `stopSpeech()` avant toute autre route, session conservée — SC-003
- [x] T014 [US2] Persistance du tour affiché : `turnReply` reste visible ≥ fin audio estimée + 3 000 ms (timestamp de fin à la planification TTS) ; question visible pendant l'écoute — SC-004
- [x] T015 [US2] Compactage oral déterministe : transform pur `oralize(text)` dans `src/lib/voice/` (suppression markdown/listes à la lecture) branché avant `speakLocal` — FR-008 niveau 1
- [x] T016 [US2] Passage « oralise » brain pour réponses > budget après compactage : prompt court ≤ 4 phrases via `/api/brain/ollama`, texte complet conservé affiché — FR-008 niveau 2 ; tests `speech-budget`/oralize dans `src/lib/voice/`

## Phase 5 — US3 : STT auto-start + honnêteté d'état (FR-005/006/009) — priorité moyenne

**But** : STT VoiceStudio vérifié/relancé borné ; échec STT annoncé ;
latence perçue < 1,5 s ; `/api/voice/status` expose chaque maillon.
**Test indépendant** : SC-005 + `curl /api/voice/status` blocs enrichis.

- [x] T017 [US3] Vérifier `scripts/launch.ts` : health-check + relance bornée VoiceStudio `:3900` au lancement (existant — confirmer, pas réécrire) ; documenter dans le code si déjà couvert
- [x] T018 [US3] Échec STT → état `unavailable` nommé dans VoicePanel : message + action corrective, mode dégradé realtime **annoncé** (« reconnaissance indisponible ») — FR-005/FR-009, jamais de repli silencieux
- [x] T019 [US3] Accusé immédiat : état orb « j'écoute » + accusé local dès réception transcription, avant routage — FR-006
- [x] T020 [US3] Enrichir `src/app/api/voice/status/route.ts` : payload `{ stt, intent, router, tts, realtime }` selon contrat C-3 (champs existants conservés, états `ready` uniquement pour modules purs)
- [x] T021 [US3] Bornes conversation : timeouts outillage existants vérifiés, file non-bloquante — la conversation ne se bloque jamais sur un outil (FR-006)

## Phase 6 — US4 : Proactivité gouvernée (FR-007) — priorité moyenne

**But** : Kelyos peut prendre la parole sur événement à fort signal,
borné et journalisé.
**Test indépendant** : fixtures proactivity + sonde live ( événement synthétique → parole unique, budget épuisé → silence ).

- [x] T022 [US4] Implémenter `evaluateProactivity(snapshot, budget)` dans `src/lib/voice/proactivity.ts` : liste d'événements fermée (`approval_stale`, `routine_failed`, `agenda_soon`), seuils déclarés, budget 3/h glissant, retour `null` par défaut — PUR, test-first
- [x] T023 [US4] Câbler l'évaluateur dans VoicePanel : collecte snapshot depuis routes gouvernées existantes (approbations, routines, agenda) à cadence ≥ 5 min ; décision `null` = silence
- [x] T024 [US4] Énonciation proactive : texte borné via prompt dédié, `speakLocal` + affichage tour `intent="proactive.<event>"` kind `utterance` (R-5) ; chaque proactivité journalisée — FR-007
- [x] T025 [US4] Tests `src/lib/voice/proactivity.test.ts` : budget épuisé→null, événement hors liste→null, sévérité/seuils, déterminisme

## Phase 7 — Polish & transverse

- [x] T026 [P] Sonde live `scripts/check-voice-intent.ts` : rejoue fixtures STT-texte → classifyIntent → route + vérifie journal `kernel_voice_turns` (intent/decision/latencyMs), compte PASS/FAIL, résidu 0 — quickstart §2
- [x] T027 [P] E2E `e2e/voice-bargein.spec.ts` + `e2e/voice-stop.spec.ts` : mesure horloge < 300 ms, session conservée, affichage ≥ fin+3 s — SC-002/003/004
- [x] T028 Vérifier `tsc --noEmit` EXIT 0 + `eslint` 0 erreur sur fichiers touchés
- [x] T029 Rejouer suite vitest voix `npx vitest run src/lib/voice/` (non-régression : catalog-voice, toolcall-bridge, clarification, speech-budget, turn-audit)
- [x] T030 `node .aidf/bin/aidf.mjs evidence add` + mise à jour REGISTRE P099 + commit

## Dependencies

```
T002-T004 (fondations) ──► US1 T005-T010 ──► US2 T011-T016 (stopSpeech partagé)
                                    │
                                    ├──► US3 T017-T021 (indépendant à part)
                                    └──► US4 T022-T025 (indépendant à part)
Toutes ──► Polish T026-T030
```

US2 dépend de US1 pour `control.stop` via routeur (T013) ; US3/US4
sont parallélisables entre elles et avec US1/US2 (fichiers disjoints
sauf VoicePanel — US3/US4 sections séparées du même fichier, à
séquencer si conflit de merge).

## Parallel examples

- T002 ∥ T003 ∥ T004 (types + fixtures, fichiers distincts)
- T011 ∥ T015 ∥ T016 (stopSpeech / oralize / prompt — zones distinctes)
- T017 ∥ T020 ∥ T022 ∥ T025 (launch.ts / status route / proactivity lib+test)

## MVP

**US1 + US2** = le cœur débloquant (intention→action + fluidité) —
suffit à prouver SC-001/002/003/006/007. US3/US4 sont des incréments
indépendants livrables ensuite.

## Journal d'implémentation — 29/11/2026

**Livré (cœur débloquant US1+US2 + proactivité)** : intent-router pur
(9 intentions, fail-safe conversation, audit `router:*`/`route:*`),
stopSpeech unifié <300 ms, barge-in VAD existant conservé, « stop »
déterministe prioritaire, tour affiché conservé ≥ fin+3 s (scheduleTurnHide),
oralizeForSpeech (FR-008 niveau 1) dans pumpTts, /api/voice/status enrichi
(intent/router), proactivity.ts pure + poller 5 min (routine_failed +
agenda_soon ; approval_stale=0 déclaré — pas de route plate datée),
lastRunStatus joint dans GET /api/routines. 39 tests unitaires verts,
tsc EXIT 0, eslint 0 erreur.

**Reste ouvert** (analyze 04/12 — T026-T030 cochées depuis) : ~~T009~~,
~~T016~~, ~~T017-T019/T021~~ — **toutes soldées 30/11** :
- T009 : `meta-plan.ts` (détection + split ≤4 étapes, conservateur) +
  `runMetaPlan` dans VoicePanel — chaque étape rejouée dans le pipeline
  gouverné et journalisée (`meta.step.N` / `router:meta.plan`). Choix
  documenté : `planMission` non pertinent (outils d'orchestration ≠
  intentions vocales) — la décomposition déterministe + exécution
  gouvernée par étape couvre FR-003.
- T016 : `needsOralizeLlm`/`buildOralizePrompt` (seuil 560 car.) +
  `oralizeViaBrain`/`speakBrainAnswer` — oral reformulé ≤4 phrases via
  /api/brain/ollama, texte INTÉGRAL affiché (`speakLocal` displayText).
- T017 : vérifié — `ensureVoiceStudioBackend()` (launch.ts) = sonde
  /health + relance bornée opt-out au boot ; commentaire spec ajouté.
- T018 : échec STT → `setError` nommé une fois (VoiceStudio :3900 /
  KELYOS_STT_URL) + `auditTurn stt-unavailable` ; repli audio annoncé.
- T019 : accusé parlé « J'écoute, je réfléchis… » sur le chemin lent
  (cerveau/méta) ; orbe thinking + question affichée = accusé visuel
  immédiat ; intents locaux <1,5 s sans double voix.
- T021 : timeouts ajoutés là où ils manquaient — transcribe 30 s,
  brain 30 s, oralize 15 s (AbortSignal.timeout) ; sondes/outillage
  déjà bornés (probe.ts, os-agent-client, bridge).
Preuves : meta-plan.test.ts + speech-text.test.ts lvl2 verts,
vitest voice 364/364, tsc 0, eslint 0 erreur.

**Portes jouées 29/11** : sonde `check-voice-intent.ts` **19/19** live ;
E2E `voice-intent.spec.ts` **3/3** (status enrichi, « stop »→control.stop
affiché, « ouvre le CRM »→action.app) ; tsc 0 ; vitest voix 325/325.
SC-004 vérifié COUVERT par VoiceStage (fondu 8 s) — scheduleTurnHide
retiré (aurait été une régression). SC-002 barge-in <300 ms non
simulable en E2E (pas de device audio réel) — revue manuelle requise.
