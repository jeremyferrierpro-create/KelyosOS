# Implementation Plan — Moteur vocal et conversation agentique

**Branch** : `060-moteur-vocal-agentique` | **Date** : 2026-11-13 |
**Spec** : `specs/060-moteur-vocal-agentique/spec.md` · **Research** :
`research.md`

**Input** : Feature specification from `/specs/060-moteur-vocal-agentique/spec.md`

## Summary

Reconstruction complète du système vocal de Kelyos (héritage supprimé le
13/11) selon la vision propriétaire : secrétaire de direction temps réel,
voix LFM3-Audio native, délégation gouvernée, agent OS Windows borné.

**Approche technique** : `llama-server` (llama.cpp ≥ b11960) sert
LFM3-Audio-2B-GGUF via WebSocket `/v1/realtime` (API OpenAI Realtime
compatible — streaming audio bidirectionnel + tool calling + 19 locales FR).
Kelyos (Next.js) proxifie et gouverne : chaque tool call LFM3 devient une
**proposition #09** vers le kernel — jamais d'exécution directe. Cerveau
texte = Ollama (`qwen3:1.7b`/`lfm3:1.7b`). Budget VRAM ≤ 3,5 Go permanent.

## Technical Context

**Language/Version** : TypeScript 5 / Next.js 16.2.6 / React 19.2.4 ;
Python 3.14 dispo pour outillage ; C++/llama.cpp binaire externe.

**Primary Dependencies** : llama.cpp `llama-server` ≥ b11960 (binaire,
à installer/épingler), Ollama (existant), Silero VAD (onnx, CPU),
pywinauto/pyautogui (agent OS, phase ultérieure).

**Storage** : Neon PostgreSQL via Drizzle (audit, sessions, missions) ;
état vocal borné en mémoire + journal kernel ; aucun blob audio persisté
par défaut (confidentialité).

**Testing** : Vitest (unit/intégration), Playwright (E2E), scripts de
preuve live (`scripts/verify-*.ts` pattern existant), mesures latence
horodatées.

**Target Platform** : Windows 11 local, `127.0.0.1` uniquement — aucun
service cloud vocal.

**Project Type** : web app existante + sidecar inférence local + agent OS.

**Performance Goals** : SC-001 < 3 s premier audio · SC-002 barge-in
< 500 ms · SC-003 brief < 10 s · VRAM permanent ≤ 3,5 Go.

**Constraints** : 5 Go VRAM P2000 (Pascal) ; gouvernance #09 absolue ;
isolation tenant ; zéro secret en log ; licence LFM Open License à
vérifier (R-3).

**Scale/Scope** : 1 opérateur ; ~6 modules neufs + intégrations kernel ;
5 user stories ; reconstruction complète (aucun code vocal existant).

## Constitution Check

- **Article I (evidence)** : chaque moteur = probe réelle ; latences mesurées
  par scripts horodatés ; « connecté » seulement après preuve.
- **Article III (security)** : tool calls LFM3 → catalogue fermé → #09 ;
  agent OS = scopes dédiés + deny-list ; pas d'exécution shell libre.
- **Article IV** : réutilise kernel/missions/catalogue existants — pas de
  cockpit parallèle ; la voix est une surface, pas un système à part.
- **Article V (gates)** : phases AIDF intake→discovery→specification→
  planning→implementation→testing→security→release avec evidence.
- **AGENTS.md** : Spec Kit canonique (ce plan), pas de commit/push.

## Project Structure

### Documentation (this feature)

```text
specs/060-moteur-vocal-agentique/
├── spec.md            # spécification clarifiée (5 US / 16 FR / 7 SC)
├── research.md        # Phase 0 — llama.cpp /v1/realtime, budget VRAM
├── plan.md            # ce fichier
├── data-model.md      # Phase 1 — entités TourVocal/Session/Brief/Agent/Action/Budget
├── contracts/         # Phase 1 — contrat /v1/realtime, tool-call→#09, scopes
├── quickstart.md      # Phase 1 — spike T001 : installer llama-server, mesurer
└── tasks.md           # Phase 2 (/speckit.tasks)
```

### Source Code (repository root)

```text
src/
├── app/api/voice/            # NOUVEAU — routes gouvernées (session, status)
│   ├── session/              # création/validation/fin session vocale (auth + tenant)
│   └── status/               # états honnêtes moteurs (probe réelle)
│   # NOTE 13/11 : pas de route /realtime — Next.js ne termine pas d'upgrade
│   # WS ; le transport WS authentifié est le sidecar bridge ci-dessous.
├── lib/voice/                # NOUVEAU — logique pure testable
│   ├── session-fsm.ts        # états écoute/réponse/approbation/coupé
│   ├── bridge.ts             # bridge WS : auth via /api/voice/session + relais borné
│   ├── sessions.ts           # registre mémoire borné (TTL, isolation tenant)
│   ├── toolcall-bridge.ts    # tool call LFM3 → proposition gouvernée #09
│   ├── catalog-voice.ts      # intents vocales → catalogue fermé d'outils
│   ├── brief-compiler.ts     # faits urgents → contexte structuré court
│   ├── vram-budget.ts        # allocation/éviction modèles par rôle
│   └── probe.ts              # sondes llama-server/Ollama (états honnêtes)
src/components/os/            # MODIFIÉ — interface vocale ultra-épurée (US6)
│   ├── VoiceStage.tsx        # NOUVEAU — scène centrale : orbe + heure/date
│   │                         #   au-dessus, zone texte/réflexion/traitement
│   │                         #   dessous (transcript, FSM, propositions #09)
│   ├── VoiceControls.tsx     # NOUVEAU — 3 icônes (micro, mute, écoute
│   │                         #   continue) sous la zone de statut
│   ├── VoiceResultZone.tsx   # NOUVEAU — zone de résultat à la place du menu
│   │                         #   dock : sorties vocales en direct
│   ├── Dock.tsx              # MODIFIÉ — horizontal bas → vertical gauche
│   ├── Desktop.tsx           # MODIFIÉ — montage VoiceStage/zone résultat,
│   │                         #   retrait widget horloge en doublon
│   ├── MenuBar.tsx           # MODIFIÉ — horloge + bouton micro retirés
│   └── Wallpaper.tsx         # DIAGNOSTIC — restauration du fond (FR-022)
src/store/useVoiceControl.ts  # RÉUTILISÉ — snapshot transcript/FSM étendu
src/store/useVoiceOrb.ts      # RÉUTILISÉ tel quel
src/lib/kernel/               # RÉUTILISÉ tel quel — approvals, missions, audit
scripts/
├── llama-serve.ts            # lanceur llama-server épinglé (version, port, modèle)
├── voice-bridge.ts           # sidecar WS authentifié → /v1/realtime (Next ne fait pas d'upgrade WS)
├── verify-voice-live.ts      # preuve live : latences T0-T7 horodatées
└── spike-lfm3-realtime.py    # T001 — mesure réelle /v1/realtime sur P2000
```

## Phase 0 — Spike bloquant (avant tout code produit)

**T-spike** : installer llama.cpp ≥ b11960 + `llama serve` LFM3-Audio-2B
Q4_K_M sur `127.0.0.1:8080`, ouvrir `/v1/realtime`, mesurer :

- latence premier chunk audio (critère SC-001 < 3 s) ;
- interruption/turn detection (SC-002 < 500 ms) ;
- qualité voix FR (écoute propriétaire — je ne peux pas entendre) ;
- VRAM réelle (`nvidia-smi` pendant inférence) ;
- tool calling effectif.

**Sortie** : GO (latences tenues) / NO-GO → repli cascade
VAD+faster-whisper+Ollama+TTS documenté dans DECISIONS.md. **Aucune
implémentation UI avant ce verdict.**

## Phase 1 — Noyau boucle vocale (spec US1)

- `llama-serve.ts` : service managé, healthcheck, version épinglée.
- `/api/voice/realtime` : proxy WS authentifié (session + tenant), relais
  audio borné, journal des événements (pas de contenu sensible en clair).
- `/api/voice/session` : session vocale (AuthContext existant), timeout,
  révocation.
- `session-fsm.ts` : états purs + transitions testées (écoute→réponse→
  attente-approbation→coupé).
- UI minimale : surface vocale (push-to-talk d'abord — wake word ensuite),
  indicateur d'état honnête.

## Phase 2 — Gouvernance vocale (spec US3 + FR-004)

- `toolcall-bridge.ts` : tool call LFM3 → validation catalogue fermé →
  proposition #09 (fingerprint, scopes) → attente consentement.
- `catalog-voice.ts` : mapping intents→outils gouvernés existants
  (missions, CRM, apps, connecteurs).
- Brief proactif (US2) : `brief-compiler.ts` + `/api/voice/brief` — une
  énonciation, opt-out réglages.

## Phase 3 — Agent OS Windows (spec US4, FR-009/015)

- Catalogue `os.*` : open-app, read-file, ui-type borné — scopes dédiés
  (`os:execute`), deny-list, confirmation renforcée sur classes à risque.
- Sidecar Python (`pywinauto`/`pyautogui`) derrière API gouvernée —
  jamais de shell libre.

## Phase 4 — Budget VRAM + durcissement (spec US5, FR-006/010/011)

- `vram-budget.ts` : politique d'éviction (code à la demande, LFM3
  permanent), monitoring exposé dans Réglages/Boot.
- États dégradés complets (FR-011), audit tours vocaux (FR-012),
  tests d'erreur ≥ 90 % chemins (SC-007), E2E vocal réel.

## Phase 5 — Interface vocale ultra-épurée (spec US6, FR-017..025)

Retour propriétaire du 14/11 : **zéro console/panneau**, orbe central,
heure/date au-dessus, zone de statut sous l'orbe, 3 icônes de contrôle,
dock **vertical à gauche fonctionnel**, zone de résultat, wallpaper
restauré. Référence visuelle/fonctionnelle : projet Jarvis inspecté le
14/11 (audit consigné dans `research.md` § « Référence Jarvis ») —
sous-titres HUD deux flux, curseur, libellé d'état, wake word.

- `VoiceStage.tsx` : scène unique (heure/date au-dessus de l'orbe, zone
  texte/réflexion/traitement dessous) — branchée sur `useVoiceControl.snap`
  (transcript, fsm, error) ; styles épurés sans carte ni contour.
- `VoiceControls.tsx` : micro (PTT), mute, écoute continue — icônes seules,
  état actif reflété, `useVoiceControl.api` existant.
- `Dock.tsx` : refonte verticale gauche (mesure sur Y, menus espaces à
  droite), compat `data-dock-item`/`data-testid` pour l'E2E.
- `VoiceResultZone.tsx` : journal live des sorties vocales (transcription,
  réponses, états, propositions #09) à la place du menu dock.
- `Wallpaper.tsx`/`Desktop.tsx` : diagnostic + restauration du fond ;
  retrait des doublons d'horloge (MenuBar, DesktopWidgets).
- Wake word optionnelle (FR-025) : détection « Kelyos, … » en amont du VAD,
  configurable dans Réglages → Voix, sans casser l'écoute continue.
- Vérification : `tsc`, vitest, E2E dock adapté, capture de référence.

## Risques et mitigations

| Risque | Mitigation |
|---|---|
| `/v1/realtime` trop jeune (R-1) | spike d'abord ; version épinglée ; repli cascade prêt |
| Latence P2000 insuffisante (R-2) | Q4_K_M d'abord, Q8 si marge ; CPU offload partiel ; critère GO/NO-GO chiffré |
| Licence LFM Open License (R-3) | **action humaine requise** avant release — clause commerciale vérifiée par le propriétaire |
| Qualité voix FR insuffisante (R-5) | évaluation spike ; repli TTS local si refus |
| Tool calling LFM3 imprévisible | catalogue fermé + validation stricte des arguments ; tout hors-catalogue → clarification |

## Constitution Check (post-design)

- Aucune route vocale hors gouvernance ; le proxy WS exige session.
- Aucun contenu audio persisté ; audit = métadonnées + décision.
- Fail-closed : moteur absent → état `unavailable`, jamais de simulation.

## Phase 6 — Couverture des actions par app (FR-026/027, révision 16/11)

Objectif propriétaire : **100 % des fonctionnalités des applications
câblées au système vocal/LLM** — chaque fenêtre déclare ce qu'elle sait
faire, le catalogue vocal en dérive ses intents, chaque intent a un
handler réel ou reste `declared` honnête.

### Inventaire mesuré (16/11 — routes API réelles)

| App | Surface API | Intents candidats | Statut cible |
|---|---|---|---|
| Agenda (`calendar`) | `GET/POST /api/calendar` | `calendar.list`, `calendar.event.create` (écriture → #09), `calendar.event.delete` (#09 renforcé) | list=local lecture, create=#09 |
| Mail (`mail`) | `GET/POST /api/mail`, `/messages`, `/[id]`, `/reply` | `mail.list`, `mail.read`, `mail.reply` (envoi → #09 + mail:write) | lectures gouvernées |
| CRM (`crm`) | contacts/deals/pipeline (GET/POST/PATCH/DELETE) | `crm.contact.list/get/create`, `crm.deal.list`, `crm.pipeline.summary` | lectures #09 lecture, écritures #09 |
| ERP (`erp`) | documents/finance/payments/services/installments | `erp.invoice.list`, `erp.finance.summary`, `erp.payment.list` | lectures seulement v1 |
| Production (`production`) | deliverables/time-entries/summary | `production.status`, `production.time.log` (#09) | status lecture |
| Projets (`projects`) | GET/POST/PATCH/DELETE | `project.list`, `project.status` | lectures |
| Notifications | GET/POST | `notif.list`, `notif.dismiss` | lectures |
| Mémoire (`memory`) | POST + `/recall` | `memory.vault.search/remember` → **FR-029 coffre** | spec dédiée |
| Système | `runtime/diagnostic`, `runtime/engines`, `system.info` | `system.status`, `system.info` (existe) | local |
| Recherche | `/api/search` (SERPAPI) | `web.search` (existe, #09 prouvé) | gouverné ✅ |
| Cerveau | `/api/brain/ollama` | `chat.local`, `brain.answer` | local ✅ |
| OS externe | `/api/os/execute` | `os.app.open`, `os.file.read`, `os.ui.type` | os:execute + #09 |
| Apps internes | `useOS.openApp` | `app.open` (existe, local ✅) | local ✅ |

### Architecture

1. **`src/lib/apps/actions.ts`** (nouveau) : déclaration par app des
   intents exécutables `{ id, app, kind: read|write|open, route, params,
   scope, summary }` — **source de vérité unique**, colocalisée avec
   `APP_MAP`.
2. **`catalog-voice.ts` → généré/validé** : les intents `local`/`governed`
   sont construits depuis `actions.ts` ; un test de garde échoue si le
   catalogue diverge de la déclaration des apps (fini la dérive main).
3. **Handlers #09** : après approbation, `resolvePendingProposal` route
   `p.intent` → handler par domaine (`calendar.event.create` → POST
   `/api/calendar` avec corps validé ; `mail.list` → GET ; …). Un intent
   `governed` sans handler enregistré = statut `declared` + réponse
   honnête — **jamais** d'exécution simulée.
4. **Lectures métier — DÉCIDÉ le 16/11 (propriétaire)** : auto-approuvées
   sous scope `*:read` du domaine, **journalisées** dans l'audit vocal ;
   #09 réservé aux écritures et actions sensibles. Un intent `read`
   sans scope `*:read` reste refusé honnêtement.
5. **FR-028** : renforcement du prompt cerveau — réponse informative
   uniquement ; toute prétention d'action sans appel d'outil = bug.
6. **FR-029/030** : hors de cette phase — spec dédiée (coffre mémoire +
   skills AIDF en base), trop volumineuse pour 060.

### Tâches indicative (T060+)

- T060 `lib/apps/actions.ts` + intents v1 (calendar, mail, crm, system)
- T061 catalogue généré depuis actions.ts + garde anti-dérive (test)
- T062 routeur pipeline : intents métier → propositions #09
- T063 handlers post-approbation par domaine (calendar/mail/crm/system)
- T064 lectures auto-approuvées sous `*:read` + audit (DÉCIDÉ 16/11)
- T065 FR-028 prompt anti-hallucination + test
- T066 preuves live : « quel est mon agenda », « crée un RDV demain 10h »,
  « liste mes mails », « ajoute un contact » → chacun = action réelle ou
  refus honnête, jamais d'invention

### Risques

| Risque | Mitigation |
|---|---|
| Trop de « oui » pour des lectures simples | décision T064 : lectures `*:read` sans #09, journalisées |
| Écritures métier = surface #09 large | une classe d'action à la fois, deny-list réutilisée |
| Le LLM contourne le routeur | FR-028 + le pipeline texte prime toujours sur le cerveau |
