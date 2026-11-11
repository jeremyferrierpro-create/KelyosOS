# Spec — Voix continue locale : écoute mains libres, interruption, consentement

- **Unité** : `specs/026-voix-continue-locale` · chantier **C-105** · index **P060**
- **Admission** : 11/11/2026 — **condition de déblocage levée** : la mesure du 29/10 exigeait
  « un moteur local vérifié » ; Speaches (`faster-whisper-medium` + Kokoro `ff_siwis`) répond
  sur `127.0.0.1:8000` depuis le 11/11 (P079/C-128), ffmpeg présent, STT et TTS prouvés en live.
- **Suite de** : P059 / `specs/024` (voix véridique + pilotage, PROVEN-LIVE) — D10 de cette spec
  exige le **consentement explicite** avant toute écoute continue ; barge-in et écoute continue
  y étaient explicitement réservés à cette unité (024-C / G9).

## 1. Contexte mesuré

- Aujourd'hui : push-to-talk borné (20 s max, VAD énergie 1,4 s silence / 6 s sans voix),
  timeout `listen()` 12 s fatal, une prise de parole = une requête. Pas d'écoute continue,
  pas de barge-in TTS↔STT.
- Moteur disponible : STT `POST :8000/v1/audio/transcriptions` (faster-whisper medium int8),
  TTS `POST :8000/v1/audio/speech` (Kokoro `ff_siwis`), latences mesurées ~3-12 s.
- `voice/runtime.ts` gère déjà les états `idle/listening/thinking/speaking` et un mécanisme
  d'interruption partiel.

## 2. Exigences

- **FR-001** — Écoute continue **opt-in explicite** : un geste dédié (« mains libres ») active
  le mode ; il est désactivé par défaut et à chaque rechargement ; un indicateur permanent
  montre que le micro est ouvert ; un second geste le coupe instantanément.
- **FR-002** — Barge-in : pendant `speaking`, la parole détectée interrompt la synthèse en
  cours et devient la prochaine entrée — jamais de parole perdue, jamais deux voix superposées.
- **FR-003** — Tour de parole borné : chaque prise ≤ 20 s, silence 1,4 s clôt, 6 s sans voix
  rend la main, timeout global de session mains libres (ex. 5 min) avec annonce et retour
  à `idle` — jamais d'écoute infinie silencieuse.
- **FR-004** — Le pipeline reste gouverné : transcription → `run(...)` → proposition →
  approbation #09 pour les actes ; aucune écriture automatique ; aucune donnée audio
  persistée (blob = durée d'une requête, jamais écrite).
- **FR-005** — Repli honnête : si le service local est injoignable, le mode mains libres est
  **refusé nommément** (pas de repli navigateur continu non consenti) ; Web Speech reste
  push-to-talk uniquement.
- **FR-006** — Rien ne part sans consentement : l'activation mains libres est un acte
  utilisateur explicite à chaque session ; la notice de confidentialité l'annonce.
- **FR-007** — États d'UI nommés : `idle / listening / thinking / speaking / interrupting` —
  chaque transition est visible sur l'orbe ; aucune attente muette.

## 3. Critères d'acceptation

- **SC-001** — E2E : activation mains libres → état listening persistant → transcription
  nommée → réponse → barge-in coupe la parole et produit une nouvelle entrée.
- **SC-002** — Sans service local : refus nommé, mode non activé, message FR clair.
- **SC-003** — Session mains libres expirée : retour `idle` + annonce, micro refermé.
- **SC-004** — `tsc` EXIT 0, vitest voix vert, aucune route/portée/table nouvelle.

## 4. Hors périmètre (dit)

- Reconnaissance de mot-clé toujours active (« hey Kelyos ») — wake word non promis.
- Sortie audio native LFM3 (impossible via Ollama, mesuré P080).
- Multi-langue STT (fr-FR prioritaire ; la liste `language` de faster-whisper le permettrait).

## 5. Décisions

- **D-1** Consentement par session, jamais persistant (privacy-by-default, hérite D10/024).
- **D-2** VAD côté client réutilisé (aucune dépendance serveur nouvelle).
- **D-3** Barge-in = interruption matérielle (`stopLocalAudio` + `recognition.abort()`),
  l'audio en cours n'est pas mis en file.
- **D-4** Plafond de session 5 min par défaut, configurable — l'écoute longue non bornée
  est un risque, pas une feature.
