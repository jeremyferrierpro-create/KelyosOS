# Implementation Plan: Pipeline d'intentions vocales (pré-LLM → action)

**Branch**: `071-pipeline-intentions-vocales` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/071-pipeline-intentions-vocales/spec.md`

## Summary

Insérer une **couche d'intention déterministe et bornée** entre la
transcription STT et le LLM conversationnel : chaque énoncé est classé
(intent + confiance) puis routé vers le moteur spécialisé existant —
contrôle local (stop/barge-in), action catalogue #09, méta
(briefing/mémoire), création de contenu, question-savoir, ou
conversation. Le LLM généraliste n'est plus sollicité que pour la
conversation. En parallèle : fluidité de la parole (barge-in < 300 ms
sur les deux voies TTS, « stop » prioritaire, tour affiché conservé),
STT VoiceStudio auto-vérifié (amendement 29/11), proactivité gouvernée
bornée, passage de formulation orale, statut pipeline enrichi.

## Technical Context

**Language/Version**: TypeScript strict, Next.js 16 App Router, React 19,
Node.js (runtime `nodejs` pour les routes)

**Primary Dependencies**: modules existants réutilisés — `catalog-voice.ts`
+ `toolcall-bridge.ts` (catalogue fermé #09), `app-actions.ts` (exécution
read/write), `clarification.ts` (ambiguïté bornée), `speech-budget.ts`
(budget de parole), `turn-audit.ts` (journal des tours, kinds fermés),
`memory-recall.ts`/`memory-store.ts` (mémoire 068), `briefing` intents
(spec 070), `os-policy.ts`/`os-launcher.ts` (actions système), Ollama
`converse` via `/api/brain/ollama` (conversation), VoiceStudio `:3900`
(STT, amendement), Piper `:3781` + `/api/voice/speak` (TTS locale),
llama-server `:8080` + bridge `:3778` (voie realtime, fallback déclaré)

**Storage**: PostgreSQL Neon — aucune table nouvelle prévue ; journal des
tours via `kernel_voice_turns` existant. **Une** extension possible :
ajouter le kind `proactive` à `VOICE_TURN_KINDS` (CHECK base à migrer,
migration additive `0052`) — décision en research.md R-5.

**Testing**: vitest (unitaires purs du routeur + fixtures d'énoncés FR),
playwright (E2E voix : barge-in, stop, affichage), sondes live
`scripts/check-voice-*.ts` existantes + nouvelles, `race-atomicity.mjs`

**Target Platform**: Windows, app locale `127.0.0.1:3777`

**Project Type**: web-app (Next.js full-stack + bureau OS React +
sidecars Python/Node locaux)

**Performance Goals**: classification d'intention < 50 ms (règles
déterministes, zéro I/O) ; intention locale perçue < 1,5 s (FR-006) ;
barge-in silence < 300 ms (FR-004/SC-002) ; briefing/proactivité sans
blocage de la conversation (file bornée)

**Constraints**: classification 100 % locale et déterministe en v1 —
aucun classifieur ML non mesuré ; intention incertaine → conversation
(jamais d'action devinée) ; toutes les actions applicatives/système sous
#09 inchangé ; aucune écriture hors journal des tours ; secrets jamais
journalisés ; borne dure sur proactivité (N/h, événements déclarés)

**Scale/Scope**: 1 tenant réel ; ~6 intentions ; ~15 apps dock ;
~10 sources proactives déclarées ; fenêtre VoicePanel unique

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principe | Verdict | Motif |
|---|---|---|
| I — Atomicité | PASS | Aucune machine à états nouvelle ; la clarification existante (`clarification.ts`) garde son invariant une-intention-à-la-fois. Le routeur est pur et sans état. |
| II — Reprise conservatrice | PASS | Routeur sans état → rien à réconcilier ; proactivité = événements à débit borné, une interruption manquée n'est jamais rattrapée en rafale. |
| III — Isolation tenant | PASS | Aucune route nouvelle sans `runGuarded`/`requireScope` ; les actions routées passent par les chemins gouvernés existants (#09, session mintée). |
| IV — Erreurs exposées | PASS | Intentions et routes journalisées dans `turn-audit` (champs bornés existants) ; erreurs = codes bornés, jamais de stack. |
| V — Test-First | PASS | `intent-router.ts` est un module pur → tests unitaires fixtures AVANT implémentation ; E2E barge-in/stop mesuré sur horloge. |
| VI — Additif | PASS | VoicePanel conserve tous les chemins existants (realtime fallback, speakLocal, catalogue) ; le routeur s'insère en amont sans suppression ; kinds de tour étendus additivement. |
| VII — Discipline git | PASS | Un chantier = une feature Spec Kit ; preuves par tests + sondes live nommées. |

**Verdict global : PASS — aucun écart à justifier.**

## Project Structure

### Documentation (this feature)

```text
specs/071-pipeline-intentions-vocales/
├── plan.md              # ce fichier
├── research.md          # Phase 0 — décisions R-1..R-8
├── data-model.md        # Phase 1 — entités et transitions
├── contracts/
│   └── intent-pipeline.md  # contrat du routeur + payload /api/voice/status
├── quickstart.md        # Phase 1 — validation de bout en bout
└── tasks.md             # /speckit.tasks (hors scope de ce plan)
```

### Source Code (repository root)

```text
src/lib/voice/
├── intent-router.ts          # NOUVEAU — classifieur pur borné (R-1)
├── intent-router.test.ts     # NOUVEAU — fixtures FR/ambiguïté
├── proactivity.ts            # NOUVEAU — évaluateur pur d'événements (R-5)
├── proactivity.test.ts       # NOUVEAU
├── speech-budget.ts          # existant — réutilisé (FR-008)
├── turn-audit.ts             # existant — kinds + éventuel "proactive"
└── ... (catalog-voice, toolcall-bridge, app-actions, clarification,
      memory-*, briefing intents, os-*, vad, tts : inchangés)

src/components/os/
└── VoicePanel.ts
    # insertion du routeur post-STT ; stopSpeech() unifié ;
    # persistance du tour affiché ; accusé « j'écoute »

src/app/api/voice/status/route.ts
    # payload enrichi : { stt, intent, tts, router } (FR-009)

scripts/
├── check-voice-intent.ts     # NOUVEAU — sonde live routeur+tour
└── launch.ts                 # vérif auto-start VoiceStudio (FR-005)

drizzle/
└── 0052_voice_turn_proactive.sql  # SEULE SI kind "proactive" retenu (R-5)
```

**Structure Decision** : Option 1 — projet unique existant ; tout le
code nouveau vit dans `src/lib/voice/` (côté client, bundlé avec
VoicePanel) sauf la sonde `scripts/` et la route status existante.
Aucune route API nouvelle : le routeur est purement local, les actions
empruntent les routes gouvernées déjà en place.

## Complexity Tracking

> Aucun écart de constitution — section vide.
