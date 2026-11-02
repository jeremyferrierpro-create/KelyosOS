# Tâches — 024 · P059 · G8 (la voix dit la vérité et pilote ARIA)

**Entrée** : `spec.md` (FR-001..FR-022, SC-001..SC-008, D1..D10) · `plan.md` · `contracts/voice-command.md`
**Règle** : une tâche n'est cochée qu'avec sa preuve exécutée. Aucun commit, aucun push.

> **Correction d'exécution (29/10/2026)** : les libellés ci-dessous sont ceux **réellement livrés**.
> Trois écarts avec la rédaction initiale sont **écrits**, pas maquillés : (a) les repères d'écran
> s'appellent `voice-outcome` / `voice-failure` / `voice-input` / `voice-trigger` (et non
> `voice-result` / `voice-error` / `voice-command-input` / `voice-mode-button`) ; (b) l'empreinte
> d'idempotence est un hachage 64 bits de forme **cyrb53** (`Math.imul` seul, sans BigInt ni crypto),
> pas FNV-1a ; (c) **aucune** échelle d'entrée de session n'a été ajoutée (`useSession`) — le client
> gouverné lève déjà `GovernedError`, et l'orbe rend code + message **verbatim**.

## Phase 1 — Interpréteur pur (aucune I/O)

- [x] T001 Créer `src/lib/voice/commands.ts` (348 l.) : `VOICE_COMMAND_KINDS`, `VoiceCommand`,
      `VoiceOutcome`/`VoiceOutcomeStatus`, `normalizeVoiceText` (casse, accents, ponctuation, espaces).
- [x] T002 Y porter la liste **fermée** `VOICE_APP_ALIASES` (les 11 `AppId` existants, aucun ajout)
      + `resolveVoiceApp` + `voiceAppCatalogue` (motif de refus qui **nomme** ce qui existe).
- [x] T003 Y porter `parseVoiceCommand` — règles **ordonnées** : vide → aide → refus d'exécution
      (verbe **en tête** + « mission », pour qu'« une mission de relance » ne soit pas refusée à tort)
      → création (verbe + « mission » + demande) → `mission : …` → ouverture (liste fermée) → inconnu.
- [x] T004 Y porter `voiceIdempotencyKey` (`voix-<hex16>`, hachage 64 bits **cyrb53**), `VOICE_HELP`,
      `VOICE_EXECUTE_REFUSAL`, `VOICE_UNKNOWN_REFUSAL`, `governedStateLabel`.
- [x] T005 Écrire `src/lib/voice/commands.test.ts` : **48 tests** verts (corpus d'accents, casse,
      ponctuation, articles, liants, alias, refus, demande trop longue/courte, vide, déterminisme
      et stabilité de la clé).

## Phase 2 — Enveloppe navigateur

- [x] T006 Réécrire `src/lib/voice.ts` (314 l.) : `VOICE_LANGUAGE = "fr-FR"`, `VOICE_MAX_SPEECH_CHARS = 600`,
      voix **FR prioritaire** (`fr-FR`/`fr`), repli **déclaré** (`describeSpeechVoice().french === false`).
- [x] T007 Y porter `describeSpeechVoice()` (`{name, lang, french}`) et l'afficher (`voice-non-french`).
- [x] T008 Y séparer `onStart` / `onEnd` / `onError` / `onTruncate`, marquer l'**annulation**
      (jeton) pour qu'un `cancel` ne ressemble jamais à une lecture finie, supprimer le `catch {}` vide.
- [x] T009 Y porter `recognitionFailure(code)` : **8** codes, `fatal` explicite, messages **français**.
      `not-allowed`/`service-not-allowed`/`audio-capture` = non fatal mais **non relancés**.
- [x] T010 Écrire `src/lib/voice.speech.test.ts` (faux `window`) : **31 tests** verts — langue, priorité FR,
      troncature **annoncée**, `onerror` ≠ `onend`, 5 motifs, annulation non comptée comme succès,
      étiquette de simulation (`withEngineLabel`).

## Phase 3 — Action de store et étiquette de simulation

- [x] T011 `src/lib/types.ts` : `ChatMessage += engine?: Mission["engine"]` (additif, commenté —
      absent = texte rédigé).
- [x] T012 `src/store/useKelyos.ts` : `sendChat` décide `engine` **à la source** (`llm === null` ⇒ `sim`,
      cerveau local ⇒ `local`, sinon `real`), le passe à `finishKelyos(missionId?, engine?)` et **prononce**
      la réponse simulée avec son étiquette (`withEngineLabel`) ; `Assistant.tsx` l'affiche (`chat-sim-label`).
- [x] T013 `src/store/useKelyos.ts` : `runVoiceCommand(text)` → `VoiceOutcome` ; `mission.create` =
      `createGovernedMission` → `readGovernedMission` (**jamais** de `created` sans relecture réussie ;
      relecture en échec ⇒ `error` qui **nomme** la mission réellement créée). Refus serveur rendu
      **verbatim** (code + message). *(Pas d'échelle `useSession` ajoutée — voir correction d'exécution.)*
- [x] T014 `app.open` appelle `openApp(appId)` avec **un seul** argument (la cible en attente survit) ;
      `mission.execute` et `unknown` sont **refusés localement, zéro réseau** ; `help` rend `VOICE_HELP`.
- [x] T015 Écrire `src/store/useKelyos.voice.test.ts` (client mocké) : **14 tests** verts — ordre
      `create → read`, UUID + état relu, relecture échouée ⇒ `error` (jamais `created`), refus 403
      verbatim, `app.open` **sans** cible (1 argument), `mission.execute` sans **aucun** appel,
      `unknown` sans appel.

## Phase 4 — Orbe française

- [x] T016 `src/components/os/VoiceOrb.tsx` : libellés **français** (Prêt / Écoute… / Traitement… /
      Lecture… / Fermer · Échap / Aide).
- [x] T017 Y porter la **mention de confidentialité** (service du navigateur, aucune conservation),
      visible en état initial — **le micro ne démarre jamais tout seul** (FR-019).
- [x] T018 Y porter la zone `role="alert"` `voice-failure` (échec de reconnaissance, **français**) et la
      zone `role="status"` `voice-outcome` (`data-status` = `created|opened|help|refused|error`, message
      qui porte l'identifiant et l'état relu). Repères retenus : `voice-outcome` / `voice-failure`.
- [x] T019 Y porter la **commande écrite** (`voice-input` / `voice-submit`) : **même** interpréteur,
      **même** action `runVoiceCommand` — pas de second chemin (FR-017).
- [x] T020 Y porter la **voix non française déclarée** (`voice-non-french`), la **troncature annoncée**
      et l'échec de synthèse (`voice-notice`), l'**étiquette de simulation**, les actions du résultat
      (`voice-open-dashboard` → tableau de bord, `voice-close`).
- [x] T021 Y supprimer l'aspiration à l'exécution : aucune mention de « lancement », seulement
      « création » ; le refus d'exécution nomme le geste humain qui reste requis.
- [x] T022 `src/components/os/MenuBar.tsx` : repère stable `voice-trigger` (+ `title`/`aria-label`
      « Ouvrir le mode voix »).

## Phase 5 — Preuves

- [x] T023 `scripts/verify-voice-live.ts` : **25 vérifications OK / 0 KO**, « RÉSULTAT : 100 % OK »,
      `EXIT=0`, résidu **0** — opérateur réel : phrase → clé → `POST` → `GET` (`queued`), rejeu
      idempotent (même identifiant, **un seul** événement `created`), `app.open` n'écrit rien,
      refus locaux sans écriture, isolation inter-tenant **404**, sans cookie **401** verbatim.
- [x] T024 `e2e/voice-pilotage.spec.ts` : **4/4 verts** (17,6 s) — opérateur **réel** provisionné,
      reconnaissance **remplacée** par un faux moteur injecté (`SpeechRecognition` **et**
      `webkitSpeechRecognition` : Chromium expose la forme non préfixée et `listen()` la préfère).
      V1 phrase dictée ⇒ `created` + mission **relue par un appel API indépendant** (texte, état,
      **zéro** trace de la transcription dans `localStorage`) ; V2 commande écrite ⇒ application
      ouverte, **aucune** mission de plus ; V3 « lance … » ⇒ refus, **aucune** écriture ;
      V4 hors grammaire ⇒ refus sans supposition. Tenant supprimé derrière, résidu **0**.
- [x] T025 Corriger la fiche du catalogue `#10` : preuves **exactes** (langue FR, pilotage mesuré,
      comptes de tests, script live + e2e), **statut inchangé** `IMPLEMENTED` / `NOT_PROVEN`
      (ni service local, ni micro réel dans la chaîne de preuve).

## Phase 6 — Portes et registre

- [x] T026 `tsc --noEmit` **EXIT 0** ; vitest ciblé vert (48 + 31 + 14) ; suite **complète**
      **2094 passés / 22 ignorés / 0 échec** (142 fichiers, 4 ignorés) — socle **2001** dépassé,
      **aucune** régression ; `eslint` **0 erreur** sur les fichiers touchés (9 erreurs **préexistantes**
      hors périmètre, relevées comme telles) ; `audit-catalogue-evidence.ts` **0 violation**
      (29 moteurs, 168 preuves, 154 chemins exacts) ; `src/lib/catalogue` **109/109** après l'édition.
- [x] T027 `specs/REGISTRE.md` : § P059 (statut mesuré, preuves, limites **dites**, défauts trouvés) ;
      index P059 mis à jour.
- [ ] T028 *Reste ouvert, dit* : la preuve navigateur **ne joue pas** d'échec de reconnaissance
      (le cas est couvert par `voice.speech.test.ts`, pas par un écran) ; le **micro et le haut-parleur
      réels** ne sont exercés par aucune preuve (**NON EXÉCUTÉ**) ; l'écoute continue / le barge-in /
      l'audio local restent **024-C** (G9).
      → **re-vérifié le 02/11/2026, la case est bien ouverte** : `e2e/voice-pilotage.spec.ts` L106
      `this.onerror = null;` — le faux moteur **ne peut pas** émettre d'erreur, donc l'écran ne joue
      jamais un échec de reconnaissance. Cette jambe est **programmée** dans
      **`specs/034` / chantier C‑113** (registre d'actions + voix 100 %, vague 3 du plan du 02/11) :
      un échec de reconnaissance **joué au navigateur** y devient une exigence de clôture, et le repli
      push‑à‑parler **dit** (jamais de bascule silencieuse) y est testé. La case reste ouverte ici,
      **par mesure**, pas par oubli — le statut de P059 (`PROVEN-LIVE`) ne prétend pas couvrir ce qui
      ne l'est pas.
