# FOUNDATION — STATE-01 · AUDIT GLOBAL DE L'ÉTAT DES LIEUX, CARTOGRAPHIE ET RÉCONCILIATION DU PROJET

> **Phase:** PROJECT-STATE-01 · **Nature:** READ-ONLY / FORENSIC / CARTOGRAPHIE GLOBALE · **CODE_CHANGE = 0**
> **Date:** 2026-10-05 · **Vérifié contre l'arborescence réelle** (commandes `git`/`ls`/`Select-String` exécutées en lecture seule pendant cet audit).
> **Rien n'a été modifié** : aucun source, test, config, package, lockfile, rapport existant, `.qoder`, `.agent`, Git ou base. Deux seuls artefacts créés : ce `.md` + `kelyos_vnext_state_01.json`.
> **Aucun secret / `DATABASE_URL` / token / credential n'apparaît ici ni dans le JSON companion.**
> **Commande d'ordre :** ce rapport **ne redémarre aucune phase** et **ne décide pas** à la place de l'architecte humain. Il cartographie, réconcilie, analyse, recommande, puis **STOP**.

---

## 1. Executive Summary

KelyOS a commencé comme un **produit concret et fonctionnel** : un « Poste de pilotage » mono-opérateur, cockpit ERP/CRM d'agence web/dev piloté par IA locale (Ollama), vanilla JS + Neon Postgres, avec CRM/ERP/Projets/Voice/RAG/agents/Figma/GitHub réellement fonctionnels (preuve : `OS2/README.md`, `OS2/IDEA.md` = « AGI Agence Digitale en développement web de bout en bout », git `OS2/` **toujours actif** avec commits de recovery/voice récents).

Il **n'est plus ce produit**. Après FOUNDATION-0…51, « KelyOS » désigne **deux arbres déconnectés** : (1) le produit legacy (`OS2/`, repo git distinct) et (2) **KelyOS vNext** (racine du workspace) — une **fondation d'exécution gouvernée, contract-first, reconstruite from-scratch**, dotée d'une épine dorsale d'exécution **mono-autorité réellement prouvée** et de **deux verticales réelles (PROJECT, DOCUMENT)** derrière une porte d'exécution partagée (`execution-spine.ts`).

Ce qui est **vraiment solide** : la gouvernance (Governor/Gateway/Ollama/Reservation), le modèle de capacités (`classifier.ts`, deny-never-guess), l'approbation (`ApprovalStore`), l'exécution (`ToolPlaneOperator`→`ToolExecutor`), le contrat Artifact/Renderer, la dérivation `ExecutionProof` (une seule, consolidée F51), la persistance *architecture* (`DataStorePort` + `PgDataStore` + migrations 0001–0006), et **34 guards** d'architecture (re-vérifiés : 14a→14ah). Ce qui **manque** : pratiquement toutes les capacités *produit* d'origine (CRM/ERP/Voice/Vision/Figma/RAG/agents/PC-control), une UI pilotable réelle, et la preuve **durable** PostgreSQL *à la demande*.

La trajectoire est **cohérente et honnête**, mais c'est une **fondation**, pas le **produit** initialement imaginé. Depuis F51, trois phases *post-baseline* ont été menées (**F52** audit d'état, **F53** intégration skills Qoder, **F54** audit Skill/Agent → verdict **D — NOT JUSTIFIED**), qui n'ont **pas** changé le runtime (`CODE_CHANGE_RUNTIME = 0`) mais ont ajouté la config agent (`.qoder/rules`, `qoder-plugins/`). **Correction majeure vs F52** : F52 affirmait « aucun `.qoder`, aucun `AGENTS.md` » et « legacy OS2/OS2 = repo git ». Aujourd'hui `.qoder/rules/` et `qoder-plugins/kelyos-vnext-engineering/` **existent** (F53/F54), et le repo git legacy est à `OS2/` et **actif**.

---

## 2. Central Question — réponse directe

> « Que devait être KelyOS avant FOUNDATION-0, qu'est-il réellement devenu après FOUNDATION-51, comment les deux trajectoires se comparent-elles, et quelle partie du plan initial reste réellement pertinente et non implémentée ? »

**Réponse :** KelyOS devait être un **cockpit métier d'agence (CRM/ERP/Projets/Voice/RAG/agents) mono-opérateur, piloté par IA locale, sur Neon**. Après F51 il est une **fondation gouvernée** avec spine mono-autorité prouvée + 2 verticales spec/document (prouvées **en mémoire**), **sans** les capacités produit d'origine, **sans** UI riche, et avec une durabilité PG **prouvée historiquement mais BLOCKED à la demande**. La partie du plan initial qui **reste pertinente et non implémentée** = **toute la couche produit** (CRM/ERP/planning/Gantt/code-gen/RAG/Voice/Figma/agents/comms/déploiement) + une vraie Cockpit UI + persistance durable multi-tenant. La partie qui **n'a plus de sens telle quelle** = le séquencement « largeur immédiatement après la 1ʳᵉ verticale » du roadmap F40, et l'idée qu'un contrat vert = une capacité fonctionnelle.

---

## 3. Initial Vision (avant FOUNDATION-0)

*Sources primaires (intention historique) : `OS2/README.md` (lu), `OS2/IDEA.md` (lu), `OS2/projet_kelyos.md` (~13 683 L : benches, migration e-facture, benchmarks STT/TTS), `OS2/index.html`, `OS2/server.js`, `OS2/js/30-engine.js`, registres `MODULES`/`TOOLS`/`TOOL_EXECUTORS`, `schema*.sql` Neon.*

- **Finalité / catégorie :** piloter une agence web/dev depuis un cockpit local unique, « AI-piloted » — **produit opérationnel**, pas plateforme générique, pas AGI de recherche.
- **Utilisateur :** un **opérateur unique / agence** (explicitement **non multi-utilisateur** — README §Authentification).
- **Positionnement :** OS IA local, zero-coût, privacy-first ; modules façon SaaS mais 100 % locaux.
- **Capacités prévues, fonctionnelles à l'époque (README table) :** Commerce/CRM (pipeline 12 étapes, scoring, client 360 — US-CRM-01..03 « Fonctionnel de bout en bout sur Neon »), Gestion de projet (US-PRJ, échéances/retards auto), Dev/GitHub (US-DEV), Design/Figma (US-DSN, « inactif sans `FIGMA_TOKEN` »), Finance/ERP (lifecycle factures, avoirs, commandes, catalogue), Déploiement Vercel/Render (« bloqué par tokens »), Voice STT/TTS multi-moteurs, mémoire long/moyen/court + RAG (pgvector/nomic), proactivité, e-facture 2026 PDF.
- **Stack prévue (legacy) :** frontend vanilla SPA ; backend `server.js` (API authentifiée par token) ; Neon Postgres (tables métier + journal triggers + pgvector) ; Ollama local ; agents spécialisés **Kelyos/Axel/Milo/Kai/Elio/Léo/Néo** (modèles par rôle, routeur hybride déterministe + `llama3.2`) ; cascade voix (Edge/Kokoro/signature) ; intégrations GitHub/Figma/Vercel/Render. Modèles : `llama3.1:8b` (défaut), `qwen2.5-coder:3b` (code), `mistral` (rédaction), `nomic-embed-text`.
- **Gouvernance / preuve :** **aucune** — la vision pré-F0 était **feature-centric**, pas governance-centric. L'idée d'`ExecutionProof`, de Governor-as-sole-door, de contrat IR, n'existait **pas** avant FOUNDATION.

> **Garde-fou :** ne pas déduire qu'une capacité était « initialement prévue » parce qu'elle existe en contrat aujourd'hui. La preuve d'intention vient des documents legacy ci-dessus, pas des `packages/contracts`.

---

## 4. Initial Implementation Plan

- **Avant F0 :** plan = **stories produit par module** (US-CRM/PRJ/DEV/DSN…), jalons e-facture 2026 (5 jalons), « voice Phase 13 », benchmarks STT/TTS. **Aucun roadmap FOUNDATION pré-F0 formel récupérable** → la formalisation FOUNDATION commence **après** le redémarrage vNext. Où le plan pré-F0 n'est pas récupérable d'un document formel → **UNKNOWN**.
- **Structure réelle du planFOUND (reconstituée) :** `VISION → ARCHITECTURE (contract/IR) → FOUNDATIONS (F01..gouvernance+data+tools+AI) → CAPABILITIES (IR planes) → VERTICAL SLICES (PROJECT, DOCUMENT) → INTEGRATION (browser/UI) → PRODUCTION (durable PG)`. Le plan pré-F0 était `VISION → FEATURES → MODULES → PRODUCT`.
- **Seul roadmap *formel* vNext :** **F40** (`FOUNDATION-40-ROADMAP.md`, §16 UI). C'est l'autorité de « prévu » contre laquelle on juge le réel (voir §15).

---

## 5. Actual FOUNDATION Timeline (F01 → F54)

*Reconstruit de `docs/architecture/FOUNDATION-*.md` (65 fichiers) + `kelyos_vnext_foundation_*.json` (51 fichiers), recoupé avec le code actuel. Classification stricte : `PROVEN / CONTRACT-PROVEN / TESTED / IMPLEMENTED / BLOCKED / UNKNOWN / NOT IN SCOPE`.*

| Phase | Nature | Résultat réel | Présent aujourd'hui | Verdict |
|---|---|---|---|---|
| F01 | Bootstrap (implicite, pas de rapport/JSON) | squelette repo, `@kelyos/*`, Governor-sole-door, NO-LLM-FIRST | oui | IMPLEMENTED |
| F02 | Data+Tool plane + Aria forensic (rapport seul) | `packages/data`,`packages/tools`, `0001`, guards 14a–14g | oui | PROVEN |
| F03 | Data plane PG réel + slice déterministe | `DataStorePort`, `postgres/*`, `0002`, `vertical-slice.ts`, 14h | oui | RUNTIME-PROVEN |
| F04/F04B | Gate Postgres + activation Neon | `probe-postgres.mjs` ; DATABASE-REAL PASS sur Neon (historique) | oui | PROVEN / gate BLOCKED |
| F05 | Coeur applicatif | idempotence durable `0003` | oui | RUNTIME-PROVEN |
| F06 | Tool plane + opérateur déterministe | `ToolPlaneOperator` sole door, `classifyRisk` L0–L4 | oui | PROVEN |
| F07/F08/F09 | AI demand + governor + lifecycle + provider Ollama réel | `classifier,reservation,ai-engine,inference-engine`, `providers/ollama.ts`, `0004/0005`, 14n/14p | oui | RUNTIME-PROVEN |
| F10/F11 | Orchestration déterministe + validation runtime | `orchestration.ts`, `0006`, guard 14r (exactly-one) | oui | PROVEN |
| F12 | Persistance durable + isolation tenant (Neon réel) | DATABASE-REAL-01..13 (historique) | historique | RUNTIME-PROVEN |
| F13/F14/F15 | Governor spec → code admission → intégration live | `config,context-budget,admission.ts`, `decideAdmission` single | oui | PROVEN |
| F16–F18 | Contrats intelligence + IR + validator + context/hash | `intelligence.ts`,`validator.ts`,`context.ts` | oui | CONTRACT-PROVEN |
| F19 | Document engine (PDF extract) | `core/document.ts extractDocument` | oui (slice DOCUMENT) | RUNTIME-PROVEN |
| F20/F21 | Vision/design IR · Graph/diagram IR | `design.ts`,`graph.ts` | contrat seul | CONTRACT-PROVEN (non câblé) |
| F22/F23 | Artifact · Renderer contracts | `artifact.ts buildArtifact`, `renderer.ts renderArtifact` (wired F46) | oui (load-bearing) | RUNTIME-PROVEN |
| F24/F25/F26/F27 | Voice · Business · Loop · bridge governed | `voice.ts`,`business.ts`,`loop.ts`,`development-loop.ts` | contrat seul (loop partiel) | CONTRACT-ONLY / PARTIAL |
| F28 | Certification modèle local réel | inférence réelle `qwen3:1.7b` (historique) | oui | RUNTIME-PROVEN |
| F29 | Verifier read-back durable | `execution-persistence.ts verifyDurableExecution` (PG BLOCKED ce run) | oui | PROVEN |
| F30/F30R/F31–F33 | Gates PG (cert & replay) | CASE C non autorisé ; PG UNAVAILABLE | oui | BLOCKED |
| F34 | Cert durable Neon autorisée | verdict A-DURABLE-CERTIFIED (Neon réel, historique) | historique | RUNTIME-PROVEN |
| F35 | Isolation E2E env | `deterministicEnv()` épingle e2e en mémoire | oui | IMPLEMENTED |
| F36/F37/F38 | HUD/Control + design-system bridge + Home | vanilla `index.html/hud.*`,`home.*`, `design-system.css` (tokens legacy), `GET /api/hud` | oui (served) | RUNTIME-PROVEN (served) |
| F39 | 1ʳᵉ cartographie forensic | `FOUNDATION-39-PROJECT-MAP.md` | oui | audit |
| F40 | Archi cible + roadmap + ADR (no code) | 12 docs ; UI ADR = OPTION C ; PROJECT Option C | docs | PLAN |
| **F41** | 1ʳᵉ verticale PROJECT | `project.ts`,`project-vertical.ts` + routes, 14af | oui | RUNTIME-PROVEN |
| **F42** | Preuve PostgreSQL durable | CODE_CHANGE 0, `DATABASE_NOT_CONFIGURED` | oui | **BLOCKED** |
| F43/F44 | Operator UI HTTP · preuve browser runtime | `operator.*` vanilla ; +Playwright, Edge, 8 tests | oui | BROWSER-RUNTIME-PROVEN |
| F45 | Proposition LLM gouvernée | `project-proposal.ts`, `/api/projects/propose` (LLM≠autorité) | oui | RUNTIME-PROVEN |
| F46 | Câblage runtime Renderer F23 | `renderArtifact` load-bearing | oui | RUNTIME-PROVEN |
| F47/F48/F49 | E2E réconciliation · reuse audit · 2ᵉ-slice readiness | tests `.mjs`, CODE_CHANGE 0 | oui | PROVEN (mémoire) |
| **F50** | 2ᵉ verticale DOCUMENT | `document-vertical.ts` + routes, 14ag | oui | RUNTIME-PROVEN |
| **F51** | Consolidation execution spine générique | `execution-spine.ts deriveExecutionProof` (duex→1), 14ah | oui | PROVEN |
| F52 | Audit d'état des lieux (READ-ONLY) | `FOUNDATION-52…`, CODE_CHANGE 0 | ce document prédit | COMPLETE (audit) |
| F53 | Intégration skills Qoder (agent-env) | `.qoder/rules`, `qoder-plugins/kelyos-vnext-engineering` (15 skills), CODE_CHANGE_RUNTIME 0 | oui | B — PARTIALLY PROVEN |
| F54 | Audit Skill/Agent architecture | `FOUNDATION-54…`, Skill=0/Agent=2-comment, CODE_CHANGE 0 | oui | **D — NOT JUSTIFIED** |

**Note :** pas de rapport/JSON `FOUNDATION-01` ; F02 a un rapport sans JSON.

---

## 6. Major Architectural Pivots (ruptures)

- **T1 — Produit cockpit → fondation gouvernée.** AVANT : `OS2/` ERP/CRM fonctionnel. → CAUSE : redémarrage vNext sous discipline de gouvernance. → PHASES : F01–F39. → APRÈS : runtime mono-autorité + contrats IR. → CONSÉQUENCE : le produit n'a **pas** été migré ; une **nouvelle architecture** a été construite à côté. (FAIT : deux arbres ; §2, §20.)
- **T2 — Architecture fonctionnelle → architecture contrat/preuve.** AVANT : features + SQL + tool executors. → CAUSE : besoin d'exécution attribuable/fail-closed/auditable. → PHASES : F16–F26 + F22/F23. → APRÈS : tout est un `KelyosIr` + validateurs + `ExecutionProof`. → CONSÉQUENCE : une « capacité » = un plan qui compose **la** racine IR, jamais une parallèle. (guards 14s–14ah.)
- **T3 — IA centrale → IA subordonnée à la gouvernance.** AVANT : Ollama pilotait directement les outils. → CAUSE : NO-LLM-FIRST + zero-model-at-boot + LLM jamais autorité. → PHASES : F07–F09/F15 (Governor sole door), F45 (LLM=proposer, `FORBIDDEN_FIELDS`). → APRÈS : le LLM propose ; tenant/décision/identité/preuve sont runtime-owned. → CONSÉQUENCE : inférence gouvernée prouvable. (F45/F48.)
- **T4 — Monolithe → verticales.** AVANT : gros `server.js`. → CAUSE : reco F39 « câbler UN plan IR à une verticale réelle ». → PHASES : F41, F46, F50, F51. → APRÈS : deux verticales prouvées partageant les autorités génériques + **une seule** `deriveExecutionProof`. → CONSÉQUENCE : pattern gouverné réutilisable — mais **toujours seulement 2** verticales, toutes deux *spec/document*. (F47/F48/F51.)
- **T5 — Plan de largeur → réalité de profondeur (dérive de roadmap).** AVANT : F40 prévoyait de la largeur rapide (GRAPH→pricing→voice→agents). → CAUSE : discipline d'honnêteté + blocages environnement répétés (PG F29–F34/F42 ; dispo modèle). → PHASES : F42–F51 sont allés **en profondeur**. → CONSÉQUENCE : moins de surface mais spine réellement prouvée ; **écart produit inchangé**. (FAIT.)
- **T6 (post-F51) — Agent-skills ≠ runtime-skills.** F53 expose 15 skills *autorisés* comme plugin Qoder (niveau authoring) ; F54 établit que ces skills **ne doivent jamais** devenir une primitive runtime et **réordonne** le plan : le vrai prérequis est un **Agent/AgentProfile**, pas un `SkillDefinition` (verdict D).

---

## 7. Current Architecture (exactement le code actuel)

**Autorités (une seule chacune, vérifiée) :** `KelyosIr` (contracts/intelligence.ts), `validateIr` (validator.ts), `hashContent` (context.ts), `ResourceGovernor.decideAdmission` (governor), `AIGateway` + `providers/ollama.ts` (frontière AI unique, guards 14n/14p), `ModelReservationLedger` (14o), `ApprovalStore` (data/approvals), `ToolPlaneOperator`→`ToolExecutor` (porte d'exécution unique, 14j/14k), `buildArtifact` F22 (14y), `renderArtifact` F23 (14z), **`deriveExecutionProof` (execution-spine.ts — une seule, 14ah)**, `DataStorePort` (14r), `postgres/pool.ts` (**seul** seam `pg` — vérifié : `pg` importé uniquement dans `pool.ts`), unique `createServer` (server.ts L489 ; port **4101** vérifié L67).

**Packages :** `contracts` (14 modules IR : project/document/design/graph/artifact/renderer/voice/business/knowledge/loop + intelligence + validator + context), `core` (`extractDocument`), `data` (`port`,`store`,`runs`,`events`,`approvals`,`postgres/*`), `governor` (`governor,gateway,reservation,registry,lifecycle,admission,classifier,config,context-budget`), `routing`, `runtime`, `security` (`sanitizeForLog`), `tools` (`registry,operator,executor,builtin,types`).

**Service :** `services/api/src/server.ts` (≈54 Ko, unique `node:http`, port 4101, `zeroModelAtBoot`, allowlist statique exacte). Engines : `inference-engine.ts`, `orchestration.ts`, `application-engine.ts`, `ai-engine.ts`, `development-loop.ts`, `execution-persistence.ts`. Verticales : `project-vertical.ts`, `project-proposal.ts`, `document-vertical.ts`, partagée `execution-spine.ts`, `vertical-slice.ts`.

**Runtime (chemin réel) :** `USER → HTTP/UI (vanilla @4101, read-model) → CAPABILITY ROUTE (project|document-vertical) → IR (buildProjectIr / validateDocumentIr via F19 extract) → VALIDATION (validateIr) → GOVERNANCE (Governor/classifyRisk, SENSITIVE→L3) → APPROVAL (ApprovalStore PENDING→APPROVED/DENIED) → ARTIFACT (buildArtifact F22) → RENDERER (renderArtifact F23) → SERVING (/api/{projects,documents}/:id/artifact) → EXECUTION PROOF (deriveExecutionProof, mémoire) → DATASTORE (DataStorePort → in-memory ; Pg BLOCKED)`. AI frontier : `AiDemand → classifyAiDemand (déterministe) → decideAdmission → AIGateway|ToolPlaneOperator → RunRegistry/EventStore → proof`.

**Frontières :** capability-specific = normalize/`extractDocument`, tool ids (`project.materialize`/`document.materialize`), propose-route LLM, encodeurs de rendu. Generic/shared = toutes les autorités ci-dessus. Persistence = `DataStorePort`/`pool.ts`. UI = `public/*` vanilla (frontend n'importe **pas** `@kelyos/*`). AI frontier = `AIGateway`/ollama uniquement.

**Dette de duplication résiduelle (volontaire, F51 §remaining_debt) :** les corps d'orchestration create/validate/get et la porte de sert `rendered_` (diff = code d'erreur) restent dupliqués par verticale, en attente d'une 3ᵉ verticale pour stabiliser la frontière.

---

## 8. Capability Map

| Capability | Prévue initialement | Contrat | Code | Runtime | HTTP | Browser | Persistence | Proof | Statut | Maturité (0–6) |
|---|---|---|---|---|---|---|---|---|---|---|
| Governed AI inference | oui (Ollama) | oui | oui | oui (qwen3:1.7b F28) | oui | oui (F45) | n/a | oui | RUNTIME-PROVEN | 5 |
| Durable persistence | oui (Neon) | oui | oui | oui (hist. F34) | n/a | n/a | **BLOCKED** | historique | BLOCKED (à la demande) | 4-env |
| PROJECT vertical | oui (Projects) | oui | oui | oui (F41–F47) | oui | oui | **BLOCKED** | oui (mémoire) | RUNTIME-PROVEN (memory) | 4 |
| DOCUMENT vertical | oui (docs) | oui | oui | oui (F50) | oui | non | **BLOCKED** | oui (backend) | RUNTIME-PROVEN (memory) | 4 |
| ExecutionProof | non (nouveau) | oui | oui | oui (F51, 1 door) | n/a | n/a | n/a | oui | PROVEN | 5 |
| Artifact / Renderer | Figma/Design partiel | oui | oui | oui (F46) | oui | oui | n/a | oui | RUNTIME-PROVEN | 4 |
| CRM | oui (Commerce) | `business.ts` Party/Quote/Invoice | contrat | **non** | non | non | non | non | CONTRACT-ONLY | 2 |
| ERP / Finance | oui | `business.ts` | contrat | **non** | non | non | non | non | CONTRACT-ONLY | 2 |
| Voice STT/TTS | oui | `voice.ts` | contrat | **non** | non | non | non | non | CONTRACT-ONLY | 2 |
| RAG / knowledge | oui (pgvector) | `knowledge.ts` | contrat | **non** | non | non | non | non | CONTRACT-ONLY | 2 |
| Figma / vision | oui | `design.ts` + discriminant ARTIFACT | contrat | **non** | non | non | non | non | CONTRACT-ONLY | 2 |
| Graph/UML/MCD/MLD | F40 F42 | `graph.ts` | contrat | **non** | non | non | non | non | CONTRACT-ONLY | 2 |
| Development loop | F40 | `loop.ts` | contrat | partiel | non | non | non | non | PARTIAL | 3- |
| Autonomous agents | oui | **aucun** (`Skill`=0, `Agent`=comment) | non | non | non | non | non | non | NOT IN SCOPE | 0 |
| PC control / desktop | F40 PC-operator | **aucun** | non | non | non | non | non | non | NOT IN SCOPE | 0 |
| Planning/Gantt/Kanban | oui | **aucun** | non | non | non | non | non | non | NOT IN SCOPE | 0 |
| React @4150 UI | F40 §16/ADR | non (ADR OPTION C différé) | non (vanilla @4101) | — | — | — | — | — | DEFERRED/UNKNOWN | 1 |

> La présence d'un fichier de contrat ou d'un dossier de skill **ne signifie pas** que la capability est implémentée.

---

## 9. Infrastructure Map

| Infra | État | Preuve | Classification |
|---|---|---|---|
| PostgreSQL / Neon | architecture prête ; **durable à la demande = BLOCKED** | `probe-postgres.mjs` exit 1, `DATABASE_NOT_CONFIGURED` ; F34 prouvé historiquement sur Neon réel | BLOCKED (env) |
| DataStore | port unique + 2 backends interchangeables | `DataStorePort`, `store.ts` (memory), `PgDataStore` | PROVEN (memory runtime) |
| RLS | en code (`withTenant`/`app.tenant_id`) ; caveat service-role Neon (isol. par tenant-gate, defense-in-depth) | F34 documented | CONTRACT-PROVEN |
| Migrations | additives 0001–0006 | `database/migrations/*` | IMPLEMENTED |
| Persistence (runtime) | reconstruite depuis events persistés | reload/e2e mémoire | PROVEN (memory) |
| Local AI / Ollama | frontier unique, modèle réel prouvé une fois | `gateway.ts`,`providers/ollama.ts`, F28 `qwen3:1.7b` | RUNTIME-PROVEN (dispo intermittente) |
| Browser automation | preuve runtime Playwright/Edge existe | F44, 8 tests | BROWSER-RUNTIME-PROVEN |
| Frontend | vanilla @4101, read-model only | `public/home|index|operator.*` | RUNTIME-PROVEN (served) |
| HTTP server | `node:http` unique, port 4101, zero-model-at-boot | `server.ts` | PROVEN |
| Test infra | node:test + Playwright (devDep) | 76 `.test.mjs` | IMPLEMENTED |
| Deployment | aucun pipeline | — | NOT IN SCOPE |
| Observability | events persistés + `EventStore` ; pas de télémétrie externe | — | PARTIAL |
| Security | `sanitizeForLog`, fail-closed, XSS/tenant tests | guards + tests | TESTED |
| Secrets/config | `.env` legacy isolé ; vNext ne réutilise pas le credential legacy | — | env-gated |

---

## 10. PostgreSQL — état exact (discipline anti-sur-interprétation)

`F34 = PROVEN (historique)` **ne doit pas** devenir « PostgreSQL fully operational today ».

- **Prouvé :** connectivité réelle + write→commit→fresh-conn→read-back→`ExecutionProof`→tenant-isolation→idempotence (DATABASE-REAL-01..13, verdict A-DURABLE-CERTIFIED) — **sur Neon autorisé**, phases F04B/F12/F34.
- **Environnement :** une base autorisée, joignable, provisionnée humainement (`DATABASE_URL`).
- **Actuellement disponible :** **NON** — F42 et chaque phase depuis enregistrent `DATABASE_NOT_CONFIGURED` ; `probe-postgres.mjs` → `{"status":"BLOCKED"}` exit 1.
- **Actuellement bloqué :** preuve durable à la demande pour PROJECT/DOCUMENT (jamais ré-exécutée) ; les ~47 skips permanents **sont** exactement ce set gated-DB (jamais promu PASS).
- **Blocage interne ou externe :** **EXTERNE/environnemental** (une DB autorisée), **non architectural** — les primitives existent et ont été prouvées. La discipline vNext **refuse** de réutiliser implicitement le credential legacy.
- **Prouvé *sans* PG :** toute la chaîne runtime (gouvernance, frontier, 2 verticales, `deriveExecutionProof`, reload, tenant/XSS/fail-closed) — **sur le store mémoire**.
- `BLOCKED` n'est **jamais** requalifié `IMPLEMENTED`.

---

## 11. Test & Proof Evolution

- **Suites aujourd'hui :** 76 fichiers `.test.mjs` — unit (≈37) / integration (≈15) / e2e (≈19) / database (≈5). Le fichier `tests/unit/architecture.test.mjs` contient **34 guards** nommés `14a`→`14ah` (re-compté en lecture seule cet audit : 34 jetons uniques).
- **Baseline F51 (déclarée) :** FULL_SUITE 1291 tests ; PASS 1244 ; FAIL 0 ; SKIP 47 ; SUITES 544 ; PROJECT_LEAKAGE 0 ; DOCUMENT_LEAKAGE 0 ; TSC PASS ; GUARDS 34/34. → **POINT DE DÉPART HISTORIQUE, non re-vérifié en exécution** (cet audit reste strictement lecture seule de fichiers ; exécuter `tsc -b` écrirait `*.tsbuildinfo` → défendu par CODE_CHANGE=0 ; la suite lourde browser/DB n'a pas été relancée).
- **F53/F54 non-régression (déclarée,_runtime untouched_) :** `tsc -b` exit 0 ; guards 34/34 ; F54 a exécuté `architecture + foundation-14.test.mjs` = 60/60 pass (sur-ensemble des 34 guards, 0 fail).
- **Typologie :** unit · integration · HTTP · browser (Playwright) · security · guards (14x) · architecture · proof (execution/reconstruction).
- **Garde-fou :** aucun test ne compte comme preuve d'une capacité runtime s'il ne couvre pas cette capacité. Les DB-gated tests ne deviennent verts que sous DB autorisée ; « test-passed ≠ production ».

---

## 12. Guards & Security

**34 architecture guards (14a→14ah)** — extraits : autorité unique par concern. Familles : gouvernance/admission (14l/m), frontier AI unique + providers (14n/o/p), orchestration/inference exactly-one (14r), IR root unique (14s), validator unique (14t), hash unique (14u), DataStore single port (14r), pg-only-in-pool (14h), executor/operator sole door (14j/k), artifact closed-2-set (14y), renderer closed-2-set (14z), durable read-back read-only (14ae), PROJECT slice (14af), DOCUMENT slice (14ag), **deriveExecutionProof exactly-one-tree-wide (14ah)**. Obsolescence/consolidation : la duplication historique `proofFrom` (byte-identique dans les deux verticales) a été **retirée en F51** (14ah).

**Security :** fail-closed partout ; `sanitizeForLog` ; tenant/XSS tests ; `FORBIDDEN_FIELDS` sur la route proposer (F45) ; `UNKNOWN_CAPABILITY_DENY` (classifier « deny, never guess ») ; LLM jamais son propre validateur ; `ApprovalStore` admin-only. Cet audit n'a trouvé **aucun** secret dans les artefacts lus ; tout « token » rencontré est du prose générique.

---

## 13. Blockers

| Blocage | Introduit en | Toujours présent ? | Cause (type) | Impact | Résolution nécessaire |
|---|---|---|---|---|---|
| PostgreSQL durable à la demande | F42 (récurrent F29–F34) | **oui** | Environnement (externe) | verticales non durable-proven ; ~47 skips | DB autorisée + joints (procédure F34), relancer gates |
| Disponibilité modèle resident | F08/F28 | **oui (intermittent)** | Infrastructure (externe) | chemin LLM réel non déterministe | modèle resident + hardware autorisé en CI |
| Décision UI React @4150 | F40 §16/ADR | **oui (open)** | Décision (interne) | destination roadmap §16 non réalisée | décision humaine explicite (ADR OPTION C trigger en partie atteint) |
| Exposition skills à Qoder (live) | F53 | partiellement | Outil/intégration | 15 skills prêts mais registration/slash = UNKNOWN | `qodercli plugin install`/reload (non disponible ici) |
| Histoire git vNext | structurel | **oui** | Structurel | pas de forensic commit-niveau pour F01–F54 | optionnel `git init` (hors scope) |
| Agent/Skill runtime | F54 | non (volontaire) | Décision d'archi (report) | pas de primitive Skill runtime | justifié seulement après un Agent/AgentProfile réel |

Aucune solution imaginaire proposée pour un blocage.

---

## 14. Abandonné / Obsolète

- Le **produit legacy** n'a pas été reporté dans vNext (construit à côté, pas migré).
- Le **plan de features pré-F0** n'est **plus** une autorité forward (jamais governance-aware).
- Le **roadmap de largeur F42+** (GRAPH→pricing→voice→agents→RAG→comms→evolution), **tel qu'écrit**, n'est plus une autorité valide — F42–F51 ont exécuté de la profondeur à la place.
- **F54** déclare le `SkillDefinition` runtime **non justifié** maintenant ; la séquence F55+=Skill-first est **requalifiée** (le vrai prérequis est l'Agent).
- La posture F52 « aucun `.qoder`/`AGENTS.md` » est **obsolète** (F53/F54 ont créé `.qoder/rules` + plugin). La posture F52 « legacy OS2/OS2 = repo git » doit être **corrigée** : le repo git legacy est `OS2/` et **actif**.

Ne pas considérer un élément non implémenté comme « manquant » par défaut (CRM/ERP/Voice = *reportés/contrat*, pas *oubliés*).

---

## 15. Reporté (DEFERRED)

| Élément | Pourquoi | Dépendance | Phase logique actuelle | Condition de reprise |
|---|---|---|---|---|
| CRM / ERP / Finance | contrat posé, runtime absent | 3ᵉ verticale *data/business-shaped* + preuve durable | LATER | spine data-plane durable + décision produit |
| Voice STT/TTS | `voice.ts` contrat seul | runtime + frontier voix + opérateur | DEFERRED | capability voix gouvernée |
| RAG / knowledge | `knowledge.ts` contrat seul | runtime retrieval + vector store | DEFERRED | backend vector + gouvernance de contexte |
| Figma / vision | discriminant ARTIFACT seul | provider vision + Renderer dédié | DEFERRED | source Figma/vision réelle |
| Graph / UML / MCD / MLD | `graph.ts` contrat seul | Renderer diagram | DEFERRED | besoin 3ᵉ verticale diagram |
| Agents autonomes | **aucun** | **Agent/AgentProfile** (vrai prérequis, F54) | NEXT-candidate (après preuve durable) | établir un acteur gouverné avec besoin d'exécution réel |
| Skill runtime | F54 verdict D | Agent host | CONDITIONAL | après Agent prouvé |
| React @4150 UI | ADR différé | décision humaine | CONDITIONAL | trigger composant réel (approvals/kanban/Gantt) — en partie atteint |

---

## 16. Remaining Implementation Map (REQUIRED / DEFERRED / OBSOLETE)

### A — REQUIRED (toujours nécessaire pour la vision actuelle)
- **Preuve durable PostgreSQL** (runtime ≠ durable) — `Feature: durable proof · Intent: persistance de production · Current: memory-proven only · Evidence: F42 BLOCKED, probe exit 1 · Remaining: DB autorisée + relance gates · Deps: external · Priority: P0 · Risk: caveat permanente si non résolu`.
- **Une 3ᵉ verticale structurellement différente** (data/business-shaped) pour tester l'hypothèse non prouvée (`ARTIFACT_SOURCE_IR_TYPES` + sémantique serve/render différente) — pas une 3ᵉ spec/document pour répétition. `Priority: P1`.
- **Un Agent/AgentProfile gouverné** (vrai prérequis identifié F54) avant tout Skill/agent autonome. `Priority: P1 (après P0)`.
- **UI cockpit réellement navigable** (vanilla engagée OU React @4150) + **multi-tenant auth réel** (le tenant vNext est un champ requête, pas un login). `Priority: P2`.

### B — DEFERRED (pertinent mais dépend d'autres fondations)
- CRM/ERP/Voice/RAG/Figma/Graph-runtime/loop complet — chacun = contrat + validateur posés, runtime en attente des fondations ci-dessus.

### C — OBSOLETE / NON-AVEUGLÉMENT
- Séquencement « largeur tout de suite après la 1ʳᵉ verticale » (F40).
- Posture « contrat vert = capacité produit ».
- `SkillDefinition`/`SkillEngine`/`AgentFramework` runtime **maintenant** (interdit §8 rules ; F54 = D).

---

## 17. Initial vs Current Comparison

| Dimension | Avant F0 (legacy) | Après F51 (vNext) | Évolution | Justification |
|---|---|---|---|---|
| Produit | cockpit agence fonctionnel | fondation gouvernée | recentré produit→socle | T1 |
| Architecture | monolithe vanilla+Express-like | monorepo TS mono-autorité + verticales | rupture saine | T2/T4 |
| IA | Ollama pilotait les tools | LLM = proposer, jamais autorité | subordination | T3 |
| Governance | aucune | Governor sole door, risk L0–L4 | **nouveauté** | F06/F15 |
| IR | non | `KelyosIr` racine unique | **nouveauté** | F16/F17 |
| Artifacts | PDF métier ad-hoc | `buildArtifact` F22 closed | redéfini | F22 |
| Renderer | rendu HTML/SPA | `renderArtifact` F23 load-bearing | redéfini | F23/F46 |
| Proof | aucune | `ExecutionProof` unique dérivée | **nouveauté** | F29/F51 |
| Persistence | Neon réel fonctionnel | DataStorePort ; PG **BLOCKED** à la demande | dégradé env | F34 vs F42 |
| UI | cockpit riche 1070 L | shells vanilla honnêtes (read-model) | appauvri volontairement | F36–F38 |
| Browser | — | Playwright/Edge preuve runtime | **nouveauté** | F44 |
| Voice | multi-moteur fonctionnel | contrat seul | abandonné/reporté | F24 |
| Agents | 7 agents par rôle | aucun runtime | abandonné | F54 |
| CRM/ERP/Production | fonctionnel | contrat seul (`business.ts`) | reporté | F25 |
| Figma/Vision | branché (token requis) | discriminant contrat | reporté | F20 |
| Memory/RAG | pgvector fonctionnel | contrat seul (`knowledge.ts`) | reporté | F18 |
| Deployment | Vercel/Render (bloqué tokens) | aucun | hors scope | README |

---

## 18. Architectural Assessment (A–K)

- **A. Cohérence vision actuelle :** oui — spine mono-autorité + preuve + 2 verticales = fondation rationnelle pour un OS gouverné.
- **B. Réellement générique :** IR root, validateIr, Governor/Risk/Approval, Operator/Executor, Artifact/Renderer, `deriveExecutionProof`, DataStorePort, server.
- **C. Volontairement capability-specific :** normalize/`extractDocument`, tool ids, propose-LLM, encodeurs de rendu, routes/error codes.
- **D. Duplications dangereuses :** aucune autorité dupliquée (34 guards) ; duplication résiduelle non-adangeruse = corps orchestration create/validate/get + gate `rendered_` (F51 dette assumée).
- **E. Plusieurs autorités pour une responsabilité :** non (scan bypass shadow : aucun).
- **F. Abstractions prématurées :** évitées — F54 refuse `SkillDefinition`/framework ; F51 ne justifie le générique **que** pour `deriveExecutionProof`.
- **G. Abstractions manquantes :** Agent/AgentProfile (vrai gap identifié F54), capa de génération document (vs extraction/render).
- **H. Contrats sans runtime :** design/graph/voice/business/knowledge/loop (9 plans IR, zéro consumer runtime).
- **I. Runtimes sans preuve :** aucun des deux runtime-proven n'est durable-proven aujourd'hui (preuve = mémoire).
- **J. Preuves sur mocks/fake state :** non — fail-closed, `deriveExecutionProof` renvoie `null` au moindre throw store ; pas de fake persistence/AI.
- **K. Risques de dérive :** **sur-architecture** = continuer à approfondir le socle sans produit (risque F39 « perfect foundation as an end », product-drift HIGH, inchangé) ; **sous-architecture** = persistance durable & auth multi-tenant non finalisées ; UI déviée hors ADR.

---

## 19. Product Assessment

Le fossé entre « socle immaculé » et « produit IA-OS utilisable » reste le **risque dominant**. Les FOUNDATION-0…51 prouvent qu'on peut faire marcher **une** puis **deux** verticales gouvernées. La rareté n'est plus « can we make a governed vertical work » (résolu) mais « can we make it **durable** and reach a **second domain family** que spec/document ». L'UI Home « insatisfaisante » est un **symptôme de fondation-sans-produit**, pas un défaut d'implémentation.

---

## 20. Technical Risks

1. **runtime ≠ durable** comme caveat permanente (PG BLOCKED) — doit être rompu avant d'élargir.
2. **9 IR planes « proven-contract, un-wired »** = surface morte tentante pour de la dette.
3. **UI hors-ADR** (vanilla @4101 vs React @4150 §16) — décision ouverte, trigger en partie atteint.
4. **Dispo modèle intermittente** rend le chemin LLM non déterministe en CI.
5. **Pas de git history vNext** → forensic ligne-par-ligne borné à l'exactitude des rapports (**UNKNOWN** partiel).
6. **Confusion build-time vs runtime skills** — contenue par F54 + guard `check-legacy-coupling.mjs`, mais à surveiller.

---

## 21. Reconciled Roadmap

```
DONE  (spine gouvernée, 2 verticales memory-proven, ExecutionProof unique, UI served honest, guards 34)
  ↓
BLOCKED  (PostgreSQL durable à la demande ; dispo modèle resident)
  ↓
FOUNDATION MISSING  (durable proof ; Agent/AgentProfile ; auth multi-tenant)
  ↓
CAPABILITY READY  (3ᵉ verticale data/business-shaped ; génération document ; UI cockpit navigable)
  ↓
CAPABILITY IMPLEMENTATION  (CRM/ERP/Voice/RAG/Figma/Graph-runtime — après leurs fondations)
  ↓
INTEGRATION  (React@4150 OU vanilla engagée ; skills runtime conditionnels après Agent)
  ↓
PRODUCTION  (déploiement, observabilité, secrets durcis)
```
Pas de numéros FOUNDATION arbitraires. Marqueurs : **NEXT** = rompre le deadlock durable-PG (+ décision UI) ; **LATER** = 3ᵉ verticale business-shaped, Agent ; **DEFERRED** = CRM/ERP/Voice/RAG/Figma ; **CONDITIONAL** = Skill runtime (après Agent), React (après trigger).

---

## 22. Recommended Next Step (RECOMMANDATION — pas d'exécution)

```
RECOMMENDED_NEXT_STEP:
  1er (NEXT)  : Résoudre la preuvce PostgreSQL DURABLE à la demande (DB autorisée + relance
                des gates F34) afin que runtime ≠ durable cesse d'être la caveat permanente.
                C'est le seul déblocage qui change la classe de preuve des deux verticales.
  2ème (LATER): Attaquer une 3ᵉ verticale structurellement DIFFÉRENTE (data/business-shaped)
                pour tester l'hypothèse non prouvée (ARTIFACT_SOURCE_IR_TYPES + serve/render
                différents) — PAS une 3ᵉ spec/document pour répéter le pattern.
  Parallèle   : Trancher explicitement la décision UI (vanilla engagée vs React @4150) —
                le trigger ADR est en partie atteint (F43/F45 operator UI).
  Différé     : Agent/AgentProfile avant tout Skill runtime (F54 = D).
```
Ce n'est **pas** une décision. FOUNDATION-52/53/54 n'ont pas à être relancés ; l'architecte humain garde la main.

---

## 23. Evidence Matrix (extraits)

| Claim | Source | Type | Confiance |
|---|---|---|---|
| Root vNext n'est PAS un repo git | `git rev-parse` → fatal | GIT | HIGH |
| Legacy `OS2/` est un repo git **actif** (voice/recovery) | `git -C OS2 log` | GIT | HIGH |
| Port 4101, `createServer` unique | `server.ts` L67/L489 | CODE | HIGH |
| `pg` importé uniquement dans `pool.ts` | grep `from 'pg'` | CODE | HIGH |
| 34 guards 14a→14ah | grep `14[a-z]{1,2}` (34 uniques) | CODE | HIGH |
| 8 packages + 13 engines/verticals src | `ls packages`, `ls services/api/src` | TREE | HIGH |
| 65 FOUNDATION md / 51 JSON | `ls docs/architecture` | TREE | HIGH |
| `.qoder/rules` + `qoder-plugins` (15 skills) existent | `ls`, F53/F54 | TREE | HIGH |
| Baseline 1291 tests / 47 skips | F51/F52 report | REPORT | MEDIUM (non re-exécutée) |
| Vision initiale cockpit CRM/ERP/Voice | `OS2/README.md`, `IDEA.md` | DOC | HIGH |
| PG durable = BLOCKED à la demande | F42 + probe exit 1 | REPORT+CODE | HIGH |
| Skill/Agent runtime absents (`Skill`=0) | grep runtime | CODE | HIGH |
| Exact pré-F0 formal roadmap | — | INFERENCE | UNKNOWN |
| Détails ligne-par-ligne par phase | rapports (pas de git vNext) | REPORT | LOW/UNKNOWN |

---

## 24. Final Verdict

```text
STATE-01
STATUS                    = COMPLETE
VERDICT                   = A — COMPLETE / FULL PROJECT CARTOGRAPHY
CODE_CHANGE               = 0
INITIAL_VISION            = RECONSTRUIT (cockpit agence CRM/ERP/Projects/Voice/RAG/agents sur Neon — README/IDEA/git legacy)
INITIAL_PLAN              = feature-centric (US modules) ; aucun roadmap FOUNDATION formel pré-F0 = UNKNOWN
FOUNDATION_HISTORY        = F01→F51 mappés (+ F52/F53/F54 post-baseline, runtime inchangé)
CURRENT_ARCHITECTURE      = RECONSTRUITE — spine mono-autorité, 2 verticales, execution-spine, 34 guards, port 4101, pg-in-pool-only
CAPABILITIES              = 2 runtime-proven (memory) + gouvernance/IA/artifact/render/proof PROVEN ; ~9 IR plans CONTRACT-ONLY ; agents/CRM/ERP/Voice/RAG/Figma/PC = NOT IMPLEMENTED
BLOCKERS                  = 6 (PG durable à la demande ; dispo modèle ; décision React@4150 ; live skill registration ; absence git vNext ; Agent-runtime absent)
REMAINING_IMPLEMENTATION  = durable proof + 3ᵉ verticale business-shaped + Agent + UI cockpit + multi-tenant auth + toute couche produit
RECONCILED_ROADMAP        = DONE→BLOCKED→FOUNDATION-MISSING→CAPABILITY-READY→IMPLEMENTATION→INTEGRATION→PRODUCTION (NEXT=durable PG, LATER=3ᵉ verticale/Agent, DEFERRED=produit, CONDITIONAL=Skill/React)
RECOMMENDED_NEXT_STEP     = rompre le deadlock PostgreSQL durable-à-la-demande AVANT d'élargir la surface ; puis 3ᵉ verticale différente ; trancher l'UI ; Agent avant Skill
EVIDENCE_COVERAGE         = ÉLEVÉE sur l'état actuel (CODE/TREE/GIT) ; MOYENNE sur l'histoire par phase (REPORTs, pas de git vNext)
UNKNOWN_COUNT             = 6 (roadmap formel pré-F0 ; deltas ligne-par-ligne par phase ; décision React@4150 ; live skill discovery ; dispo modèle resident en CI ; contenu profond projet_kelyos.md)
CORRECTIONS_VS_F52        = 3 (.qoder/rules + qoder-plugins EXISTENT désormais [F53/F54] ; repo git legacy = OS2/ et ACTIF, pas "abandoned" ; "aucun AGENTS.md" reste vrai mais non bloquant)
CONTRADICTIONS            = 3 (durabilité "PROVEN historique" vs "BLOCKED aujourd'hui" ; roadmap §16 React@4150 vs vanilla shipped ; plan F42+ "largeur" vs exécution "profondeur")
STOP                      = TRUE
```

Une phase. Une cartographie. Zéro changement de code. Puis **STOP** — pas de FOUNDATION-55, pas d'implémentation, pas de 3ᵉ verticale, pas de résolution PG, pas de framework, pas de Skill runtime. La prochaine étape est une **décision architecturale humaine**.

---

## Annexe — Diagrammes

**A.1 Évolution historique**
```mermaid
graph TD
  V["VISION INITIALE : cockpit agence CRM/ERP/Voice/RAG (legacy, Neon, git actif)"]
  P0["PLAN PRÉ-F0 : stories produit par module (feature-centric)"]
  F0["FOUNDATION-01 : redémarrage vNext, Governor sole door, NO-LLM-FIRST"]
  MID["F02-F39 : spine gouvernée + IR + Artifact/Renderer/Proof + UI served"]
  F40["F40 : roadmap cible (largeur) + ADR UI OPTION C"]
  DEP["F41-F51 : PROFONDEUR — 2 verticales (PROJECT, DOCUMENT) + execution-spine (1 door)"]
  POST["F52 audit / F53 skills Qoder / F54 Skill-Agent=D NOT JUSTIFIED"]
  NOW["ÉTAT ACTUEL : gouvernance+preuve+2 slices (memory-proven) ; PG durable BLOCKED"]
  V --> P0 --> F0 --> MID --> F40 --> DEP --> POST --> NOW
```

**A.2 Architecture actuelle (composants réels uniquement)**
```mermaid
graph TD
  subgraph UI["UI vanilla @4101 (read-model only)"]
    HOME["home.html / index.html(HUD) / operator.html"]
  end
  subgraph API["services/api — node:http unique (server.ts, port 4101)"]
    SRV["routes + GET /api/hud"]
    PV["project-vertical.ts"]
    DV["document-vertical.ts"]
    PP["project-proposal.ts (LLM proposer)"]
    SPINE["execution-spine.ts (deriveExecutionProof — une seule)"]
    ORCH["orchestration.ts"]
    EXEC["execution-persistence.ts (read-only)"]
  end
  subgraph GOV["Governor (autorité IA unique)"]
    ADM["decideAdmission"]
    CLS["classifyAiDemand (deny-never-guess)"]
    RESV["ModelReservationLedger (one)"]
    GW["AIGateway (frontière unique)"]
    OLL["providers/ollama.ts"]
  end
  subgraph TOOLS["Tool plane"]
    OP["ToolPlaneOperator (sole door)"]
    REG["ToolRegistry"]
    TEX["ToolExecutor"]
  end
  subgraph DATA["Data plane"]
    PORT["DataStorePort (single)"]
    MEM["in-memory DataStore"]
    PG["PgDataStore (durable: BLOCKED now)"]
    POOL["postgres/pool.ts (seul pg)"]
  end
  CONTRACTS["Contracts/IR: KelyosIr + validateIr + hashContent + Artifact F22 + Renderer F23 + ExecutionProof"]
  OLLAMA[("Ollama, qwen3:1.7b")]
  NEON[("PostgreSQL, 0001-0006, RLS — non joint aujourd'hui")]
  HOME --> SRV --> PV --> SPINE
  SRV --> DV --> SPINE
  SRV --> PP --> CLS
  PV --> OP
  DV --> OP
  CLS --> ADM --> RESV --> GW --> OLL --> OLLAMA
  OP --> REG
  OP --> TEX
  SPINE --> PORT
  PORT --> MEM
  PORT --> PG --> POOL --> NEON
  PV --> CONTRACTS
  DV --> CONTRACTS
  SRV --> EXEC --> PORT
```

**A.3 Capability map (maturité)**
```mermaid
graph LR
  G["Governance/AI/Proof/Artifact/Render = PROVEN (5)"]
  VD["PROJECT + DOCUMENT = RUNTIME-PROVEN memory (4), durable BLOCKED"]
  C["design/graph/voice/business/knowledge/loop = CONTRACT-ONLY (2)"]
  N["agents/CRM-ERP-runtime/Voice-runtime/RAG/Figma/PC/Gantt = NOT_IMPLEMENTED (0)"]
  G --> VD --> C --> N
```

**A.4 Remaining roadmap (réconciliée)**
```mermaid
graph TD
  DONE["DONE: spine+2 verticales (memory)"] --> BLK["BLOCKED: PG durable / modèle resident"]
  BLK --> FOUND["FOUNDATION MISSING: durable proof · Agent · multi-tenant auth"]
  FOUND --> READY["CAPABILITY READY: 3ᵉ verticale business · doc generation · UI cockpit"]
  READY --> IMPL["CAPABILITY IMPL: CRM/ERP/Voice/RAG/Figma"]
  IMPL --> INT["INTEGRATION: React OU vanilla engagée · skills runtime"]
  INT --> PROD["PRODUCTION: deploy · observabilité · secrets"]
```
