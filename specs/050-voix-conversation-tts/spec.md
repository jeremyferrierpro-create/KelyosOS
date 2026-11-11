# Feature Specification: Voix conversationnelle + TTS local (050/051)

**Feature Branch**: aucune création de branche autorisée
**Created**: 2026-11-10
**Status**: Admise
**Input**: Orbe non-bloquant + Q/R Ollama par rôle + sidecar TTS NeuTTS français,
avec repli navigateur assumé. Chaque app/moteur choisit son modèle Ollama.

## User Scenarios & Testing

### User Story 1 — Parler sans perdre l'écran (P1)
L'utilisateur ouvre la voix : un panneau latéral de 380px s'affiche à droite,
le bureau reste visible et cliquable. « Plein écran » couvre tout, « Réduire »
revient au panneau. Le bouton Réglages → Voix → Overlay/Docked ouvre l'orbe
aussitôt dans la mise en page choisie.
Test indépendant : ouvrir, basculer deux fois, fermer — le bureau n'a jamais disparu
en mode docké (`data-layout="docked"`).

### User Story 2 — Converser, pas seulement commander (P1)
Hors grammaire fermée, la voix pose la question au modèle local (`POST /api/voice/ask`,
rôle `converse`, 10 tours d'historique éphémère) au lieu de refuser sec.
La réponse est affichée, lue, et le modèle nommé. Aucun outil, aucun envoi.
Test indépendant : « quelle heure est-il » → statut `refused/unknown` + réponse
conversationnelle visible et prononcée ; aucune mission créée.

### User Story 3 — Entendre une voix locale (P2)
Si le sidecar TTS (`127.0.0.1:8765`, NeuTTS nano français) répond, la voix est
locale (WAV joué). Sinon, la synthèse du navigateur lit le même texte et l'écran
le dit (`voice-tts-engine`). Test indépendant : sidecar éteint → mention
« navigateur (sidecar injoignable) », texte toujours lu.

## Requirements

### Functional Requirements
- FR-001 : orbe docké par défaut ; toggle Réduire/Plein écran dans l'orbe et Réglages.
- FR-002 : `POST /api/voice/ask` gouverné (`mission:read`), bouclage uniquement,
  modèle en liste fermée, rôle `converse|tools|code`, historique ≤ 10 tours.
- FR-003 : routage par rôle (`converse=qwen3:1.7b`, `tools=qwen3:4b`, `code=qwen2.5-coder:3b`),
  surcharge `OLLAMA_MODEL_*` validée, jamais de nom libre vers Ollama.
- FR-004 : Q/R sans exécution — la réponse qui demande d'agir rend une question
  de clarification, jamais un acte.
- FR-005 : sidecar TTS bouclage uniquement, bornes (600 caractères), WAV joué via
  AudioContext, repli navigateur déclaré, rien de persisté.
- FR-006 : statuts P059 conservés (`created/opened/refused/help/error`) ;
  la Q/R garde `refused/unknown` sans mission.
- FR-007 : aucun commit, push ni migration sans demande explicite.

### Key Entities
Tour de conversation (éphémère) ; rôle modèle ; statut TTS (sidecar/navigateur).

## Success Criteria

### Measurable Outcomes
- SC-001 : bascule docké/overlay visible et persistée ; orbe jamais rouvert au reload.
- SC-002 : phrase hors grammaire → réponse locale affichée + lue, 0 mission créée.
- SC-003 : sidecar éteint → repli navigateur nommé, texte toujours lu.
- SC-004 : portes vertes (tsc, vitest ciblé, E2E voice 4/4 conservés).

## Assumptions
Ollama tourne sur `127.0.0.1:11434` avec les 4 modèles installés.
Le sidecar NeuTTS est optionnel (`pip install neutts`, `python scripts/kelyos-tts-sidecar.py`).
 Grammmaire fermée et approbation #09 inchangées.
