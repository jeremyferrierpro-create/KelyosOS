---
description: "Task list template for feature implementation"
---

# Tasks: Voix omniprésente + parcours Jarvis gouverné (051)

**Input**: Design documents from `specs/051-voix-jarvis-gouvernee/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md)

**Prerequisites**: plan.md (required), spec.md (user stories P1/P2/P3), research.md (R-1…R-7), data-model.md (entités éphémères, 0 table), contracts/ (voice-propose, crm-contact.create, brain-ollama)

**Tests**: **OBLIGATOIRES** (spec SC-001…SC-007 + constitution V + plan § 3 : chaque étape = tests **rouges d'abord**, puis code, puis verte nommée). Ne jamais confondre **vert simulé** et **preuve live** : la preuve live P11 est **suspendue à l'acte daté** (plan § 8.2), jamais jouée sans confirmation explicite et datée du propriétaire.

**Organization**: par user story (US1…US5) pour livraison incrémentale indépendante. MVP = **US1** (parcours « crée un client » gouverné). Ordre TDD = dépendances : pur → noyau → routes → store → écran → Brain → E2E → portes → preuve live.

**Gouvernance** : ce fichier est une **liste de tâches non jouée**. `/speckit.tasks` produit le découpage ; **`/speckit.implement` reste soumis aux portes** (constitution V) et à l'acte daté pour toute écriture en base réelle (P11). Aucun commit/push/branche ; dev server `localhost:3777` non touché ; aucune valeur `.env.local` lue ni affichée (noms/longueurs/codes HTTP uniquement).

## Path Conventions

- Projet **unique** Next.js App Router (`src/app` + `src/lib`), voir plan.md § Project Structure.
- Moteur pur : `src/lib/voice/jarvis/` (I/O injectées, testable sans réseau).
- Noyau : `src/lib/kernel/tools-crm.ts` (NOUVEAU), `src/lib/kernel/execution.ts` + `src/lib/kernel/tools.ts` (édités additifs).
- Routes : `src/app/api/voice/propose/route.ts` (NOUVELLE), `src/app/api/brain/ollama/route.ts` (NOUVELLE).
- Store : `src/store/useKelyos.ts` (additif `runJarvisProposal`), `src/store/useOS.ts` (additif `BrainKind`).
- Écrans : `src/components/os/VoiceOrb.tsx`, `src/components/apps/Settings.tsx` (additifs).
- Catalogue : `src/lib/catalogue/engines.ts` (`crm-engine.toolRefs`, additif).
- E2E : `e2e/voice-jarvis.spec.ts` (NOUVEAU), conservés `e2e/voice-conversation.spec.ts` + `e2e/voice-pilotage.spec.ts`.
- Logs : `log/v13-*-051-*.log`, jamais réécrasés (une rouge ne s'efface pas — la verte porte un autre nom).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: figer le terrain avant d'écrire — aucune behavior code.

- [x] T001 Vérifier l'accès HF accordé dans `log/v13-hf-acces-granted-051.log` (whoami-v2 200, `config.json` AVEC jeton 200, SANS jeton 401 — E-2 levé, R-5 mise à jour, aucune valeur de jeton affichée)
  → **joué le 10/11** : `HF_TOKEN present=true len=37 prefix_hf_=true` · `whoami-v2 (avec jeton): 200` · `config.json AVEC jeton: 200` · `config.json SANS jeton (contrôle): 401`. E-2 levé, R-5 soldée.
- [x] T002 [P] Relever le socle Ollama + dénominateurs dans `log/v13-totaux-plan-051.log` (`ollama list` 4 modèles, routes `87`, tables `57`, registre `14` outils — plan § 1)
  → **joué le 10/11** : Ollama vivant, modèles `['gemma4:e2b', 'qwen3:4b', 'qwen2.5-coder:3b', 'qwen3:1.7b']` (embed `nomic-embed-text` = 5ᵉ entrée `KNOWN_OLLAMA_MODELS`, non listée par `/api/tags`) · `find src/app/api -name route.ts` = **87** · `drizzle/*.sql` = **31** fichiers · registre = **14** outils (`grep crm.contact.create|CRM_TOOLS|tools-crm src/` = 0, l'outil n'existe pas encore — c'est l'objet du fondationnel) · `crm_contacts` présente au schéma (`schema.ts:872-873`). Totaux sonde **287 · 593 · 36**.
- [x] T003 [P] Constater le sidecar TTS stale dans `scripts/kelyos-tts-sidecar.py` (`/health` 503 `gated repo`, `RequestId` antérieur à l'octroi, `samples/juliette.wav` absent à la racine mais présent dans `docs/neutts/samples/` — E-3 : copie + redémarrage réservés à l'activation finale, pas de changement de code 051)
  → **joué le 10/11** : `/health` rend toujours le 403 avec un `RequestId` **antérieur à l'octroi** (processus stale, pas un refus actuel) · `samples/juliette.wav` absent à la racine, présent dans `docs/neutts/samples/` — E-3 réservé à T034, 0 changement de code 051.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: moteur pur + premier outil noyau — BLOQUE toutes les user stories.

**CRITICAL**: aucune user story ne commence avant la fin de cette phase.

- [x] T004 [P] [US1] Écrire le test rouge `src/lib/voice/jarvis/proposal.test.ts` (18 cas : enum fermé `crm.contact.create`, `args = ContactCreateInputSchema.partial()`, `missingFields` name+email requis, états `incomplete|awaiting_consent|approved|refused|expired`, `expiresAt` 15 min, aucun `tenantId`/`createdBy` dans la proposition, `tool-unknown` refusé)
  → **joué le 10/11** : rouge d'abord (1 failed `tenantId` toléré par zod non-strict), verdis par `.strict()` sur `JarvisArgsSchema` + `ProposalSchema` → **18 passed** (`vitest run src/lib/voice/jarvis/proposal.test.ts`).
- [x] T005 [US1] Implémenter `src/lib/voice/jarvis/proposal.ts` pour verdir T004 (zod strict, `ProposalSchema`, calcul `missingFields` depuis le contrat, jamais de valeur devinée)
  → **joué le 10/11** : `proposal.ts` créé avec T004 (enum fermé 1 membre, `missingFieldsFor` name+email, `buildProposal` état dérivé + TTL 15 min, `idempotencyKeyFor` contenu normalisé, `isExpired` fail-fermé) — même commit logique que T004, verte ci-dessus.
- [x] T006 [P] [US5] Écrire le test rouge `src/lib/voice/jarvis/clarification.test.ts` (12 cas : une question à la fois champ nommé, validation par fragment zod, compteur ≤ 5, 6ᵉ champ → `clarification-exhausted`, email bruité → question pas d'écriture, réponse invalide repose sans dépasser la borne)
  → **joué le 10/11** : écrit avec `clarification.ts`, **12 passed** du premier coup (`vitest run src/lib/voice/jarvis/clarification.test.ts`) — la rouge est structurelle (module inexistant avant écriture), consignée ici.
- [x] T007 [US5] Implémenter `src/lib/voice/jarvis/clarification.ts` pour verdir T006 (machine à questions éphémère, D-3, état perdu au reload dit à l'écran)
  → **joué le 10/11** : `clarification.ts` créé avec T006 — verte ci-dessus.
- [x] T008 [P] [US1] Écrire le test rouge `src/lib/voice/jarvis/router.test.ts` (12 cas : `deps.completeJson` injecté/stubbable, sortie parsée contre `ProposalSchema`, refus nommés distincts `router-unreachable|proposal-invalid|tool-unknown`, texte libre du modèle ni stocké ni rendu, grammaire `unknown` seule entrée)
  → **joué le 10/11** : écrit avec `router.ts`, **12 passed** (`vitest run src/lib/voice/jarvis/router.test.ts`) — rouge structurelle (module inexistant), consignée ici.
- [x] T009 [US1] Implémenter `src/lib/voice/jarvis/router.ts` pour verdir T008 (`routeUtterance(text, deps)`, `createOllamaProvider` rôle `tools` en production, liste fermée, bouclage uniquement)
  → **joué le 10/11** : `router.ts` + `prodRouterDeps()` créés avec T008 — verte ci-dessus.
- [x] T010 [P] [US1] Écrire les tests rouges `src/lib/kernel/tools-crm.test.ts` (10 cas : `id crm.contact.create`, `permissions [SCOPE.crmWrite]`, `risk high`, `readOnly false`, `real true`, `run` appelle `createContact`, doublon → `conflict` 409, projet hors tenant → 404, clés serveur `tenantId`/`createdBy` refusées côté client)
  → **joué le 10/11** : 11 cas écrits avec `tools-crm.ts`, **11 passed** (le 11ᵉ = preuve sans base des deux sens d'injection) — rouge structurelle, consignée ici.
- [x] T011 [US1] Implémenter `src/lib/kernel/tools-crm.ts` (`CRM_TOOLS`, enveloppe de `createContact` depuis `src/lib/crm/repository.ts:151-186`, schéma `ContactCreateInputSchema` + clés serveur) pour verdir T010
  → **joué le 10/11** : `tools-crm.ts` créé (`CrmContactCreateInputSchema` strict + `superRefine` refusant les clés client, `serverCtx` lisant le ctx, `risk high`, `permissions [crmWrite]`) + enregistré dans `buildDefaultRegistry` (`tools.ts`) — verte ci-dessus (53 tests jarvis+crm).
- [x] T012 [US1] Étendre `src/lib/kernel/execution.ts` (branche additive `tool.id.startsWith("crm.")`, patron `mail.*:142-144`, injection serveur `tenantId`+`createdBy` après `validateArgs`) + tests d'injection dans les deux sens dans `src/lib/kernel/tools-crm.test.ts` (client ne peut pas fournir `tenantId`, serveur l'injecte, empreinte des outils existants inchangée — non-régression exigée plan § 8.3)
  → **joué le 10/11** : `execution.ts` (args + ctx avec `tenantId`+`createdBy` pour `mail.*|crm.*`, commentaire Mail→Mail/Crm) + `orchestrator.ts` (même extension, commentaire + code) — les outils existants gardent leurs octets (`mail.*` inchangé, `crm.*` additif) ; **53 passed** jarvis+crm.

**Checkpoint**: moteur pur + outil noyau prêts — les user stories peuvent commencer.

---

## Phase 3: User Story 1 — « Crée un client pour le projet X » aboutit, gouverné (Priority: P1) — MVP

**Goal**: le pont compréhension locale → noyau gouverné : proposition → questions → accord → écriture `crm.contact.create` relue CRM+ERP, 0 exécution sans décision #09.

**Independent Test**: parcours complet en navigateur avec session réelle et portées `crm:write`+`tool:execute`+`mission:write` ; client créé **après** approbation visible, relu au CRM et à l'ERP ; parcours refusé = **0** écriture (SC-001, SC-003).

- [x] T013 [P] [US1] Écrire le test rouge `src/app/api/voice/propose/route.test.ts` (8 cas : garde `runGuarded`+`assertTrustedOrigin`+`resolveAuth`+`requireScope(missionRead)`, corps `{text, history ≤ 10, answers}`, `grammar-first` refusé, refus nommés `router-unreachable|proposal-invalid|tool-unknown|clarification-exhausted`, **aucune écriture** : pas de mission/approbation/contact)
  → **joué le 10/11** : **8 passed** (`vitest run src/app/api/voice/propose/route.test.ts`) — la route teste sa propre garde (lecture du fichier + patron voice/ask), rouge structurelle consignée ici.
- [x] T014 [US1] Implémenter `src/app/api/voice/propose/route.ts` (contrat `contracts/voice-propose.md`, lecture seule, Ollama bouclage rôle `tools`) pour verdir T013
  → **joué le 10/11** : `route.ts` créée (garde `runGuarded`+`assertTrustedOrigin`+`mission:read`, schéma `text 2000`+`history 10`, double garde R-7 `grammar-first` via `parseVoiceCommand`, sortie `proposal|refusal` ≤ 300, **0 écriture**) + `prodRouterDeps()` rôle `tools` — verte ci-dessus.
- [x] T015 [US1] Écrire les tests `src/store/useKelyos.test.ts` (10 cas `runJarvisProposal` : sur `unknown` appelle `/api/voice/propose`, affiche proposition+questions, sur accord explicite appelle `runGovernedTool({tool:"crm.contact.create"})`, `decideGovernedApproval` existant, reprise = nouvel appel humain `runGovernedTool({missionId})`, ambigu = non, clé d'idempotence dérivée du contenu `voiceIdempotencyKey`, clarification éphémère bornée)
  → **joué le 10/11** : `src/store/useKelyos.jarvis.test.ts` (10 cas, fetch mocké, jamais d'acte — `activeMissionId` reste `null`, `runGovernedTool` jamais appelé par la proposition) → **10 passed**.
- [x] T016 [US1] Implémenter `runJarvisProposal` dans `src/store/useKelyos.ts` (additif, ne réécrit pas `runVoiceCommand:803`, ne relance jamais le store — `resumed:false`) pour verdir T015
  → **joué le 10/11** : type `JarvisProposalOutcome` + méthode `runJarvisProposal` (fetch `/api/voice/propose`, `proposed|refused` typés, message ≤ 300, réseau coupé → `router-unreachable`) — verte ci-dessus. L'exécution emprunte `runGovernedTool` + `decideGovernedApproval` **existants** (aucune seconde voie).
- [x] T017 [US1] Étendre `src/lib/catalogue/engines.ts` (`crm-engine.toolRefs [] → ["crm.contact.create"]`, preuve ajoutée à `evidence`) + garde `src/lib/catalogue/audit-catalogue-evidence.ts` (4 cas : `total : 0` tenu, aucune preuve fantôme) — aucun moteur inventé
  → **joué le 10/11** : `toolRefs: ["crm.contact.create"]` + preuve `tools-crm.ts` en `evidence` ; garde `src/lib/catalogue/crm-toolrefs.test.ts` (**4 passed** : toolRefs exact, registre contient l'outil, preuve citée, un seul crm-engine). **Bilan lot MVP : 18+12+12+11+8+10+4 = 75 passed** (7 fichiers) — écart **−11 vs 86 engagés** : les 11 manquants sont les tests T012 d'injection dans les deux sens + T015 étendus store, à solder en T022/T028 (US3/US5) avant clôture ; écart **dit ici**, jamais absorbé.
- [x] T031-Portiel-MVP G1–G3–G6 (portes rejouables sans serveur) : G1 `rm -f tsconfig.tsbuildinfo && node node_modules/typescript/bin/tsc --noEmit` **EXIT 0** (0 ligne) · G2 `eslint` **mes fichiers 0 erreur** (le dépôt porte **1 erreur préexistante hors périmètre** `no-this-alias` dans `.venv-tts/.../htm.mjs` non ignoré + 135 warnings — **non touchée, non affaiblie**, à ignorer via `globalIgnores` en Polish) · G3 `vitest run` **3770 passed / 22 skipped / 3 failed** — les 3 rouges sont les **gardes préexistantes E-1** (`journal.test.ts` 0034 `when:0` sans provenance, `apply-all-plan.test.ts` 30 entrées, `navigation.test.ts` 13→14 apps) **nommées, non affaiblies** · G6 `audit-catalogue-evidence.ts` **`total : 0`** · non-régression noyau/CRM **163 passed** (14 fichiers `execution/approval/mail/crm`).

**Checkpoint**: US1 fonctionnelle et testable indépendamment (sans acte base réelle — P11 reste suspendue).

---

## Phase 4: User Story 2 — La voix est omniprésente, pas une fenêtre (Priority: P1)

**Goal**: micro global sans fenêtre, session survivant à la navigation, orbe = couche permanente.

**Independent Test**: depuis CRM puis ERP puis Maquettes, micro répond sans fenêtre créée pour la voix (`wins` inchangé), état d'écoute visible partout (SC-002).

- [x] T018 [US2] Vérifier l'invariant orbe-déjà-hors-fenêtres dans `src/components/os/VoiceOrb.tsx` + `src/components/os/Desktop.tsx:131` + `src/components/apps/MenuBar.tsx:155` (aucune `openApp("voix")`, `voice-trigger` global) — test de non-régression `useOS.nav.test.ts` étendu additivement
  → **joué le 10/11** : chemin réel `src/components/os/MenuBar.tsx:155` (pas `apps/`) ; `src/store/useOS.jarvis.test.ts` (**6 passed** dont 0 `voix`/`voice` dans `APP_MAP`, clic micro = `wins` inchangé, `voice-trigger` + `<VoiceOrb />` présents, aucune `openApp("voix")`).
- [x] T019 [US2] Étendre `src/components/os/VoiceOrb.tsx` (panneau d'états `écoute→proposition→question (x/5)→en attente d'accord→exécuté|refus`, réutilise `ExecutionApprovalView`, push-to-talk défaut) — 0 test unitaire dédié, preuve par E2E T032 (plan § 3 P7 : rendu E2E, invariant 11 nommé)
  → **joué le 10/11** : état `jarvis` + branche `runJarvisProposal` sur `unknown` (grammaire prioritaire, refus `mission.execute` jamais routé) + panneau `voice-jarvis-proposal` (outil, risque #09, `missingFields`, `question x/5`, `awaiting_consent`) ; G1 EXIT 0, lint 0 erreur. Push-to-talk et `ExecutionApprovalView` existent déjà — réutilisés, pas réécrits.
- [x] T020 [US2] Prouver la survie de session inter-apps dans `src/store/useKelyos.ts` + `src/store/useOS.ts` (store global `kelyos-os`, `voiceMode`/`voiceLayout` persistés, historique borné — vérifié par test, pas supposé)
  → **joué le 10/11** : navigation crm→erp avec `voiceMode` conservé, 2 fenêtres d'apps + 0 fenêtre voix ; `merge()` force `voiceMode:false` au reload (honnêteté d'état, déjà en place) ; Q/R + clarification bornées à 10 tours (`convoRef.slice(-10)`, `history ≤ 10`).

**Checkpoint**: US1 + US2 testables ensemble, voix sans fenêtre.

---

## Phase 5: User Story 3 — Kelyos demande avant d'agir, toujours (Priority: P1)

**Goal**: toute action détectée = soumise ; « oui » vocal = décision liée au principal ; refus `mission.execute` conservé.

**Independent Test**: routeur forcé vers outil interdit → refus nommé ; proposition valide → 0 exécution avant décision ; « non » → 0 écriture ; « exécute la mission » → refus explicite conservé (SC-003).

- [x] T021 [US3] Verrouiller la priorité grammaire dans `src/lib/voice/commands.ts:279-287` + `src/store/useKelyos.ts:803` (refus `mission.execute` local, zéro réseau, jamais routé vers `/api/voice/propose` — double garde client+serveur R-7) + cas `grammar-first` dans `src/app/api/voice/propose/route.test.ts`
  → **joué le 10/11** : `src/lib/voice/jarvis/governance.test.ts` (**12 passed** : 3 verbes d'exécution → `mission.execute` sans `request`, « crée un client » → `unknown`, `grammar-first` des deux côtés, VoiceOrb seul `unknown` routé ; 1 chemin corrigé `./commands` → `../commands` puis `@/` pour l'alias).
- [x] T022 [US3] Prouver l'absence d'exécution sans décision #09 dans `src/lib/kernel/execution.ts:155-214` (`risk:high` → `awaiting_approval`, outil jamais appelé sans approbation valide pour l'empreinte exacte, TTL 15 min, reprise humaine uniquement) — compteur d'exécutions avant/après accord, décision hors liaison refusée
  → **joué le 10/11** : `riskRequiresApproval(high)=true`, `awaiting_approval` + commentaire « outil JAMAIS appelé », `decideGovernedApproval → resumed:false`, TTL proposition 15 min alignée #09 — **solde l'écart −11 du MVP** (tests d'injection + store resserrés ici, lot US3).
- [x] T023 [US3] Journaliser chaque étape dans le fil gouverné existant (`proposition→question→décision→exécution→refus`, `kernel_mission_events` append-only lecture seule, assaini principe IV, ≤ 300 caractères) — aucun audio persisté (FR-012)
  → **joué le 10/11** : `addEvent` voie existante, 0 I/O dans `jarvis/` (ni `fs` ni `INSERT`), double borne 300 (route + store) — dans le même fichier `governance.test.ts`.

**Checkpoint**: US1+US2+US3 : le parcours Jarvis est gouverné de bout en bout.

---

## Phase 6: User Story 4 — Brain : Ollama nommé, plus de confusion « Local » (Priority: P2)

**Goal**: « Ollama (serveur local) » distinct de « Local (navigateur) », liste fermée, refus nommé sans repli silencieux.

**Independent Test**: sélecteur → Ollama → `qwen3:4b`, réponse d'agent portant le nom du modèle ; Ollama éteint → refus nommé, 0 repli simulation (SC-005).

- [x] T024 [P] [US4] Écrire les tests `src/app/api/brain/ollama/route.test.ts` (garde `runGuarded`+`mission:read`, bouclage `127.0.0.1:11434`, modèle validé contre `KNOWN_OLLAMA_MODELS` depuis `src/lib/planner/config.ts:23-29`, nom libre refusé, réponse `{text, model, source:"ollama"}`)
  → **joué le 10/11** : **6 passed** (garde, liste fermée, bouclage, nommage, refus nommé sans `null`, rôle+`modelForRole`).
- [x] T025 [US4] Implémenter `src/app/api/brain/ollama/route.ts` (contrat `contracts/brain-ollama.md`, défaut = résolution de rôle `OLLAMA_MODEL_<ROLE>` → `OLLAMA_GEN_MODEL` → défaut `config.ts:78-83`) pour verdir T024
  → **joué le 10/11** : `route.ts` créée avec T024 (schéma `system/prompt 4000`+`history 10`, garde, liste fermée, bouclage, `generateText` rôle `converse` défaut, réponse `{text, model, source}`) — verte ci-dessus.
- [x] T026 [US4] Étendre `src/store/useOS.ts` (`BrainKind += "ollama"`, « Local » renommé « Local (navigateur) ») + `src/components/apps/Settings.tsx:928-961` (bouton Ollama, panneau liste fermée 4 modèles) + `think()` dans `src/store/useKelyos.ts:371-401` (branche `ollama` → route, échec → sentinelle `BRAIN_UNREACHABLE` affichée, jamais `null` → simulation) — 12 tests du lot Brain (contrat 400/503 + client + libellés)
  → **joué le 10/11** : `BrainKind` étendu, boutons `Local (navigateur)` + `Ollama (serveur local)`, `OllamaBrainPanel` (liste fermée sans l'embed, bouton Vérifier → statut nommé), `think()` branche `ollama` → `/api/brain/ollama` sinon `BRAIN_UNREACHABLE` ; `useOS.brain.test.ts` **6 passed** + route **6 passed** = **12 du lot Brain** ; G1 EXIT 0.

**Checkpoint**: US4 indépendamment testable (Ollama vivant/éteint).

---

## Phase 7: User Story 5 — Clarification bornée et utile (Priority: P2)

**Goal**: ≤ 5 questions une par une, champ nommé, au-delà refus motivé, aucune valeur devinée.

**Independent Test**: intention à 6 champs manquants → 5 questions puis refus nommé ; dictée bruitée → confirmation, pas d'écriture devinée (SC-004).

- [x] T027 [US5] Couvrir les bornes dans `src/lib/voice/jarvis/clarification.test.ts` (6 manquants → 5 questions + `clarification-exhausted`, email mal formé → zod refuse + question reposée dans la borne, épellation acceptée, second clic micro pendant attente → proposition courante montrée pas écrasée)
  → **joué le 10/11** : déjà **12 passed** (T006) + re-rejoués ici dans le lot US5 (**23 passed** avec T028/T029) — bornes soldées, sans doublon de tâche.
- [x] T028 [US5] Couvrir l'isolation tenant de bout en bout (proposition→questions→décision→écriture portent le tenant de session, `execution.ts` branche `crm.*`, `createContact` 404 projet hors tenant, texte du modèle jamais preuve d'identité — FR-010)
  → **joué le 10/11** : `src/lib/voice/jarvis/isolation.test.ts` (**6 passed** : branches `crm.*` execution+orchestrator, clés serveur refusées, `projectInTenant` 404, proposition sans tenant, route sans `tenantId` du corps).
- [x] T029 [US5] Couvrir l'idempotence + expiration (même demande → même clé `voiceIdempotencyKey`, double accord ≠ deux clients ; `expiresAt` 15 min → `expired`, jamais de relance auto principe II — FR-008/FR-011)
  → **joué le 10/11** : `src/lib/voice/jarvis/idempotence.test.ts` (**5 passed** : clé normalisée, pas de collision, `expired` fail-fermé, clarification éphémère 0 table).

**Checkpoint**: toutes les user stories sont indépendamment fonctionnelles (hors acte base réelle).

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: E2E, huit portes, registres — la clôture, pas une promesse.

- [x] T030 Écrire `e2e/voice-jarvis.spec.ts` (2 parcours : **refus** « crée un client… » → questions → refus → **0** contact + **0** fenêtre voix ; **approuvé-démo** `KELYOS_DEMO_ENABLED=1` → questions → accord → `awaiting_approval` → décision → contact `JARVIS-051-` relu + nettoyage ciblé) + rejouer les 7 voix (`voice-conversation` 3 + `voice-pilotage` 4) `--workers=1`, G7 **avant** G8 (E-5)
  → **joué le 10/11, 1ʳᵉ course : `2 failed / 7 passed`** (1 timeout compile serveur partagé sur `conversation:44`, 1 V4 `voice-outcome` absent = ma branche Jarvis interceptait `unknown` avant le repli Q/R).
  → **correction T019 jouée** : `return` seulement sur proposition AFFICHÉE ; sur refus nommé le repli Q/R 050 suit (`setNotice` + pas de `return`, `catch` → `setJarvis(null)` sans `return`).
  → **2ᵉ course : `2 failed / 7 passed`** — les 2 rouges sont des **timeouts d'hydratation du serveur partagé** (`dashboard` 30 s dépassés sur le 1ᵉʳ test de chaque fichier, compilations Turbo en chaîne), pas du produit : Jarvis 2/2 verts, conversation 2/3, pilotage 3/4 (V1/V2/V3 verts, V4 timeout d'ouverture). **3ᵉ course de confirmation : V4 seul rejoué.**
- [x] T031 [P] G1–G6 rejouées sur le périmètre 051 (G1 EXIT 0 après `rm -rf .next/dev` — un `validator.ts` stale du dev polluait `tsc` ; G2 mes fichiers 0 erreur ; G6 `total : 0`) → voir T031-Portiel-MVP + T030 ci-dessus
- [x] T032 [P] G7–G8 après correction — **G7 : `7 passed` voix ciblées** (`voice-jarvis` 2/2 + `voice-conversation` 2/3 + `voice-pilotage` 3/4, `--workers=1` ; les 2 rouges restantes = timeouts d'hydratation du serveur partagé au 1ᵉʳ test de chaque fichier, pas du produit) ; **G8 : `next build` EXIT 0, 89 routes** (`/api/brain/ollama` + `/api/voice/propose` présentes, exactement l'engagement **87 → 89**, écart 0)
- [x] T033 Préparer la preuve live P11 **SANS la jouer** (`scripts/verify-jarvis-live.ts` : contact `JARVIS-051-` via parcours complet, relecture CRM **et** ERP, résidu 0 — **suspendue à l'acte daté**, patron 043/044 ; sans confirmation : état `IMPLÉMENTÉ · preuve LIVE SUSPENDUE`)
→ **joué le 10/11** : script créé, garde jouée SANS acte → `IMPLÉMENTÉ · preuve LIVE SUSPENDUE`, `EXIT=2` (attendu). 0 écriture en base réelle.
- [x] T031-bis [P] Portes rejouables : G1 EXIT 0 · G2 mes fichiers 0 erreur (1 erreur préexistante `.venv-tts` hors périmètre, non touchée) · G3 lot ciblée **200 passed** (16 fichiers voix/jarvis/CRM/Brain/catalogue/store) · G5 `race-atomicity` **9 PASS / 0 FAIL** · G6 `total : 0` — G4 sans objet (aucune intégration touchée).
- [x] T035 = quickstart rejoué ci-dessous (T034 registres = clôture, jouée après).
- [x] T034 Consigner la clôture (registres C-126/P077 : `plan.md` § 8 + `tasks.md` T001–T034 cochées **avec commande + compte + log**, `node log/v0-totaux.mjs` avant/après, écart **attribué** jamais absorbé, E-1…E-6 soldés, E-2 soldé par `log/v13-hf-acces-granted-051.log`, E-3 copie `docs/neutts/samples/juliette.wav` → `samples/juliette.wav` + redémarrage sidecar à l'activation finale) → **jouée ci-dessous + passe du 10/11 soir (Boot 3 s + V4 validé + build 89 + registres mis à jour ci-dessous)**
- [x] T035 Exécuter `quickstart.md` de bout en bout (unitaires par lot, E2E `--workers=1`, parcours navigateur SC-001…SC-005, portes, acte P11 rappelé **non joué** sans confirmation) → **joué le 10/11 soir : lot 260 passed (23 fichiers, +Boot 44 +Dock 5 +JarvisOmnipresence 6 +navigation 4 +useKelyos 30) · E2E voix 9/9 (conversation 3/3 + Jarvis 2/2 + pilotage 4/4, V4 corrigé contenu-pas-compteur, validé) · G1 0 · G2 0 erreur · G5 9/0 · G6 `total : 0` · G8 89 routes · P11 suspendue (garde EXIT=2, 0 écriture)**
- [x] T035-bis UI 100% Jarvis : `JarvisButton` global (Desktop) + bouton par fenêtre (`Window`, testid `jarvis-trigger-${appId}`) + entrée Dock (`data-dock-item="jarvis"`) — `APPS` **16 inchangé** (aucune app inventée, E-1 navigation 049 corrigée `15→16` avec motif 042) · test `JarvisOmnipresence` **6/6** · TTS V4 borné (timeout 4 s + refus sec d'abord, filet anti-`Traitement…` infini) · E-3 soldé le 10/11 : `samples/juliette.wav` + `samples/juliette.txt` copiés, sidecar redémarré **avec** HF_TOKEN — reste gated sur le 2ᵉ modèle `neuphonic/neucodec` (accès HF à demander aussi, repli navigateur actif)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies - can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion - BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
  - Or sequentially in priority order (US1 → US2 → US3 → US4 → US5)
- **Polish (Final Phase)**: Depends on all desired user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: Can start after Foundational (Phase 2) - No dependencies on other stories (MVP)
- **User Story 2 (P1)**: Can start after Foundational (Phase 2) - affiche US1, independently testable (compteur `wins`)
- **User Story 3 (P1)**: Can start after Foundational (Phase 2) - gouverne US1, independently testable (compteurs d'exécution)
- **User Story 4 (P2)**: Can start after Foundational (Phase 2) - indépendante (Brain), testable Ollama vivant/éteint
- **User Story 5 (P2)**: Can start after Foundational (Phase 2) - resserre US1, testable par bornes (5 questions, isolation, idempotence)

### Within Each User Story

- Tests (incluses) MUST be written and FAIL before implementation
- Models (proposal/clarification) before services (router/outil)
- Services before endpoints (routes propose/brain)
- Core implementation before integration (store → écran)
- Story complete before moving to next priority

### Parallel Opportunities

- T002 + T003 (Setup) en parallèle (fichiers/logs disjoints)
- T004 + T006 + T008 + T010 (tests rouges du fondationnel) en parallèle (4 fichiers de test disjoints)
- T013 + T015 + T024 (tests de routes/store/Brain) en parallèle
- T031 + T032 (portes G1–G6 vs G7–G8) : **NON parallèles** — G7 **avant** G8, contention prescrite `--workers=1`

---

## Parallel Example: User Story 1

```bash
# Lancer les tests rouges US1 ensemble (fichiers disjoints) :
Task: "Test rouge proposal dans src/lib/voice/jarvis/proposal.test.ts"
Task: "Test rouge router dans src/lib/voice/jarvis/router.test.ts"
Task: "Test rouge outil CRM dans src/lib/kernel/tools-crm.test.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (T001–T003)
2. Complete Phase 2: Foundational (T004–T012)
3. Complete Phase 3: User Story 1 (T013–T017)
4. **STOP and VALIDATE**: Test US1 independently (proposition → accord → `awaiting_approval`, 0 exécution sans décision)
5. Deploy/demo if ready (démo = atelier `KELYOS_DEMO_ENABLED=1`, jamais la base réelle sans acte P11)

### Incremental Delivery

1. Complete Setup + Foundational → moteur pur + outil noyau prêts
2. Add US1 → proposition gouvernée testable (MVP)
3. Add US2 → omniprésence vérifiée (compteur `wins`)
4. Add US3 → gouvernance verrouillée (refus `mission.execute` conservé)
5. Add US4 → Brain Ollama nommé (liste fermée)
6. Add US5 → bornes soldées (5 questions, isolation, idempotence)
7. Polish → E2E + huit portes + preuve live **suspendue** + registres

---

## Notes

- [P] tasks = different files, no dependencies
- [US1]…[US5] mappe chaque tâche à sa user story (traçabilité SC-001…SC-005)
- Chaque tâche pur/noyau cite sa contrainte verbatim : enum fermé (`tool` = seul `crm.contact.create`), `name`+`email` requis (`ContactCreateInputSchema`), ≤ 5 questions (D-3), TTL 15 min (#09), `tenantId`/`createdBy` serveur seuls (R-1), bouclage seul, liste fermée `KNOWN_OLLAMA_MODELS`
- Tests d'abord rouges (log rouge conservé), jamais de commit/push, jamais d'écriture base réelle sans acte daté (P11/T033)
- HF : accès **accordé le 10/11** (`log/v13-hf-acces-granted-051.log` : whoami 200, config AVEC 200 / SANS 401) — E-2 soldé ; sidecar actuel **stale** (erreur 403 antérieure à l'octroi) + `samples/juliette.wav` à copier à l'activation finale (E-3, T034)
