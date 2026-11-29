# 071 — Pipeline d'intentions vocales (pré-LLM → action)

**Statut** : ADMISE le 20/11/2026 — retour test propriétaire : « le
système vocal doit être proactif, réactif et fluide ; aujourd'hui il
traduit juste texte↔vocal. Il faut des moteurs intelligents AVANT le
LLM : traduction d'intentions, texte→intentions, raisonnement
méta-cognition → actions exécutables, parole, texte formulé, code,
document, image. L'utilisateur ne peut pas stopper le système en
milieu de phrase ; l'affichage du tour disparaît trop tôt ».

## Contexte mesuré (audit du 20/11)

- `VoicePanel.tsx` — boucle actuelle : micro → VAD Silero → STT
  Speaches (`/api/voice/transcribe`, faster-whisper sur :8001) →
  repli audio WebSocket → **un seul appel LLM** (`converse`) →
  TTS phrase par phrase (`speakLocal` / `/api/voice/speak`).
- **STT 503 en série** dans les logs du 20/11 : Speaches ne répond
  pas sur `127.0.0.1:8001` — le repli audio prend le relais et le
  modèle « entend » mal → hallucinations et réponses EN dans une
  conversation FR. Speaches n'est **pas auto-démarré** par Kelyos.
- **Barge-in partiel** : `response.cancel` + coupure du flux existent
  sur la voie WebSocket, mais `speakLocal` (TTS locale) n'est pas
  interrompu de façon fiable — l'utilisateur ne peut pas couper
  Kelyos en pleine phrase.
- **Affichage du tour** : `turnHeard`/`turnReply` sous l'orbe —
  effacement trop rapide ; l'utilisateur veut lire ce que Kelyos dit
  pendant qu'il parle, puis garder la trace jusqu'à la fin.
- **Intention → action** : le catalogue fermé `catalog-voice.ts` +
  `toolcall-bridge` existent, mais il n'y a **pas de couche
  d'intention** en amont : le modèle devine tout en une passe. Pas de
  méta-cognition, pas de routage vers des moteurs spécialisés
  (formulation, code, document, image).
- Mémoire : la récitation de « souvenirs » au briefing montre que le
  contexte injecté n'est pas filtré par pertinence temporelle.

## Exigences

- **FR-001 — Couche d'intention** : avant le LLM conversationnel, un
  module d'analyse classe l'énoncé en intention (conversation,
  question-savoir, action-application, action-système, méta
  (rappel/débriefing/briefing), création-de-contenu). La classification
  est **bornée et auditable** — chaque décision est journalisée avec
  sa confiance ; une intention incertaine retombe sur la conversation,
  jamais sur une action.
- **FR-002 — Routeurs par intention** : chaque intention admise
  aiguille vers le moteur spécialisé existant ou à créer — action
  applicative → catalogue #09 ; méta → routines/mémoire ; création →
  moteur de contenu dédié. Le LLM généraliste n'est sollicité que
  pour ce qui relève de la conversation.
- **FR-003 — Méta-cognition bornée** : pour les demandes complexes,
  un passage de planification décompose en sous-buts avant exécution
  (réutilise le planner gouverné existant quand pertinent) — jamais
  d'exécution multi-étapes sans journalisation des étapes.
- **FR-004 — Fluidité de la parole** :
  - la parole de l'utilisateur **coupe immédiatement** toute énonciation
    en cours, quelle que soit la voie (WebSocket ou TTS locale) —
    interruption < 300 ms mesurée ;
  - l'utilisateur peut **stopper explicitement** (« stop », « tais-toi »,
    mot d'arrêt configurable) — intent local, prioritaire sur tout ;
  - l'affichage du tour : question visible pendant l'écoute, réponse
    affichée **pendant** la synthèse et **conservée** jusqu'à la fin
    de la lecture + délai de lecture (le texte reste lisible après
    l'audio) — plus d'effacement prématuré.
- **FR-005 — STT auto-start** : Speaches (faster-whisper) est
  démarré/vérifié automatiquement au lancement de Kelyos (sonde +
  relance bornée, état visible dans `/api/voice/status`) — le 503
  devient un état `unavailable` explicite avec action corrective
  nommée, jamais une panne silencieuse.
- **FR-006 — Réactivité** : accusé de réception immédiat (« j'écoute »,
  état orb) pendant le traitement ; latence perçue < 1,5 s sur
  intention locale ; la conversation ne se bloque jamais sur un
  outil (file d'attente, timeouts bornés).
- **FR-007 — Proactivité gouvernée** : Kelyos peut prendre la parole
  pour un événement à fort signal (approbation #09 en attente
  ancienne, routine en échec, alerte agenda imminente) — **bornée** :
  maximum N interruptions par heure, liste d'événements déclarée,
  jamais de bavardage ; chaque proactivité est journalisée.
- **FR-008 — Formulation** : les réponses orales sont reformulées
  pour l'oral (phrases courtes, pas de markdown, pas de listes à
  puces énumérées) par un passage dédié quand la réponse dépasse un
  budget de parole — la réponse écrite complète reste disponible
  dans le tour affiché.
- **FR-009 — Honnêteté d'état** : chaque couche du pipeline expose
  son état (`/api/voice/status` enrichi : STT, intention, routeur,
  TTS) — un maillon down est nommé, jamais masqué par un repli
  silencieux.

## Critères d'acceptation (SC)

- **SC-001** : « ouvre le CRM » → fenêtre CRM affichée sans appel LLM
  généraliste (intention → action directe, mesuré sur journal).
- **SC-002** : couper la parole en pleine réponse TTS → silence
  effectif < 300 ms, puis l'écoute reprend (mesuré).
- **SC-003** : « stop » → énonciation stoppée net, session conservée
  (mesuré).
- **SC-004** : le texte de la réponse reste affiché ≥ fin audio +
  3 s avant disparition (mesuré sur horloge).
- **SC-005** : Speaches down au lancement → statut `unavailable`
  nommé + tentative de relance auto ; jamais de 503 en boucle muette
  côté UI (mesuré).
- **SC-006** : une demande ambiguë → question de clarification bornée
  (existant `clarification.ts`) au lieu d'une action devinée
  (mesuré sur cas limites).
- **SC-007** : journal du tour montre intention détectée + route
  prise + latences par maillon (mesuré).

## Hors périmètre (reporté)

- STT/TTS cloud ou modèles alternatifs — v1 reste 100 % local.
- Reconnaissance vocale multi-langue simultanée — FR d'abord.
- Génération d'image/vidéo par la voix — la routeur prépare le
  chaînon, les moteurs créatifs sont features ultérieures.
- Interface de configuration du pipeline (seuils, budget de
  proactivité) — v1 = constantes documentées, réglages en settings
  ultérieurement.

## Amendement 2026-11-29 — backend STT

Speaches (:8001) est **retiré** : remplacé par **VoiceStudio**
(`127.0.0.1:3900`, `/v1/audio/transcriptions`, faster-whisper
large-v3-turbo) — autorité spec 067. FR-005 et SC-005 s'appliquent
désormais à VoiceStudio : auto-vérifié par `launch.ts` + sonde
`/api/voice/status`, état `unavailable` explicite, jamais de 503
muet. Le repli audio WebSocket (LFM3-Audio :8080) reste le fallback
déclaré — il produit des réponses EN non fiables sur audio brut ;
le chemin STT-first est le chemin nominal.
