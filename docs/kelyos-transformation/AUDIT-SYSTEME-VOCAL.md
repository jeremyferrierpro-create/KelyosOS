# Livrable E — État des lieux du système vocal (chaîne de bout en bout)

**Date :** 29 octobre 2026 · **Méthode :** lecture intégrale des deux seuls fichiers vocaux du
dépôt ([`src/lib/voice.ts`](file:///d:/ALL_JARVIS/aria/src/lib/voice.ts) 118 lignes,
[`src/components/os/VoiceOrb.tsx`](file:///d:/ALL_JARVIS/aria/src/components/os/VoiceOrb.tsx)
259 lignes) + inventaire des routes API réelles. Aucun test d'exécution vocale n'a été mené :
la chaîne dépend d'un microphone et d'un navigateur, ce que les suites vitest/Playwright de ce
dépôt ne couvrent pas — c'est indiqué comme tel, pas comme un succès.

## 1. Verdict

**Aucune des 14 étapes n'est `PROVEN`.** 4 étapes sont réelles côté navigateur
(`PARTIAL`), 9 sont absentes, 1 est fausse-sûre (la reprise d'écoute dépend d'un `onend` qui
ne distingue pas une fin normale d'une erreur). Le moteur `#10 voice-engine` est catalogué
`IMPLEMENTED / NOT_PROVEN` : c'est exact, et ses preuves citées (`voice-run-origin.ts`,
`/api/stt`, `/api/tts`, `/api/tts/kokoro/stream`, `/api/voice-truth`, `/api/voice-turns`)
désignent l'ancienne base — **aucune de ces routes n'existe dans ARIA** (19 groupes de routes,
liste dans le registre des moteurs).

La conséquence produit est directe : la voix ne pilote aujourd'hui **que le chat**. Elle ne
peut ni ouvrir une application, ni lancer une mission, ni approuver un point critique — alors
que ces capacités existent côté gouverné (`/api/missions`, `/approvals/[id]/decision`).

## 2. Matrice des 14 étapes (§7 du mandat)

| # | Étape | Implémentation actuelle | Preuve | Limite | Travail restant | Test de validation |
|--:|---|---|---|---|---|---|
| 1 | Capture micro + permission | `SpeechRecognition` du navigateur, déclenchée à l'ouverture de l'orbe (`VoiceOrb.tsx` L96-100) | Lecture de code | `getUserMedia` jamais appelé directement : la permission dépend du SDK Google ; refus silencieux | Gérer `not-allowed-permission` explicitement à l'écran | Playwright + micro virtuel, ou preuve manuelle guidée |
| 2 | Détection d'activité / silence | **ABSENT** — `continuous = false`, coupe à la première fin de phrase (`voice.ts` L89) | Lecture de code | Pas de VAD, pas de segmentations multiples ; un silence relance l'écoute (`onEnd` → `startListening`, L46-51) | VAD serveur ou `continuous` + garde de silence | Unit sur la machine à états de capture |
| 3 | Streaming audio + latence | **ABSENT** — pas de flux audio : transcription only | Lecture de code | Aucune mesure de latence possible ; `recognitionSupported()` = Chromium uniquement | Pipeline de chunks audio si STT local | Mesure de latence de bout en bout |
| 4 | Reconnaissance / transcription | Web Speech API STT, `interimResults = true` (`voice.ts` L88) | Exécution **NON faite** | **`rec.lang = "en-US"` codé en dur (L87)** : une phrase française est transcrite en anglais ou mal | Langue pilote FR + choix du moteur | Contrat : transcription d'un corpus FR de N phrases |
| 5 | Barge-in (interruption) | **ABSENT** au sens propre — `stopSpeaking()` n'est appelé qu'au démarrage de l'écoute (L38) | Lecture de code | L'utilisateur ne peut pas couper la parole pendant `speaking` sauf en cliquant l'orbe | Écoute active pendant la synthèse + annulation | Test interactif + preuve enregistrée |
| 6 | Orchestration de la demande | `useKelyos.sendChat(text, false)` (L68) | Lecture de code | Voie **chat** uniquement ; jamais `runGovernedMission` / `runGovernedOrchestrated` | Route d'intention → mission gouvernée | Test de route + preuve live |
| 7 | Transmission du contexte | **ABSENT** — rien n'est injecté depuis #05/#06/#22 dans la voie vocale | Lecture de code | La voix ignore mémoire, contexte résolu et projets | Brancher `resolveContext` (#06) sur la requête vocale | Unit + live |
| 8 | Génération de la réponse | Réponse du store chat (LLM distant, local, **ou `simEngine`** si aucune clé) | `PARTIAL` | Sans clé, la réponse est fabriquée et **la voix la lit à voix haute sans le signaler** | Étiquette de simulation audible/visible | Test : réponse simulée marquée |
| 9 | Synthèse vocale | `speechSynthesis` + `SpeechSynthesisUtterance` (`voice.ts` L46-64) | Lecture de code | Voix préférées **anglophones** en dur (L31-37 : Samantha, Karen…) ; texte tronqué à **600 caractères** (L55) | Sélection de voix FR, segmentation des textes longs | Preuve navigateur |
| 10 | Diffusion audio | Sortie haut-parleur du navigateur | `PARTIAL` | `onerror` et `onend` appellent le même `onEnd` (L61-62) : **un échec de lecture est indistinguable d'une lecture réussie** | Distinguer erreur/fin, signaler | Test d'erreur de synthèse |
| 11 | Reprise de l'écoute | `speak(..., onEnd: () => startListening())` (L84-89) | Lecture de code | Fonctionne tant que `activeRef` est vrai ; pas de fin de conversation, pas d'inactivité | Timeout de session vocale | Test de cycle complet |
| 12 | Erreurs / reconnexion | `onError` → `setMode("idle")` (L52-54) ; `catch` vide sur `rec.start()` (L106-110) | Lecture de code | **Aucun message à l'utilisateur** : les erreurs sont avalées, l'orbe revient à `idle` sans explication | Messages d'erreur FR + `role="alert"` | Test contractuel d'affichage |
| 13 | Intégration au cockpit ARIA | Overlay plein écran `z-[170]`, `Esc` pour fermer (L111-117) | `PARTIAL` | Chaîne **anglaise** à l'écran (« Tap the orb to talk », L120-124) alors que le produit est francophone ; l'orbe ne connaît ni tenant ni session | FR + état de session dans l'orbe | Audit d'accessibilité + parcours |
| 14 | Contrôle d'accès et vie privée | **ABSENT** | — | L'audio transite par le service de reconnaissance du navigateur (Google sur Chromium) **sans aucun consentement explicite enregistré ni mention** ; aucune journalisation, aucune isolation tenant de la transcription | Politique de consentement, option 100 % locale, mention dans la déclaration d'accessibilité/vie privée | Preuve du consentement + mode local |

## 3. Ce qui est réellement présent (inventaire, rien de plus)

- Deux fichiers, aucun test : `voice.ts` et `VoiceOrb.tsx` ne sont cités par aucun fichier
  `*.test.ts` du dépôt.
- Aucun moteur STT/TTS serveur, aucun service local (Kokoro, whisper, vosk) dans le dépôt,
  aucune dépendance npm de voix (`package.json` : rien).
- L'UI « Voice » existe bien à l'écran (capture `public/screenshots/10-voice.png`), ce qui
  explique que la capacité soit perçue comme existante alors qu'elle est non prouvée.

## 4. Plan cible (aligné sur §7 : « naturelle, continue, interruptible, intégrée à ARIA »)

Trois jalons, chacun une unité Spec Kit, dans cet ordre de dépendance :

1. **024-A — Honnêteté et langue.** `lang` pilote (FR par défaut), voix FR, messages
   d'erreur visibles en français, distinction `onend`/`onerror`, troncature annoncée, étiquette
   explicite quand la réponse est simulée. Aucun nouveau service. *Critère : la voix ne peut
   plus présenter une fabrication comme une réponse réelle.*
2. **024-B — La voix pilote ARIA.** Intention vocale → commande réelle (ouvrir une app, lancer
   une mission gouvernée, lire l'état d'une mission, demander une approbation), via une route
   gouvernée qui **réutilise** les contrats existants (`mission:write`, `tool:execute`) et
   n'invente aucune permission. *Critère : « prépare une page de devis pour le client X »
   crée une mission réellement persistée et l'affiche dans Agents.*
3. **024-C — Chaîne continue et locale.** VAD, `continuous`, barge-in, reprise après erreur,
   et une voie STT/TTS **locale** optionnelle (Ollama/whisper ou Kokoro) derrière un contrat
   explicite, avec consentement vie privée. *Dépendance bloquante : la disponibilité d'un
   service local sur la machine doit être vérifiée, pas supposée (§6.6 du mandat).*

Les jalons A et B n'attendent pas C : ils sont exécutables dès maintenant avec le navigateur
seul.
