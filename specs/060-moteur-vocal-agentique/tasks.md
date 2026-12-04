# Tasks — Moteur vocal et conversation agentique

**Spec** : `specs/060-moteur-vocal-agentique/spec.md` · **Plan** : `plan.md`

Légende : `[ ]` à faire · `[x]` fait · **P** = parallèle possible ·
**É** = nécessite acte/preuve live.

## Phase 0 — Spike bloquant (GO/NO-GO)

- [x] **T001** Installer llama.cpp ≥ b11960 — fait : `b12360` binaires
  officiels `win-vulkan-x64` (`llama-server.exe` + DLLs), lancement direct
  vérifié, version épinglée. Dossier runtime hors node_modules.
  **É** (preuve : research.md « Résultats du spike »)
- [x] **T002** `scripts/llama-serve.ts` — spawn `tools/llama/llama-server.exe`
  (b12360 Vulkan) avec modèle+mmproj résolus depuis le cache HF local,
  `--host 127.0.0.1`, healthcheck `/health` borné 180 s, kill arbre Windows,
  journal version/modèle/port.
- [x] **T003** Client WS `/v1/realtime` — fait via `scripts/spike-lfm3-
  realtime.py` + `spike-lfm3-tools.py` (WS brut, pas besoin d'openai) :
  WAV FR 16 kHz envoyé en stream, audio 24 kHz reçu, mesuré 1er chunk,
  interruption (`response.cancel`), tool call (`function_call`). **É**
- [x] **T004** Verdict consigné dans `research.md` § « Résultats du spike »
  + evidence AIDF `2026-11-13T12-48-59-…-verification.json` : **GO**.
  Latence 1er chunk 375 ms à chaud (< SC-001 3 s), VRAM 3 091/5 120 MiB,
  tool calling + cancel prouvés. Reste : écoute propriétaire de
  `samples/spike-reply.wav` (R-5 — **voix jugée robotique par le
  propriétaire, point de vigilance qualité**) + licence LFM vérifiée
  (usage commercial OK < 10 M$ CA — R-3 résolu). **É**

## Phase 1 — Noyau boucle vocale (US1, FR-001..003, 011)

- [x] **T010** `src/lib/voice/session-fsm.ts` — FSM pure 7 états / 11
  événements, transitions illégales refusées sans effet, `ended` terminal,
  predicates `isListening`/`isSpeaking`. 35 tests.
- [x] **T011** `src/lib/voice/probe.ts` — `probeLlamaServer` (`/health` +
  `/v1/models`, vérifie `architecture.input/output_modalities` audio) et
  `probeOllama` (`/api/tags`), timeout 2,5 s, états honnêtes.
- [x] **T012** `GET /api/voice/status` — session + `voice:read`, sondes
  réelles des deux moteurs, `ready` = les deux `connected`.
- [x] **T013** `POST|GET|DELETE /api/voice/session` — `voice:write` pour
  créer/terminer, `voice:read` pour valider ; registre en mémoire borné
  (8 sessions, TTL 15 min), isolation tenant+principal vérifiée, 404
  fail-closed uniforme.
- [x] **T014** Proxy WS — **écart documenté** : un route handler Next.js
  ne peut pas terminer d'upgrade WS (docs officielles). Le transport vit
  dans le sidecar `src/lib/voice/bridge.ts` + `scripts/voice-bridge.ts`
  (`ws://127.0.0.1:3778/voice?session=<id>`) : handshake exige cookie
  `kelyos_session` + `?session=`, validation réelle via
  `GET /api/voice/session` (AuthContext + scope + appartenance), relais
  borné avec allowlist d'événements et strip `tools`/`tool_choice`.
  Prouvé live : session valide → `session.created` + réponse audio ;
  session invalide → **HTTP 403** au handshake.
- [x] **T015** UI vocale minimale — `VoicePanel.tsx` (bouton Mic dans la
  MenuBar) : statut moteurs honnête, session POST→WS, push-to-talk
  (getUserMedia + `public/voice-capture-worklet.js` → PCM16 16 kHz),
  lecture audio 24 kHz streamée, transcript texte, FSM affichée, quitter
  = DELETE session. Pas de nouvelle AppId.
  **⚠ OBSOLÈTE (14/11)** : le panneau/bouton MenuBar est remplacé par la
  Phase 5 — `VoiceStage` + `VoiceControls` (T051/T052). Le moteur headless
  de `VoicePanel` reste la source de vérité ; seule sa surface visible change.
- [x] **T016** Tests — 58 tests verts (`session-fsm`, `sessions`,
  `bridge` filtres/parsing) + gardes kernel/migrations mises à jour +
  **E2E live prouvé** : POST session (compte réel, scopes migrés 0035)
  → WS bridge → llama-server → réponse texte+audio ; 403 sans scope.
  `tsc --noEmit` EXIT 0. Session de test révoquée après preuve.
- [x] **T017** Boucle full-duplex always-on (ajout post-T016, exigence
  propriétaire « moteur omniprésent ») : `src/lib/voice/vad.ts` Silero
  VAD v5 ONNX wasm stateful (contrat input = contexte 64 + fenêtre 512 —
  défaut de framing mesuré puis corrigé), `vad.test.ts` preuve sur parole
  réelle `juliette-16k.wav` + rejet silence/bruit, `VoicePanel` réécrit :
  micro armé en continu, début/fin de parole automatiques, preroll
  ~300 ms, barge-in (`response.cancel` + coupure immédiate) pendant
  `speaking` ET `thinking`, deltas audio tardifs ignorés, repli PTT
  fonctionnel même sans VAD, cleanup complet (pistes micro, worklet,
  AudioContexts, session kernel). Audit : 6 défauts corrigés.
  `tsc` EXIT 0, 3661 tests verts.
- [x] **T018** Sidecars vocaux gérés par `launch.ts` (bug WS 13/11 : bridge
  validait contre :3777 alors que Next tournait sur :3000 → handshake
  refusé) : `/health` du bridge expose `kelyosUrl`/`upstreamUrl` ;
  `ensureVoiceSidecars(appUrl)` lance ou recycle llama-server (:8080,
  daemon persistant) et voice-bridge (:3778, `KELYOS_APP_URL` = URL réelle,
  PID consigné `logs/*.pid`, recyclage uniquement de NOS sidecars —
  garde « jamais de PID étranger » préservée et test mise à jour).
  Opt-out `KELYOS_VOICE_AUTOSTART=0`. Journaux `logs/voice-*.log`.
- [x] **T019** Omniprésence + correctifs live (retour utilisateur 13/11) :
  `public/ort/` complété (mjs+wasm ONNX — VAD 404 corrigé) ;
  `session.update` FR + `output_modalities:["audio","text"]` envoyé à
  `session.created` (audio absent + réponse anglaise corrigés) ;
  `VoicePanel` → **orbe persistant** toujours visible (dock bas-droite,
  états idle/listening/thinking/speaking animés framer-motion, transcript
  live, pastille erreur) — le panneau ne fait plus que console de détail,
  l'écoute continue survit à sa fermeture ; clic orbe = activation +
  ouverture. `tsc` EXIT 0, 150 tests verts.
  **⚠ PARTIELLEMENT OBSOLÈTE (14/11)** : « orbe persistant dock bas-droite »
  est remplacé par la scène centrale `VoiceStage` (T051) et le dock devient
  vertical à gauche (T053). Le pont `useVoiceOrb`/`useVoiceControl` reste
  réutilisé tel quel (FR-023).

## Phase 2 — Gouvernance vocale (US2+US3, FR-004,007,008,012,013)

- [x] **T020** `src/lib/voice/catalog-voice.ts` : intents→catalogue fermé
  (missions kernel, CRM, apps internes, connecteurs) — aucun outil hors
  catalogue. **+ ajouts audit Jarvis (14/11)** : `resolvers.ts` (cascade
  locale : conversation/maths/conversions/français/traduction — zéro LLM),
  `expected-context.ts` (EXPECTED_CONTEXT armé/TTL/consommé), `quota.ts`
  (cooldown exponentiel multi-provider), `voice-kv.ts` (mémoire clé-valeur
  bornée), `system-prompt.ts` (instructions vocales injectables),
  `fromSerpApi` + `/api/search` (SERPAPI via connecteur déclaré + clé
  serveur), `web.search` intent `governed`. 30 tests verts.
- [x] **T021** `src/lib/voice/toolcall-bridge.ts` : tool call LFM3 →
  validation schéma → proposition #09 (fingerprint+scopes) → attente
  consentement → exécution kernel existante. Tests : rejet hors catalogue,
  fingerprint mismatch, pas d'élargissement scope.
  **+ câblage VoicePanel (15/11)** : `conversation.item.input_audio_
  transcription.completed` → cascade locale (EXPECTED_CONTEXT → mémoire NL
  → resolveLocal → null) avec réponse parlée via `conversation.item.create`
  + `response.create` ; `response.output_item.done` → `parseFunctionCallEvent`
  → `decideToolCall` : `local` exécuté (mémoire KV), `governed` affiché
  « en attente de validation #09 », `declared`/`rejected` signalés.
  **+ exposition gouvernée des outils (15/11)** : `voiceToolDefinitions()`
  émet les `tools` realtime depuis le catalogue fermé (noms `_` car les
  points sont interdits) ; `filterClientMessage` ne conserve que les tools
  du catalogue et retire `tool_choice` ; `decideToolCall` re-normalise `_`→`.`
  et capture `call_id` ; chaque function_call reçoit un
  `function_call_output` + `response.create` (tour jamais laissé ouvert).
  **+ proposition #09 réelle (15/11)** : `POST /api/voice/proposals` crée
  une mission kernel idempotente (clé = empreinte) + une approbation
  `pending` risk=high via `ensurePendingRequest` (argsHash kernel, TTL
  borné) ; le consentement vocal (« oui »/« non ») appelle
  `POST /api/missions/:id/approvals/:approvalId/decision` (CAS existant,
  scopes missionWrite+toolExecute) ; après approbation `web.search`
  s'exécute via `/api/search` et répond à voix haute ; `os.*` répondent
  honnêtement « exécution phase 3 » (agent Windows = T030+).
- [x] **T022** `src/lib/voice/brief-compiler.ts` + `POST /api/voice/brief` :
  faits urgents = notifications kernel VIVANTES (dérivées par
  `notifications/signals.ts`, jamais re-dérivées) → brief borné
  (≤5 faits, urgent>warning, `info` exclu, titre ≤120 car.). **Unicité
  atomique du jour** par clé `settings` datée (`onConflictDoNothing` →
  `alreadySpoken`), **opt-out** `voice.brief.enabled`, **zéro brief =
  résultat** (réclamation remboursée, jour non brûlé). Client :
  `VoicePanel.speakBrief` → `speakLocal` après `session.update`.
  **Mesuré live** (`scripts/probe-voice-brief.ts`) : `conversation.item`
  rôle `system` IGNORÉ par llama-server (timeout) ; rôle `user` → brief
  réellement prononcé (9,2 s audio). Tests : 7 compiler + 6 route = 13/13.
- [x] **T023** Clarification bornée ≤ 5 questions (report de 051) +
  abandon propre. `catalog-voice.validateVoiceParams` → échec STRUCTURÉ
  (`VoiceParamFailure{code,field}` : missing/invalid/too-long/unknown-param) ;
  `toolcall-bridge` rejected porte `tool`+`failure` ; `clarification.ts` PUR :
  question une à la fois champ NOMMÉ, compteur = questions posées (réponse
  invalide repose sans consommer), 6ᵉ étape → `exhausted` motif + abandon,
  `unknown-param` non clarifiable, état éphémère par intent (perdu à la
  session, dit). VoicePanel : branche ask/exhausted + affichage
  « Clarification N/5 — champ » dans le transcript. 10 tests verts.
- [x] **T024** Audit tours vocaux : métadonnées (tour, intention, décision,
  latences) en kernel audit — pas de contenu audio persisté. **É**
  Table `kernel_voice_turns` (migration **0036**, additive, appliquée
  14/11) : kind sur liste fermée (CHECK base = `VOICE_TURN_KINDS`),
  intent/décision/champ bornés, `excerpt` = transcription CLIPPÉE 160 car.
  (FR-012), `latency_ms` ≥0 bornée 1 h, FK composite tenant+principal,
  `session_ref` corrélation sans FK (sessions éphémères). Module PUR
  `turn-audit.ts` (assainissement, refus net des kinds inconnus) +
  `turn-store.ts` + `POST /api/voice/audit` (`voice:write`, tenant/principal
  de la SESSION jamais du corps). VoicePanel : `auditTurn` fire-and-forget
  sur tool_call (+décision), clarification ask/exhausted, consent
  approve/deny, error moteur, et `utterance` avec latence
  utterance-end→response.done + excerpt `heard`. **Preuve live**
  `scripts/verify-voice-audit.ts` : 100 % OK (ligne persistée, kind
  invalide refusé sans écriture, excerpt 160 car., aucun champ audio).

## Phase 3 — Agent OS Windows (US4, FR-009,015)

- [x] **T030** Catalogue `os.*` : `os.app.open`, `os.file.read`,
  `os.ui.type` (ajouté : `app` cible EXIGÉE + `text` ≤500) — scopes
  `os:execute` dédiés (`SCOPE.osExecute`, migration **0037** appliquée,
  grantée aux porteurs de `voice:write`), deny-list absolue et classes de
  risque dans `os-policy.ts` PUR : chemins credentials/secrets/magasins
  navigateur, apps shell/admin (cmd, powershell, mshta, regedit, taskkill…),
  contenu de saisie dangereux ; `type` = confirmation RENFORCÉE.
  `POST /api/voice/proposals` exige `os:execute` + `evaluateOsAction`
  AVANT la proposition #09. 15 tests verts.
- [x] **T031** Sidecar Python `scripts/os-agent/` : pywinauto/pyautogui/
  subprocess borné — API locale authentifiée, allowlist stricte.
  **Livré (stdlib-only, zéro dépendance tierce)** : `server.py` sur
  `127.0.0.1:3780`, allowlist fermée `app.open`/`file.read`/`ui.type`,
  jeton partagé `logs/os-agent.token` (fail-closed), `app.open` via
  `os.startfile` (JAMAIS shell), `file.read` borné 256 Kio + refus binaire,
  `ui.type` via ctypes FindWindow/SetForegroundWindow/SendInput UNICODE
  (≤500 car., exige une fenêtre visible nommée). Client Node
  `os-agent-client.ts` (jeton relu à chaque appel, `unavailable` honnête) +
  `POST /api/os/execute` (voice:write + os:execute + catalogue + deny-list
  rejoués + audit `kernel_voice_turns`). `launch.ts` démarre le sidecar en
  daemon détaché (`KELYOS_OS_AGENT_AUTOSTART=0` pour opt-out). **Prouvé
  live** : health OK, 401 sans jeton, `file.read` package.json OK,
  `shell.exec` refusé hors allowlist.
- [x] **T032** Confirmation renforcée classes à risque + journal unique
  exécution. Tests : deny-list mord, une seule exécution, refus = rien.
  **Livré** : migration `0038_approval_executed` (`executed_at`, appliquée)
  + `consumeForExecution` CAS atomique dans `approvalstore` (approved +
  non expirée + non consommée → consomme ; sinon null = refus) — une
  approbation #09 n'exécute **qu'une fois**, même en concurrence.
  `POST /api/os/execute` exige `approvalId` : intent + argsHash + tenant +
  demandeur vérifiés AVANT consommation (un tiers du tenant ne peut ni
  exécuter ni brûler l'approbation). Confirmation renforcée `os.ui.type` :
  la proposition porte `requiresReinforcedConfirmation` ; le premier « oui »
  vocal arme, un second « confirmer » explicite exécute — « non » annule à
  tout moment. 3 tests consommation unique + isolation tenant verts ;
  compteurs de portées alignés (28).

## Phase 4 — Budget VRAM + durcissement (US5, FR-006,010,011, SC-007)

- [x] **T040** `src/lib/voice/vram-budget.ts` : politique éviction
  (LFM3 permanent, code à la demande, embed CPU) + monitoring.
  **Livré** : `vram-budget.ts` PUR — 4 rôles (voice llama-server résident
  1792 Mio estimés, brain `qwen3:1.7b` résident, memory `nomic-embed-text`
  `num_gpu:0` CPU, code `qwen2.5-coder:3b` à la demande keep_alive 300 s) ;
  budget permanent 3584 Mio ; `assessVram` → ok/warn/evict/**blocked**
  (jamais de swap silencieux tuant le résident voix) + ordre d'éviction
  (on-demand d'abord, plus gros d'abord, résidents structurellement exclus).
  `vram-runtime.ts` : `/api/ps`, `keep_alive` (-1/0/300), éviction ordonnée,
  `applyResidentPolicy`, mesure nvidia-smi réelle (repli honnête si absente).
  Route `GET /api/voice/vram` (voice:read, réponse assainie). 10 tests verts.
- [x] **T041** Réglages : mapping rôles→modèles vocal inclus, validation
  catalogue fermé serveur.
  **Livré** : `model-roles.ts` PUR — rôles admis `brain`/`memory`/`code`
  (`voice` exclu : LFM3 vit dans llama-server, FR-014) ; clés
  `voice.model.<role>` dans `settings` ; `validateModelChoice` exige la
  présence dans le catalogue Ollama **mesuré** (`/api/tags`), jamais sur
  parole du client ; `resolveRoleModels` retombe honnêtement sur le défaut ;
  `applyModelOverrides` fusionne dans la politique VRAM sans toucher
  résidence/estimation. Routes `GET/PUT /api/voice/models` (voice:read /
  voice:write ; PUT = upsert validé, catalogue injoignable → 503 honnête).
  `loadEffectivePolicies` dans `vram-runtime` consomme les réglages.
  Limite consignée : table `settings` globale (héritée, pas par tenant).
- [x] **T042** États dégradés : STT/TTS/Ollama/llama-server absents →
  états nommés visibles partout (Boot, Réglages, surface vocale).
  **BUG RÉEL CORRIGÉ (15/11, retour propriétaire « je parle, rien ne se
  passe »)** : `ensureDemoIdentity` réécrit les scopes du compte démo à
  `DEMO_SCOPES` à chaque session — la liste ne portait PAS `voice:*` → la
  migration 0035 était annulée à chaque connexion démo → `/api/voice/status`
  403 → `enginesReady` figé faux → bouton micro mort. Fix : `voice:read` +
  `voice:write` ajoutés à `DEMO_SCOPES` (`os:execute` reste exclu — parler
  n'est pas piloter le poste) ; tests épinglés alignés (50/50).
  **Livré** : `/api/voice/status` sonde désormais 6 composants —
  llama-server, Ollama, bridge WS (TCP :3778), STT (`KELYOS_STT_URL`),
  TTS (`KELYOS_TTS_URL`), agent OS (:3780) — plus `degraded[]` nommant
  chaque absent (`unavailable`/`auth-required` ; `declared` = non configuré,
  pas une panne). Nouvelles sondes `probeTcp` + `probeOptionalService`
  (env absente → `declared` honnête). `VoiceSnapshot.degraded` → affiché
  dans VoiceResultZone (visible même au repos) et VoiceSettings (Réglages).
  Le POST/BIOS couvre déjà llama/bridge/Ollama + notification anomalies.
  `ready` inchangé : llama+ollama seuls — STT/TTS `declared` ne bloquent
  pas (mode dégradé honnête : audio LFM3 natif).
- [~] **T043** `scripts/verify-voice-live.ts` : **RECRÉÉ + PREUVE JOUEE
  14/11 — 100 % OK** : opérateur réel provisionné (portées voice:*) →
  login → `/api/voice/status` (llama+ollama connected) → session gouvernée
  → WS bridge (cookie validé) → 8,1 s de parole FR réelle (juliette.wav
  16 kHz) → `response.done` completed, **7,2 s PCM24k audio + texte FR
  contextuel**, cleanup complet. **Découverte amont** : llama-server
  `/v1/realtime` n'émet JAMAIS `input_audio_transcription.*` (mesuré avec
  et sans `audio.input.transcription`) → la ligne « VOUS › » dépend de la
  cascade locale Speaches (voie prévue), pas de l'amont.
  latences T0-T7, barge-in, brief, tool call→proposition. **É**
- [x] **T044** E2E Playwright : ≥ 1 scénario par US P1 (session simulée
  + réel micro si possible) + suite vitest complète + `tsc` EXIT 0. **É**
  **Livré** : `e2e/voice-loop.spec.ts` — 2 scénarios VERTS en navigateur
  réel : (1) `/api/voice/status` sonde les moteurs pour de vrai + états
  dégradés nommés + `POST /api/voice/session` prouvé avec scopes voice:*
  ; (2) micro UI → session (Chromium fake-device + juliette.wav parole FR
  réelle en boucle) → surface vocale honnête (transcription/réponse/état
  FSM/erreur nommée). Opérateur provisionné puis tenant supprimé.
  Limite consignée : boucle audio→réponse prouvée par
  `verify-voice-live.ts` ; l'E2E navigateur prouve le chemin UI→session.
- [ ] **T045** Clôture : REGISTRE/CHANTIERS, CHANGELOG, evidence AIDF,
  DECISIONS (licence LFM vérifiée par propriétaire — **acte humain**).

## Phase 5 — Interface vocale ultra-épurée (US6, FR-017..025)

> Ajoutée le 14/11 sur retour propriétaire : **aucune console/panneau**,
> orbe central, heure/date au-dessus, zone de statut sous l'orbe, 3 icônes
> de contrôle, dock **vertical à gauche fonctionnel**, zone de résultat,
> wallpaper restauré. Qualité cible : Apple/Tesla.
> Référence inspectée (autorisation propriétaire) : projet Jarvis
> `TechEnClair\Jarvis` — audit consigné dans `research.md` § « Référence
> Jarvis » (sous-titres HUD deux flux, curseur, libellé d'état, wake word,
> compagnons/orbe↔fond).

- [x] **T050** Diagnostic + restauration du **wallpaper** (FR-022) :
  mesurer les calques (`Wallpaper` z -10, canvas `KelyosOrb` z-0,
  `DesktopWidgets`, opacités, `settings.wallpaper`) pour trouver pourquoi le
  fond a disparu ; corriger pour que le wallpaper reste visible sous tous
  les éléments ; le choix dans Réglages → Apparence reste fonctionnel.
  **É** (preuve : capture bureau + test unitaire sur l'ordre des calques)
  → **DIAGNOSTIC FAIT + CORRECTIF APPLIQUÉ (14/11)** : cause racine =
  `public/orb/orb.js` `WebGLRenderer` sans `alpha` + `setClearColor(…,1)`
  opaque → le canvas plein écran z-0 peignait `#050508` sur tout le bureau.
  Fix : `alpha:true` + clear alpha 0 (fallback 2D déjà transparent).
  **Correctifs orbe associés (retour propriétaire 14/11, « orbe pourrie » +
  console WebGL spamée)** :
  - défaut catalogue passé de `default` (particules) à `nexus` (modèle 3D
    signature, famille « modèle 3D ») — `catalogue.ts`, `useOrbs.ts`
    (migration unique `kelyos-orb-migrated-v1`), test `orbs.test.ts` aligné ;
  - `src/lib/orbs/engine.ts` : jeton `mountId` — le double-montage StrictMode
    créait deux `WebGLRenderer` sur le même contexte GL → « uniform:
    location is not from the associated program » (~250 erreurs) ;
  - `public/orb/orb_models.js` : `InstancedMesh` Nexus recevait le matériau
    partagé `cyan` → `barsMaterial` dédié (clone) ; shader Helion
    `uniform time,energy;` → `uniform float time,energy;` (syntaxe GLSL
    invalide → programme mort → `useProgram: program not valid` par frame) ;
  - **preuve : les 17 thèmes de l'app réelle → 0 erreur WebGL** (probe
    Playwright par thème, 7 s chacun). Reste : validation visuelle
    propriétaire (preview locale ouverte).
- [x] **T051** `src/components/os/VoiceStage.tsx` — **IMPLÉMENTÉ (14/11)** :
  scène unique dans `Desktop`, horaire+date `top 14%` (64px), zone statut
  `top 71%` deux flux « VOUS › »/réponse+curseur, icônes `top 83%` ;
  snapshot `useVoiceControl` étendu (`heard`, `llamaState`, `ollamaState`,
  `pendingLabel`). Validation visuelle = T056.
- [x] **T052** `src/components/os/VoiceControls.tsx` — **IMPLÉMENTÉ (14/11)** :
  3 icônes seules (Mic session, Mic/MicOff mute, AudioLines écoute
  continue), anneau d'état actif, `useVoiceControl.api`, sous la zone de
  statut. Validation visuelle = T056.
- [x] **T053** `src/components/os/Dock.tsx` — **IMPLÉMENTÉ (14/11)** :
  refonte **vertical à gauche ET pleinement fonctionnel** — colonne bord
  gauche centrée verticalement, échelle sur mouseY, menus d'espaces ouverts
  à droite, `data-dock-item`/`data-testid`/`dock-bounce` conservés, bandeau
  E2E invisible conservé. Validation visuelle + E2E = T056.
- [x] **T054** `src/components/os/VoiceResultZone.tsx` — **IMPLÉMENTÉ
  (14/11)** : zone de résultat `left-76px` centrée verticalement près du
  dock — transcription « VOUS › », réponse, proposition #09, erreur ;
  texte nu sur le fond, masquée au repos complet. **Ajusté (retour
  propriétaire)** : les états moteurs (llama/ollama/session) ont été
  déplacés dans le `MenuBar` à côté du logo (`VoiceEngineStatus`), à la
  place des libellés factices File/View/Agents — la zone dock ne garde
  que les sorties vocales. Validation visuelle = T056.
- [x] **T055** Suppression du chrome obsolète (FR-017/018) — **FAIT
  (14/11)** : horloge + bouton micro retirés du `MenuBar` (imports
  `useClock`/`useVoiceControl`/`useState` nettoyés), widget horloge retiré
  de `DesktopWidgets` (compteurs serveur conservés), hint « Press ⌘K for
  Spotlight » supprimé de `Desktop`, libellés factices File/View/Agents
  retirés (place à `VoiceEngineStatus`), fluidité dock : délai de fermeture
  140→260 ms + pont de survol (padding) entre dock et menu. `tsc --noEmit`
  EXIT 0, vitest os/store/orbs 72/72.
- [~] **T056** Vérification globale : `tsc --noEmit` EXIT 0, vitest complet,
  specs Playwright dock ajustées (position gauche), **capture d'écran de
  référence avant/après** validée par le propriétaire, evidence AIDF.
  **É** — *itération 3 (15/11)* : `tsc` EXIT 0 ; vitest **3791 verts /
  1 échec environnemental pré-existant** (`tools-specialized` image.analyze
  timeout 5 s — sonde Ollama réelle, sans rapport avec 060) ; garde egress
  `src/app/api` réparée (catalogue Ollama déplacé dans `src/lib`) ; E2E
  `voice-loop.spec.ts` 2/2 verts. **Reste humain** : capture avant/après
  validée par le propriétaire.
  **É** — *itération 2 (14/11, soir)* : régression 500 corrigée
  (`DesktopWidgets.tsx` supprimé mais encore importé → tout le bureau ne se
  rendait plus : dock muet, voix inerte) ; lanceur `kelyos.bat` réimplémenté
  en GUI sans console (`scripts/kelyos-launch.mjs` + `.vbs`, dashboard
  :3790 à états 100 % mesurés : Next/llama/bridge/Ollama/nvidia-smi/RAM) ;
  `taskkill` de `llama-serve.ts` passé en `windowsHide`.
  **Itération 3 (14/11, soir) — retour propriétaire (« lanceur inventé,
  trop de fenêtres, menu cassé, horloge sur les apps, voix morte »)** :
  - `kelyos-launch.mjs` + dashboard :3790 **supprimés** — le Boot
    cinématique existant (`Boot.tsx`, diagnostics NDJSON réels) EST le
    lanceur ; `kelyos-launch.vbs` appelle `tsx launch.ts` directement en
    mode masqué → une seule fenêtre visible (le navigateur sur Kelyos) ;
  - `VoicePanel` : `/api/voice/status` re-sondé toutes les 5 s — avant,
    un 401 pré-login ou un moteur démarré après le montage figeait
    `enginesReady=false` → micro mort sans recours ;
  - `Dock` : espace « IA » n'avait **aucune application** mappée
    (`DOCK_APP_GROUP`) → menu vide ; refait : clic = bascule session
    vocale, survol = actions vocales honnêtes ; fermeture déterministe
    (clic extérieur + Échap) en plus du survol ;
  - `VoiceStage` : horloge/date en calque z-6 **sous les fenêtres**
    (elles démarrent à z-11) ; zone statut + 3 icônes restent au-dessus
    (HUD transitoire + contrôles toujours accessibles).
  - **Itération 3b — dock réparé (cause racine prouvée)** : le bandeau
    de compat E2E `dock-e2e-apps` (opacity 0, `pointer-events:auto`,
    z-60 dans le contexte z-110 du dock) recouvrait les icônes et
    interceptait TOUS les survols/clics → menus morts + apps
    « aléatoires » (un bouton invisible = une app). Rendu désormais
    conditionné à `navigator.webdriver` : invisible pour l'utilisateur,
    présent pour les ~30 specs E2E qui cliquent `[data-dock-item]`.
    Vérifié Playwright : survol Gestion → menu [CRM, ERP, Agenda, Mail]
    → clic CRM → fenêtre ouverte.
  - **Itération 4 — POST/BIOS cinématique (retour propriétaire : « mesurer
    100 % en temps réel comme le BIOS : moteurs, modèles IA, Windows, RAM,
    VRAM ; aucun blocage ; notification si anomalie ; compteur réel »)** :
  - `src/lib/boot/system-probe.ts` (nouveau, injectable) : 4 sondes
    matérielles réelles (`sys:os` Windows/x64, `sys:cpu` modèle+nbr threads,
    `sys:ram` total/utilisé %, `sys:vram` via `nvidia-smi` borné 3 s) +
    3 sondes services runtime (`svc:llama` via probeLlamaServer existant,
    `svc:bridge` GET :3778/health, `svc:ollama` /api/tags → nb modèles).
    Mesuré en vrai : **49 points serveur** (5 noyau/matériel + 6 données +
    3 services + 31 moteurs catalogue + skills/catalogue/version) + 7
    sondes client (dont `micro` = énumération réelle audioinput).
  - `Boot.tsx` refondu : journal POST monospace défilant groupé
    MATÉRIEL / SYSTÈMES / SERVICES / MOTEURS / POSTE, lignes mesurées en
    temps réel (flux NDJSON), progression réelle X/56, **zéro blocage** —
    le bureau s'ouvre toujours ; chaque `fail` mesuré part au centre de
    notifications (`useOS.notify`) avec libellés réels.
  - Sécurité route : `svc:llama` n'expose plus que le basename du modèle
    (le `id` était un chemin fichier complet — interdit par la route).
  - `MenuBar` : le menu Kelyos liste désormais les applications dérivées
    d'`APPS` (garde anti-liste-re-déclarée restaurée, fonctionnel).
  - `kelyos.bat` commentaire corrigé (le dashboard :3790 n'existe plus) ;
    `launch.test.ts` aligné sur la chaîne réelle bat→vbs→tsx launch.ts.
  - **Itération 4b — retour au style « lanceur à cartes »** (demande
    propriétaire) : le POST BIOS devient une grille de **cartes de mesure
    temps réel** par section (Matériel / Systèmes / Services / Moteurs /
    Poste), anneau de progression SVG réel, et bouton **« Entrer dans
    Kelyos »** dès que le scan est terminé — clic = entrée immédiate ;
    repli automatique après ~4,5 s si pas de clic (jamais de blocage).
    Vérifié Playwright : 57 cartes mesurées, bouton visible, clic → bureau.
  - **Itération 4c — cadence & signature launcher** (retour propriétaire :
    « mesures illisibles, trop rapide, design du lanceur absent ») :
    - orbe **conique animé** (conic-gradient multicolore, masque anneau,
      `fx-orbit`) derrière le logo — signature visuelle du lanceur ;
    - sections révélées en cascade (framer-motion, délai 0,18 s/section) ;
    - entrée auto repoussée **4,5 s → 15 s** pour laisser lire les 57
      mesures ; le bouton « Entrer dans Kelyos » reste l'entrée immédiate.
    Vérifié Playwright : bureau absent à 12 s, présent après clic.
- [ ] **T057** Wake word optionnelle (FR-025, référence Jarvis
  `wake_word`) : détection « Kelyos, … » en amont du flux VAD existant —
  réveil depuis l'idle, mot configurable dans Réglages → Voix, sans casser
  l'écoute continue ni le PTT ; désactivable. **É** (preuve live : dire le
  mot hors session → session démarre ou réponse ciblée)
- [ ] **T058** Association orbe ↔ wallpaper (inspiration Jarvis
  `wallpaper-orb-select`) : dans Réglages → Orbes, proposer que le choix du
  fond propose/suggère un thème d'orbe (catalogue `src/lib/orbs/` existant) ;
  reste un réglage libre, jamais imposé. **P3**
- [ ] **T059** Compagnon 3D optionnel (inspiration Jarvis `companion.html`) :
  robot Three.js draggable en fenêtre satellite, piloté par les états
  vocaux — **backlog P3**, hors noyau ; ne pas démarrer sans spec dédiée.

## Phase 6 — Actions applicatives dérivées des apps (US7, FR-026..028)

Plan : `plan.md` §Phase 6. Inventaire mesuré sur les routes API réelles
(calendar, mail/messages, crm/contacts+pipeline, erp/documents+finance,
notifications) — chaque intent pointe une route gouvernée existante.

- [x] **T060** Registre `src/lib/apps/actions.ts` (FR-026) : 12 intents
  métier (calendar.list/create, mail.list/read/reply, crm.contact.list/
  create, crm.pipeline.summary, erp.invoice.list, erp.finance.summary,
  notif.list, system.status) — `read` auto-approuvé sous `*:read`+audit
  (décision propriétaire 16/11), `write` = #09 obligatoire. **É** (fichier
  relu, tsc propre)
- [x] **T061** Catalogue dérivé + garde anti-dérive : `APP_VOICE_TOOLS`
  généré depuis APP_ACTIONS dans `catalog-voice.ts` ; test
  `app-actions.test.ts` vérifie couverture, statuts read→local /
  write→governed et refus des intents inconnus. **É** (13 tests verts)
- [x] **T062** Routage pipeline : bloc « intents métier » dans
  `handleUserTranscript` — lectures → `executeVoiceRead` direct ;
  écritures (crée/ajoute/planifie/réponds…) → `createVoiceProposal` #09 ;
  alias domaine FR (agenda/calendrier, mails/messagerie, crm/contacts,
  factures/erp, notifications). **É** (tsc propre)
- [x] **T063** Exécuteur `src/lib/voice/app-actions.ts` : `executeVoiceRead`
  (GET + résumé parlé borné, jamais de dump JSON) et `executeVoiceWrite`
  (POST après #09 uniquement) ; échec route → phrase honnête. **É**
- [x] **T064** `handleToolCall` : intents `read` du registre exécutés
  localement (même chemin que le pipeline) ; `resolvePendingProposal` :
  écritures `write` approuvées #09 → `executeVoiceWrite` réel (remplace
  le « phase 3 non câblée » pour les domaines couverts). **É** (tsc propre)
- [x] **T065** Prompt système : capacités métier listées + interdiction
  d'affirmer une action hors résultat d'outil (FR-028). Partiellement
  couvert par le prompt existant — à enrichir avec les intents du
  registre quand la liste grandira. **Fait 30/11** : clause FR-028 explicite ajoutée au prompt (capacités = seule liste réelle, toute action hors outil = impossible, réponses basées sur le résultat d'outil) — capacités déjà dérivées du catalogue VOICE_CATALOGUE (VoicePanel session.update).
- [x] **T066** Preuves live par domaine : « quel est mon agenda » /
  « liste mes contacts » / « crée un RDV … » → #09 → « oui » → CRUD
  réel vérifié en base + audit `executed`. **Fait 30/11** : sonde `scripts/check-voice-domains.ts` **9/9 live** — GET agenda/contacts 200 ; `calendar.event.create` et `crm.contact.create` via boucle complète `/api/voice/proposals` → decision approve → POST gouverné avec approvalId → relecture persistée (ids `4ab488e3…`, `ffb26e77…`). Scopes mail:*/crm:* + tool:execute. L'énoncé STT→intention reste couvert par intent-router.test.ts + E2E voice-intent.

## Dépendances

T002→T003→T004 (spike d'abord) · T010–T014 (noyau) · T020–T024 (gouvernance)
· T030–T032 (OS agent, peut glisser post-v1) · T040–T045 (durcissement).
Phase 3 (OS Windows) est **indépendante** — peut être un jalon v1.1.
Phase 5 (interface épurée) est **prioritaire sur la Phase 4** : c'est une
demande directe du propriétaire (14/11) et ne touche pas au moteur —
T050–T053/T055 peuvent avancer pendant que T022–T024 restent ouvertes.
Ordre conseillé : T050 → T051+T052 → T053+T054 → T055 → T056 → T057 (P2)
→ T058/T059 (P3, backlog).
