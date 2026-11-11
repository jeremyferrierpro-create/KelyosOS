# Voix Kelyos — orbe non-bloquant + Q/R Ollama (10/11/2026)

## Correctifs du 10/11 (séance « tout est bloqué »)
- **Gmail 403 `gmail.modify` malgré un grant COMPLET** (tokeninfo : 8/8 scopes réels,
  base saine, compte `connected`, portées Kelyos complètes) : le 403 ne vient ni des
  scopes ni de l'écran. Cause restante = projet Google non aligné (API Gmail non activée
  ou écran de consentement sans les scopes). Message `explainGmailError` réécrit : retirer/
  reconnecter + cocher TOUTES les cases, puis vérifier Cloud → écran de consentement →
  Scopes → reconnecter. Script `scripts/diagnose-gmail-scopes.mjs` (lecture seule) pour
  prouver grant complet vs partiel sans écrire.
- **Agenda verrouillé par `hasAgendaScope`** : alors que la boîte a réellement l'agenda,
  l'écran refusait toute la liste. Supprimé le garde d'écran : `GET /api/calendar`
  accepte `?accountId=`, fusionne le miroir Google SOUS la base locale (sans écrire),
  et rend un diagnostic au lieu de bloquer. `POST /api/mail/events` : plus de refus
  pré-réseau, Google juge, 403 → `reauth_required` nommé.
- **Devis « erreur runtime »** : à ce stade aucune erreur ERP reproduite — `submitCreate`
  affiche le refus serveur TEL QUEL (TVA hors pack, contact manquant…). Si tu me copies
  le message exact de l'écran, je le trace. Garde d'émission rappelée : un devis se CRÉE
  en `draft` sans identité complète ; c'est le passage `sent` qui exige pays vendeur,
  TVA acheteur, adresse de facturation, nature d'opération, lignes.
- **Voix omniprésente** : `runVoiceCommand` ne ferme/ouvre plus rien — l'app passe au
  premier plan, l'orbe reste. Le filtre (uuid dicté) est transmis via `useMail`.
  L'orbe joint `project.dealId` (hub ouvert) à `/api/voice/ask`, qui relit la fiche
  deal (deal, contact, docs, rendez-vous, relances, outbox) et la joint au prompt.
- **Hub 042 utilisable sans uuid** : l'uuid chargé est conservé dans le champ, les 6
  sections portent leur bouton d'ouverture en en-tête (visible même en refus nommé).

## Portes finales (séance)
- `tsc --noEmit` : vert.
- Vitest ciblé (voix + planner + agenda + gmail + surfaces) : **154/154**.
- E2E : voice-conversation 3/3, production-hub 4/4, mail-navigation 4/4 → **11/11**.
- `diagnose-gmail-scopes` : grant COMPLET prouvé (8/8), base saine.
- `verify-gmail-live` : 7/7, écritures suspendues à ton consentement + acte.

## Portes finales (séance)
- `tsc --noEmit` : vert.
- Vitest ciblé (voix + planner + agenda + gmail + surfaces) : **181/181**.
- E2E `voice-conversation` (050) : **3/3** (docké/overlay, Q/R interceptée, TTS déclaré).
- E2E `voice-pilotage` (P059) : **4/4** conservés (compat `refused/unknown`).
- E2E `production-hub` (042) : **4/4** (hub vide + uuid refusé, 404 inter-tenant,
  5 blocs `forbidden` sans portée, voix « ouvre la production »).
- App Production (042) : 16ᵉ app, gare surfaces 16, voix « ouvre la production ».
- Route `GET /api/production/deal` : lecture agrégée 5 blocs, aucun écriture.

## Correctif Overlay (séance en cours)
- Cause : l'orbe fermé ne montrait rien — cliquer Overlay dans Réglages semblait ne rien faire.
- Correctif : `setVoiceLayout` applique aussitôt si l'orbe est ouvert ; les boutons
  Docked/Overlay ouvrent l'orbe pour montrer la mise en page ; `voiceLayout` persisté ;
  orbe jamais rouvert au reload (pas d'écoute sans geste).
- E2E voice 4/4 rejoués après correctif (compat `refused/unknown` conservée).

## Specs écrites
- `specs/050-voix-conversation-tts/spec.md` (P076 admise au REGISTRE) : Q/R + TTS.
- `specs/042-production-web/spec.md` (P066/C-121, cadrage attendu) : hub qui consomme
  CRM/ERP/agenda/mail sans les réécrire, voix en préparation, outbox gouvernée.

## Sidecar TTS (051)
- `scripts/kelyos-tts-sidecar.py` : `GET /health`, `POST /speak` → WAV 24 kHz,
  modèle `neuphonic/neutts-nano-french`, 503 nommé sans `pip install neutts`.
  Lancer : `python scripts/kelyos-tts-sidecar.py` (défaut `127.0.0.1:8765`).
- `src/lib/voice/tts-local.ts` : `speakLocal()` (bouclage uniquement, 600 car. max,
  WAV via AudioContext, repli navigateur déclaré), `stopLocalAudio()`, `ttsUrl()`.
- `VoiceOrb.tsx` : toute lecture passe par `speakThrough()` ; mention du moteur
  (`voice-tts-engine`) ; arrêt sidecar + navigateur à la fermeture.
- Portes : tsc vert, 78 tests (tts-local + ollama + commands).
- `src/app/api/voice/ask/route.ts` : POST gouverné `mission:read`, bouclage uniquement,
  modèle fermé (`gemma4:e2b`, `qwen3:4b`, `qwen2.5-coder:3b`, `qwen3:1.7b`), rôle `converse|tools|code`,
  historique 10 tours, réponse `{text, model, provider: ollama, role}`. Aucun outil, aucun envoi.
- `src/lib/planner/config.ts` : `KNOWN_OLLAMA_MODELS`, `DEFAULT_ROLE_MODELS`
  (converse `qwen3:1.7b`, tools `qwen3:4b`, code `qwen2.5-coder:3b`),
  `roleModels` résolu via `OLLAMA_MODEL_CONVERSE/TOOLS/CODE` → `OLLAMA_GEN_MODEL` → défaut.
- `src/lib/planner/providers/ollama.ts` : `generateText()` + `effectiveModel()` (surcharge validée > rôle > genModel).
- `src/components/os/VoiceOrb.tsx` : mode docké par défaut (panneau latéral 380px, bureau visible),
  toggle Réduire/Plein écran (`data-layout`, `data-testid="voice-dock-toggle"`),
  Q/R : si grammaire `unknown`, appel `/api/voice/ask` avec historique éphémère (10 tours, jamais persisté).
  Compat P059 : le statut reste `refused/unknown` (aucune mission) mais le message porte la réponse
  du modèle local — V4 passe (`Je n'ai pas compris comme commande — voici la réponse…`).
- `src/store/useOS.ts` + `Settings.tsx` : `voiceModels` par rôle + `voiceLayout`, sélecteurs Réglages → Voix.
- Tests : `ollama.test.ts` +2 (rôle converse, refus modèle hors liste) ; `planner.test.ts` / `retrieve.test.ts` adaptés.
- Portes : `tsc --noEmit` vert, vitest 87/87, E2E `voice-pilotage` **4/4**.

## Reste
- E2E orbe docké + Q/R interceptée ; spec 050/051 ; sidecar NeuTTS ; spec 042 hub.
- Modèles Ollama du poste : gemma4:e2b (4.6 Go), qwen3:4b (2.5 Go), qwen2.5-coder:3b (1.9 Go), qwen3:1.7b (1.4 Go).
