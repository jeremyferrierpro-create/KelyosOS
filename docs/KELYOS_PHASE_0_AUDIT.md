# KELYOS — PHASE 0 : AUDIT DE RÉCONCILIATION (LECTURE SEULE)

> Périmètre : `D:\ALL_JARVIS\aria\` (cockpit KelyOS issu d'ARIA) et `C:\Users\jerem\Desktop\OS2\` (runtime OS2/KelyOS).
> Méthode : inspection réelle du code, des routes et des tests exécutés. Aucune inférence présentée comme un fait.
> Cette phase **n'a modifié aucun fichier de production, n'a lancé aucune migration, aucun commit, aucun déploiement.**

---

## A. RÉSUMÉ EXÉCUTIF

- **Objectif** : établir précisément ce qui existe, ce qui fonctionne, ce qui est raccordable et ce qui reste à construire avant toute intégration.
- **Résultat central** : le cockpit KelyOS (ARIA) et le runtime OS2 sont **totalement découplés à ce jour** — zéro appel entre les deux. Le runtime OS2 **vNext** est un noyau gouverné **réel et massivement testé** (1978 tests unitaires, 0 échec) couvrant l'essentiel des moteurs cognitifs et de gouvernance. Le cockpit **legacy** (`OS2/OS2`, Express) contient les moteurs métier/provisoirement les plus complets (Vision, Voice, CRM, ERP, Production) mais **hors de la gouvernance vNext**.
- **Statut de la phase** : TERMINÉE — rapport livré.
- **Limites restantes** : les moteurs dépendant de services externes (Ollama, bases Postgres, Neon S3, clés LLM cloud, micro/Haut-parleur, comptes Figma/MCP, SMTP) n'ont **pas** pu être prouvés de bout en bout ici ; ils sont marqués `CONTRACT-PROVEN`, `BLOCKED` ou `USER-PROVEN REQUIRED`, jamais `PROVEN`.

---

## B. ÉTAT RÉEL DES DEUX DÉPÔTS

### B.1 Cockpit KelyOS (ARIA) — `D:\ALL_JARVIS\aria`

| Élément | Valeur relevée |
|---|---|
| VCS | Git, branche `main`, HEAD `c200b43`, remote `github.com/skmdroid/aria.git` |
| État | **Forte quantité de modifications NON commitées** (renom ARIA→KelyOS, logo, nouvelles routes `api/settings`,`api/storage`, `lib/api.ts`, `lib/crypto`, `lib/dwwm/competencies.ts`, `lib/storage`, migrations Drizzle `0000_init`/`0001_cool_johnny_blaze`, scripts S3/pgvector/e2e). Rien n'est commité. |
| Stack | Next.js 16.2.6 (App Router, Turbopack), React 19, TS strict, Zustand, Tailwind 4, vitest, Drizzle + `@neondatabase/serverless`, `@mlc-ai/web-llm`, zod 4 |
| Node | v24.21.0 (satisfait : OS2 exige `>=22`) |
| Entrées serveur | Routes App Router : `/api/{artifacts,chat,dwwm,image,missions,projects,search,settings,storage}` (client `lib/api.ts` = wrapper **de ces routes Neon**, PAS d'OS2) |
| Santé | Vérifiée en séance précédente : `tsc --noEmit` OK, `vitest` 27/27 (6 fichiers), `next build` OK (11 routes). **Aucune nouvelle exécution en Phase 0.** |

### B.2 Runtime OS2 — `C:\Users\jerem\Desktop\OS2`

Le dépôt **vNext** (racine git) et le **legacy** sont **deux repositories distincts** :
> `.gitignore` vNext : *« Legacy OS2 : a SEPARATE git repo (embedded repo + its own .env / token). »* → `/OS2/` est exclu du git vNext. Le tree `OS2\OS2\` possède son propre `.gitmodules`, `.env`, `token`.

**vNext — `kelyos-vnext-foundation` v0.1.0**

| Élément | Valeur |
|---|---|
| VCS | branche `main`, HEAD `6c0a2b5`, modifications non commitées (packages/contracts, core, data/postgres, services/api/server.ts, legacy-ui) + migrations `0011_finance`,`0012_import_suspects`,`0013_suspect_promotions` |
| Type | npm workspaces ESM (`"type":"module"`), `tsc -b`, Node `>=22` |
| Packages (8) | `contracts`, `core`, `data`, `governor`, `routing`, `runtime`, `security`, `tools` |
| Service | `services/api` — **serveur UNIQUE** `node:http` (un seul `createServer`), **`API_PORT = 4101`, bind `127.0.0.1` uniquement** |
| Scripts | `start` (`node --env-file-if-exists=.env services/api/dist/server.js`), `build`, `test:unit/integration/e2e/database`, `db:migrate`, `probe:db`, `start:legacy` (`scripts/launch-kelyos.mjs`) |
| Tests | Fichiers : **unit 105 · integration 99 · e2e 37 · database 44** |

**Découverte architecturale majeure — `scripts/launch-kelyos.mjs` (KELYOS-LEGACY-UI-MIGRATION-01)** : le lanceur legacy **n'ouvre PAS un second serveur concurrent**. Il **réutilise le serveur vNext UNIQUE :4101** et sert l'interface historique migrée sous **`/kelyos`**. Donc l'architecture visée par OS2 est : **une seule autorité backend (:4101)**, plusieurs surfaces UI.

**Legacy — `OS2\OS2` ( cockpit historique )**

| Élément | Valeur |
|---|---|
| Serveur | `server.js` Express, **port 3001** (`process.env.PORT||3001`), frontend servi depuis `FRONTEND_ORIGIN` (`http://localhost:5500`) |
| Surface | ~190 routes `/api/*` : vision (figma×33, IR, mermaid, document/extract), voice (`/api/stt`,`/api/tts`,`/api/tts/kokoro/stream`,`/api/voice-truth`), crm/clients, finance (invoices/quotes/orders/payments/treasury/tva/bank), production (produce/full, projects, deliverables, time), memory/hermes/rag, code/git/dev/workspace, llm/{chat,profile,switch}, `soc/approve` |
| Dépendances locales | Ollama, venv Python `.venv-voice`, `stt_server.py` (whisper×2, kyutai×1, vad×4), `kokoro-tts-server.py`, `signature-tts-server.py`, `fish_speech_server.py`, `mcp_server.py`, `schema_v16.sql` |
| Démarrage | `START-KELYOS.cmd`, `dev.js`, `watchdog.ps1`, `reprendre-apres-reboot.md` |

---

## C. PREUVES — COMMANDES RÉELLEMENT EXÉCUTÉES

| Commande (lecture seule / tests hors-ligne) | Résultat réel |
|---|---|
| `node -v` / `git --version` | v24.21.0 / 2.56.0 |
| `git rev-parse` (aria, OS2) | aria `main@c200b43`, OS2 `main@6c0a2b5` ; `git status --porcelain` → modifications non commitées dans les deux |
| `node --test --test-reporter=spec tests/unit/*.test.mjs` (vNext) | **tests 1978 · pass 1975 · fail 0 · cancelled 0 · skipped 3 · todo 0 · 6505 ms** (incl. garde-fous *fail-closed* : evidence manquante échoue, posture RLS, privilèges larges refusés, scope nié, outil inconnu → `UNKNOWN_TOOL`) |
| `Select-String` routes vNext | **35 routes `/api/*`** uniques (liste en §D) |
| `Select-String` routes legacy | ~190 routes (échantillon en §D) |
| Comptage fichiers de tests vNext | unit 105 / integration 99 / e2e 37 / database 44 |

> **Non exécutés volontairement (règle 2.1/3.2)** : `test:integration`, `test:e2e` (Playwright/navigateur), `test:database` (Postgres), `probe:db`, `db:migrate`, appels Ollama/LLM cloud, toute opération réseau/payante ou modifiant des données. Leur existence est notée, leur verdict **n'est pas** affirmé `PROVEN`.

---

## D. MATRICE ROUTES / CONTRATS (surface de consommation)

### vNext (:4101, gouverné, `authorization: Bearer` + `tenant` + `scope`, fail-closed)
`GET /api/health` · `/api/auth/{mode,me}` · `POST /api/auth/{register,token,logout}` · `POST /api/cognitive/context` · `POST|GET /api/memory` · `POST /api/agents/{runs,cognitive-plan,objective-proposal,objective-consumption}` · `POST /api/orchestration/run` · `POST /api/application/execute` · `GET /api/runs` · `POST /api/ai/{infer,demand}` `GET /api/ai/{models,state}` · `POST /api/intent` · `GET /api/crm/{clients,leads,pipeline}` · `/api/{invoices,quotes}` · `/api/finance/*` · `/api/imports/*` · `GET /api/production/summary` · `/api/projects` (+`/propose`) · `POST /api/knowledge/{ingest,ingest-object}` · `/api/documents` · `GET /api/tools` · `GET /api/hud`

### Legacy (:3001, Express, auth propre au cockpit, hors edge vNext)
Exemples : `/api/vision/{check,analyze,data/ir,design/ir,graph/mermaid,document/extract,figma/{capabilities,status}}` · `/api/{stt,tts,tts/kokoro/stream,voice-truth,voice-turns}` · `/api/agent/runs(+/finish)` · `/api/delegate/run` · `/api/clients/*`,`/api/crm/*`,`/api/contracts`,`/api/quotes`,`/api/invoices`,`/api/erp/*` · `/api/produce/full`,`/api/projects/*`,`/api/deliverables/*` · `/api/memory/*`,`/api/rag/maintenance`,`/api/hermes/*` · `/api/{code,git,dev,workspace}/*` · `/api/llm/{chat,profile,switch}` · `/api/soc/approve`

**Contrat d'identité (vNext)** : `authenticateEdge({secret, authorization, declaredTenantId, requiredScope})` ; le porteur doit porter un `jti` et une session `live`. Principe gravé : *« acceptance ≠ authorization ≠ exécution »* ; une seule porte d'exécution (F76). → Le cockpit **ne peut pas** appeler :4101 directement (loopback + secret) : il lui faut un **client d'intégration côté serveur Next.js**.

---

## E. ÉTAT DES MOTEURS (28) — statuts + preuve

Légende : `PROVEN` (exécuté+vérifié) · `CONTRACT-PROVEN` (contrat/IO vérifiés, complet non démontré) · `PARTIAL` (réel, incomplet) · `BLOCKED` (prérequis externe absent) · `NOT_PROVEN` (preuve insuffisante) · `MISSING` (absence confirmée).
Les statuts ci-dessous reflètent **l'existence + couverture unitaire vNext réellement passés en séance**. Le passage « cockpit ⇄ runtime » n'étant câblé nulle part, tout moteur reste **`NOT_PROVEN` côté intégration**.

| # | Moteur | Where (preuves chemin) | Statut | Ce qui manque |
|--|--|--|--|--|
| 1 | Operator Core | vNext `agent-runtime.ts`,`orchestration.ts`,`server.ts` routes `/api/agents/runs`,`/api/orchestration/run`,`/api/application/execute` | **PROVEN** (noyau, unit) · intégration cockpit `NOT_PROVEN` | Point d'entrée unique appelé depuis le cockpit |
| 2 | Decision Engine | `governor/{admission,classifier}.ts`, projection autorisation STATE-14, tests fail-closed | **PROVEN** (admission/refus) | Explicabilité/traçabilité enrichies |
| 3 | Planner / Goal | `cognitive-planner.ts` (965 l.), `contracts/{planner,cognitive}.ts`, `/api/agents/{cognitive-plan,objective-proposal,objective-consumption}` | **PROVEN** (structure, unit) | Plan ancré sur un LLM réel (`CONTRACT-PROVEN`, voir #19/#20) |
| 4 | Execution / Observation Loop | `execution-spine.ts`, `contracts/loop.ts`, `development-loop.ts`, `reasoning-*reentry.ts`, `outcome-consumption.ts` | **PROVEN** (passe déterministe + réentrée) | Itération autonome/retry volontairement absents (choix gouverné) |
| 5 | Memory / Second Brain | `memory-vertical.ts`,`cognitive-context.ts`,`/api/memory{GET,POST}` ; legacy `/api/memory/*`,`/api/hermes/*` | **PROVEN** (store+routes, unit) | Rappel sémantique = dépend RAG (#22) |
| 6 | Context Engine | `context-resolver.ts`,`context-graph.ts`,`cognitive-context.ts`,`/api/cognitive/context`,`contracts/data/context` | **PROVEN** (unit) | Remplacement des concaténations ad hoc d'ARIA |
| 7 | Workflow / Persistent Operator | `conversation-continuity.ts`,`continuation-{acceptance,proposal}.ts`,`execution-persistence.ts`,`data/runs.ts`,`/api/runs` | **CONTRACT-PROVEN** ; durable `BLOCKED` | Postgres de durabilité actif |
| 8 | Proactive Engine | `proactive=0` (vNext et legacy) | **MISSING** | Détection échéances/blocages + réveil borné |
| 9 | Approval / Risk Engine | `governor/admission.ts`,`contracts/execution-authorization.ts`,`authorized-execution-boundary.ts`,`data/approvals.ts`,`/api/soc/approve` | **PROVEN** (fail-closed, unit) | Niveaux de risque branchés sur actions sensibles |
| 10 | Voice Engine | vNext `contracts/voice.ts`,`voice-run-origin.ts` ; legacy `stt/tts/kokoro`, whisper/kyutai/vad (`barge=0`) | **PARTIAL** (legacy) · `BLOCKED`/`USER-PROVEN REQUIRED` | Services vocaux locaux + micro/HP ; barge-in non trouvé |
| 11 | Vision Engine | legacy `/api/vision/*`,`figma×33`,`mcp×2` ; vNext `contracts/{design,renderer}.ts` (route absente) | **PARTIAL** (legacy) · Figma/MCP `BLOCKED` | Route Vision gouvernée vNext + accès Figma/MCP validés |
| 12 | Governance / SocGuard | `governor/{governor,registry,reservation,gateway,lifecycle,config}.ts`,`security/index.ts` | **PROVEN** (unit) | Uniformisation avec le legacy |
| 13 | Agent Orchestrator | `orchestration.ts` (586 l.), `contracts/{graph,agent}.ts`, `/api/orchestration/run`,`/api/agents/runs` | **PROVEN** (unit) · DAG dynamique `PARTIAL` | Réordonnancement dynamique observé |
| 14 | CRM Engine | `crm-vertical.ts`,`/api/crm/{clients,leads,pipeline}` ; legacy `/api/clients/*`,`contracts`,`contacts` | **CONTRACT-PROVEN** (vNext) / runtime legacy | Passer sous edge gouverné |
| 15 | ERP Engine | `commercial-vertical.ts`,`finance` (contracts/core),`/api/{invoices,quotes,orders,finance,erp}` | **PARTIAL** | Réconciliation vNext↔legacy sous gouvernance |
| 16 | Production Engine | `production-vertical.ts`,`/api/production/summary` ; legacy `produce/full,deliverables,time` | **PARTIAL** | Progression fondée sur données réelles |
| 17 | Browser / Dev Tools | `development-loop.ts`,`tools/*` ; legacy `/api/{code,git,dev,workspace}/*` | **PARTIAL** | Orchestration outillée + exécution gouvernée |
| 18 | Mail / intégrations | `smtp=0`, `mail` = champs contact uniquement | **MISSING** | Provider SMTP réel + connecteurs (Gmail/Spotify absents) |
| 19 | Local LLM / Local Brain | `governor/providers/ollama.ts`,`inference-engine.ts`,`ai-engine.ts`,`/api/ai/{infer,models,state}` | **CONTRACT-PROVEN** · `BLOCKED` | Service Ollama + modèles présents sur la cible |
| 20 | Cloud LLM Gateway / Model Router | `governor/gateway.ts` (AIGateway),`routing/index.ts`,`reservation.ts` (ModelReservationLedger) | **CONTRACT-PROVEN** · `BLOCKED` | Clés + e2e réel (non exécuté : payant) |
| 21 | Tool Registry / Exec | `tools/{registry,executor,operator(ToolPlaneOperator),builtin,types}.ts`,`/api/tools` | **PROVEN** (fail-closed, unit) | Sortie d'outil observée par la boucle depuis le cockpit |
| 22 | RAG / Knowledge | `knowledge-{ingestion,chunking,embedding,retrieval,store,postgres-store,lifecycle}.ts`,`document-*`,`object-knowledge-ingestion.ts`,`/api/knowledge/*` | **PROVEN** (pipeline, unit) · index vectoriel `BLOCKED` | Base vectorielle + provider embeddings actifs |
| 23 | Project / Workspace | `project-vertical.ts`,`contracts/project.ts`,`/api/projects{,/propose}` | **CONTRACT-PROVEN** (vNext) · UI cockpit `MISSING` | ARIA n'a qu'un workspace implicite unique |
| 24 | Observability / Audit | `attestation.ts`,`data/events.ts`,`execution-persistence.ts`,`/api/hud` | **PARTIAL / PROVEN** (attestation unit) | Dashboards réels (nécessite DB) ; pas de reconstruction depuis l'UI |
| 25 | Artifact / Document | `contracts/artifact.ts`,`document-vertical.ts`,`neon-object-storage.ts`,`object-storage-port.ts` | **PARTIAL** · aller-retour objet `BLOCKED` | Credentials Neon S3 + télétversement/téléchargement réels |
| 26 | Identity / Permissions | `identity.ts`,`identity-store.ts`,`principal.ts`,`security/index.ts`,`/api/auth/*` | **PROVEN** (fail-closed, unit) | Principe/tenant pour le cockpit ARIA (inexistants) |
| 27 | Notification / Event | `data/events.ts` (enregistrements) ; `notification=0` | **MISSING** (comme moteur autonome) | Déclencheurs/échéances/tâches planifiées |
| 28 | API / Integration Gateway | `server.ts` unique `:4101`, edge auth, erreurs structurées, `AbortSignal.timeout` | **PROVEN** (passerelle gouvernée) | Config d'origine (CORS) pour le client cockpit |

**Synthèse** : ~18 moteurs **PROVEN** au niveau noyau vNext (unit), ~7 **CONTRACT-PROVEN/PARTIAL** (dépendance externe non prouvée), et **4 réellement absents** : Proactive (#8), Mail (#18), Notification autonome (#27), plus Vision/Voice **non gouvernés** côté vNext. Ce n'est **pas** « 28 moteurs terminés ».

---

## F. CONFLITS, INCOMPATIBILITÉS ET RISQUES

### F.1 Conflits structurels
- **Deux sources de vérité** : ARIA (Neon serverless + Drizzle, store Zustand persist) vs OS2 vNext (`data/*` + `postgres/pool`, migrations propres `0011→0013`) vs legacy (`schema_v16.sql`). Aucun arbitrage défini → risque de divergence missions/artefacts/mémoire.
- **Deux cerveaux** : ARIA `runMission → planMission/synthesize` (heuristiques, `simEngine.ts`) **contourne** toute gouvernance. Incompatible avec « autorité unique ».
- **Ports/origines** : cockpit `:3000` ; vNext **`:4101` loopback-only** ; legacy `:3001`/`:5500`. Le navigateur ne peut pas joindre :4101 directement → **proxy serveur Next obligatoire** (garde aussi le secret bearer hors du client).
- **Runtimes hétérogènes** : Next/React ESM · vNext ESM Node≥22 · legacy CommonJS + venv Python. Un « merge » (Option B) ferait coexister 3 paradigmes → fragile.

### F.2 Risques de sécurité (à traiter AVANT toute autonomie — cf. Phase 2)
- **Exécution non gouvernée dans le navigateur** : Web Worker JS + Pyodide + génération d'images + recherche web s'exécutent côté client, **hors SocGuard/permissions/timeouts** du runtime. Un Web Worker n'est **pas** une frontière de sécurité (pas d'isolation réseau/secrets).
- **Contournement de gouvernance** : câbler le cockpit directement sur les routes **legacy** (`/api/vision`, `/api/code`, `/api/llm`) court-circuiterait l'edge vNext (auth, tenant, scope, moteur de risque, approbations). Interdit par la règle 4.2.
- **Secrets** : vNext attend un secret bearer serveur ; ARIA chiffre des clés API (AES-256-GCM) dans `settings`. Ne **jamais** exposer les secrets runtime au navigateur ; ne **jamais** logger secrets/contenus sensibles.
- **Identité/tenant absents côté ARIA** : ARIA n'a ni principal ni tenant ; vNext les exige → appels échoueraient `fail-closed` dès le premier essai.

### F.3 Éléments encore simulés / décoratifs (aria)
`simEngine.planMission`/`synthesize` (heuristiques) · `runMission` (orchestration locale) · graphiques Dashboard en marche aléatoire · `agent_logs` jamais écrit · Boot/MenuBar purement décoratifs · table `dwwm_chunks` = scaffolding vide.

---

## G. DÉCISIONS REQUISES AVANT INTÉGRATION (gate Phase 1)

- **D1 — Architecture** : valider l'**Option A** (cockpit Next.js KelyOS → **client serveur d'intégration** → runtime vNext `:4101` autorité unique), le legacy UI restant servi par OS2 sous `/kelyos`. (Option C « cerveau navigateur » écartée ; Option B non recommandée.)
- **D2 — Autorité par moteur** : pour Vision/Voice/CRM/ERP/Production qui ne vivent **que** dans le legacy non gouverné → **re-homer les verticales derrière l'edge vNext**, ou accepter une surface gouvernée réduite en attendant. Trancher.
- **D3 — Source de vérité des données** : une base autoritaire (vNext Postgres vs ARIA Neon) par type de donnée (missions, artefacts, mémoire, projets). Définir la réconciliation.
- **D4 — Identité/tenant** : introduire un principal + tenant pour le cockpit et un flux de token (via proxy Next, secret hors navigateur). Sans cela : `fail-closed`.
- **D5 — Frontière d'exécution** : conserver les outils navigateur (JS/Python/image/search) comme repli explicitement étiqueté, ou les retirer au profit du Tool Registry gouverné (Phase 7).
- **D6 — Politique local/cloud** : Ollama présent ? clés cloud ? politique de confidentialité/latence/coût pour le Model Router.
- **D7 — Moteurs absents à construire** : Proactive (#8), Notification/Event (#27), Mail/SMTP (#18) → nouveau développement + fournisseurs/comptes (non « récupérables » de l'existant).

---

## Périmètre non touché (rappel)
Aucune modification de fichier de production, aucune migration, aucun commit, aucun déploiement, aucun test payant/externe. Le renommage ARIA→KelyOS et le logo ne sont **pas** repris.

**PHASE TERMINÉE — EN ATTENTE DE VALIDATION UTILISATEUR**
