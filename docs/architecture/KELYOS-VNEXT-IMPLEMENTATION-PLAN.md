# KelyOS vNext — Implementation Plan (KELYOS-VNEXT-IMPLEMENTATION-PLAN-01)

> Mode: READ-ONLY forensic → green-field plan. ZERO CODE. ZERO INSTALL. ZERO BENCHMARK.
> Date: 2026-10-02 | Machine cible: HP Z4 G4, Xeon W-2125, 34 Go RAM, Quadro P2000 5120 MiB, Windows 11 Pro, Ollama natif http://localhost:11434, OLLAMA_NUM_PARALLEL=1, OLLAMA_MAX_LOADED_MODELS=1, WSL2 abandonné.
> Référence: `OS2/` (kelyos 0.6.6, server.js ~5617 lignes, js/30-engine.js ≥6760 lignes, server/operator 34 fichiers, server/vision 12+engines+validators, config/llm_registry.json 18 modèles, database/schema v1..v31 + schema.sql, .env.example 135 lignes). Sources D:\ALL_JARVIS\: voir §23.
> Statut: PLAN EXECUTABLE. Aucune performance affirmée sans mesure (voir §22). Tout UNKNOWN reste UNKNOWN.

## 1. Executive Summary

**Question:** Comment reconstruire KelyOS proprement, sans reproduire OS2, en conservant ses meilleures capacités, sur P2000 5 Go ?

**Réponse en 10 décisions:**

1. **Green-field total.** OS2 = référence forensic uniquement. Aucun fichier OS2 copié tel quel. Seuls concepts + patterns + contrats prouvés sont ré-exprimés (voir §19, §23).
2. **NO-LLM-FIRST.** L0 déterministe par défaut. LLM uniquement si capacité déterministe insuffisante. 70–80 % du runtime n'a jamais besoin de LLM (preuve: `voice_intent_router.js` 4 intents 0-LLM, TTS governor, validators vision, CRUD).
3. **ZERO MODEL AU BOOT.** API/UI/DB/Router/Security/Tools/Operator/Voice-infra/Governor démarrent sans modèle. Chargement LAZY sur requête L2 réelle, UNLOAD après usage. MAX_LOCAL_LLM_CONCURRENCY=1.
4. **SWAP EXCLUSIF.** Jamais chat+embedding, chat+vision, embedding+vision simultanés. Un seul résident. Governor seul point d'accès (aucun agent → Ollama direct).
5. **Modèles par défaut:** LFM2.5-2.6B Q4_K_M (~1.7 Go), nomic-embed-text (~0.3 Go), moondream (~1.2 Go). Candidat micro: qwen3:0.6b (à valider). Interdit par défaut ≥4.1 Go VRAM. llama3.1:8b (4.9 Go) = EXTERNAL_ONLY / non-défaut. Tout lourd = EXTERNAL_ONLY.
6. **Operator sans LLM permanent.** Planner déterministe; LLM propose IR/Plan → Validator → Executor. Jamais LLM → exécution directe.
7. **Voice=CHANNEL, Vision=CAPABILITY, RAG sans LLM obligatoire.** Invariants OS2 conservés: Presentation≠Authority, STOP≠CANCEL, runId immutable, ordering strict, stale rejection, barge-in déterministe, TTS jamais silencieux.
8. **Une seule vérité DB.** Chaîne unique `vnext_0001..N`, un seul RunRegistry, RLS tenant partout. Tables OS2 reprises uniquement si nécessité démontrée (§14).
9. **Ports gelés:** API 4101, WEB 4150, STT 4104, TTS 4102, Ollama 11434. Aucun port OS2 (3001/3002/3003/3004/5500/8090/8124) ne réapparaît.
10. **Build order strict avec gates bloquants (§20-21).** Pas d'UI/LLM/agents en premier. ARCHITECTURE VALIDATED ≠ HARDWARE PROVEN (§22).

**État final visé:** noyau déterministe + Governor + Operator + 1-slot IA + voice/vision/RAG en adapters + UI Vite/React/TS légère. Release = E2E sans mock + gates hardware mesurés (mission ultérieure).

## 2. Architecture finale

```
USER (text/voice/API/event/cron)
 ▼
1.INPUT (multi-canal, provenance, turn-truth hash-only)         :4101/:4104
 ▼
2.NORMALIZATION (FR, nombres, fold, PARAM_OPS, pur L0)
 ▼
3.INTENT ROUTING (DETERMINISTIC|AMBIGUOUS|SENSITIVE|OUT_OF_SCOPE, L0/L1, AI-REQUIRED?)
 ├─→ 4.DETERMINISTIC TOOLS (CRUD, heure, calcul, statut, navigation) ─→ 10.VALIDATION ─→ 11.EXECUTION
 └─→ 5.LOCAL LOGIC (règles, budgets, seuils, confirmation N1/N2/N3)
      └─→ 6.INTELLIGENCE GATEWAY (NONE|LOCAL|EXTERNAL, policy privacy/cost/latency)
           └─→ 7.RESOURCE GOVERNOR (seule porte modèles, semaphore 1) ─→ 8.MODEL PROVIDERS
 ▼
9.OPERATOR (Planner déterministe → Executor → Decision → Recovery → Approval)
 ▼
10.VALIDATION (schema/permissions/SQL/graph/design/provenance/args/resources, L0/L1)
 ▼
11.EXECUTION (effects via tools, dry-run, compensation)
 ▼
12.RUN REGISTRY (seule vérité runs, 9 états, STOP≠CANCEL)
 ▼
13.MEMORY/RAG (working/session/long-term/knowledge/vector, provenance sha256)
14.VOICE (channel STT→Router→Tool→TTS-queue)   15.VISION (SOURCE→MODEL/TOOL→IR→VALIDATOR→ADAPTER→ARTIFACT)
16.SECURITY (SOC indépendant LLM, RLS, approvals, audit append-only, ESTOP)
 ▼
17.PERSISTENCE (Postgres unique, pgvector, migrations vnext_*)
 ▼
18.UI (Vite/React/TS :4150, présentation seule, jamais autorité)
```

Forensic grounding: monolithe server.js éclaté en ces 18 couches; `voice_intent_router` → couches 2-3; TTS governor → couche 14; `server/vision IR+validators` → couche 15; `decisionEngine/states/risk/planner/executor` → couche 9; `llm_registry` → couches 7-8; `threat_patterns+socMiddleware` → couche 16.

## 3. Layer model

Format par couche: Responsabilité | Entrées | Sorties | Dépendances | Contrats | Invariants | Erreurs | Tests | Observabilité.

| # | Couche | Resp. | In → Out | Dép. | Contrats | Invariants | Erreurs | Tests | Observabilité |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Input | Ingestion multi-canal + provenance | raw → Turn{id,tenant,channel,hash,ts} | — | TurnTruth (voiceTurnId UUID serveur, transcript SHA256-16hex, raw=null) | raw jamais persisté; provenance obligatoire | ERR_UNTRUSTED_CHANNEL, ERR_OVERSIZE | unit: hash-only, borne taille | compteur turns/canal, ring 500 LRU |
| 2 | Normalization | Normalisation FR déterministe | Turn → NormalizedText | 1 | Normalizer pur (fold, nombres→mots, PARAM_OPS) | pure, sans IO, sans LLM | — | unit FR (nombres, accents) | — |
| 3 | Intent Routing | Classer + décider AI-REQUIRED? | Normalized → Route{kind,capability,confidence} | 2, ToolRegistry | Route ∈ {CORE_TOOL,LLM_PLAN,CLARIFY,REFUSE}; AI_REQUIRED bool | L0/L1 d'abord; ambiguïté → CLARIFY jamais devinette | ERR_LOW_CONFIDENCE→CLARIFY | unit router 4 intents + e2e | distribution routes, taux clarify |
| 4 | Deterministic Tools | Exécuter sans LLM | Route+args → ToolResult | 3,10,16 | ToolDefinition{name,version,schemas,risk,timeout,idempotency,tenantScoped} | tool seul effet métier; LLM jamais requis | ERR_UNKNOWN_TOOL, POLICY_DENY, TIMEOUT | unit+integration par tool | durée, statut OK/DENIED/TIMEOUT/FAILED |
| 5 | Local Logic | Règles, budgets, seuils, confirmations | Route → Decision locale | 3,4 | Policy N1/N2/N3, budgets contexte/tokens | L1 explicable; aucun appel modèle | ERR_BUDGET_EXCEEDED | unit budgets/seuils | décisions L1 |
| 6 | Intelligence Gateway | Choisir NONE/LOCAL/EXTERNAL | Request → ProviderChoice | 5,7,16 | GatewayPolicy{privacy,cost,latency,consent} | FALLBACK_EXTERNE exige opt-in+redaction; sinon DEGRADED; jamais silencieux | ERR_GOVERNOR_DENY, ERR_POLICY_DENY | integration gateway | choix provider, fallback count |
| 7 | Resource Governor | Seule porte modèles, 1 slot | ModelRequest → ALLOW/DENY/DEFER/FALLBACK_EXTERNAL | — | §9 | semaphore 1; swap vérifié; FIFO max20; TTL idle 5min unload | MODEL_BUSY→DEFER, RETRY_LATER | runtime swap/unload | residentModel, VRAM, queue depth |
| 8 | Model Providers | Exécuter inférence | IR request → RawResult | 7 | ProviderContract{task,modelId,ctx,predict,timeout} | un seul appelant (Gateway); cancel propage abort | TRANSIENT_GPU_BUSY→retry1×, TIMEOUT | provider (1 par modèle) | latence, tokens, unload |
| 9 | Operator | Goal→Plan→Step→Obs→Decision→Recovery | Goal → Effets validés | 3,4,6,10,12,16 | Goal/Plan/Step/Observation (§10) | planner dét. par défaut; LLM→IR→Validator→Executor; jamais LLM→exec | ERR_RISK_BLOCKED, WAITING_APPROVAL | operator pattern 48 tests-like | runs, steps, recoveries |
| 10 | Validation | Valider toute sortie structurée | IR/Args → Valid|Repair|Reject | — | 9 validateurs (schema,permissions,SQL,graph,design,provenance,args,resources,temporal) | validator indépendant du modèle qu'il contrôle | ERR_IR_INVALID, ERR_SQL_UNSAFE | unit par validator | rejets par validator |
| 11 | Execution | Effets via tools + compensation | ValidPlan → Effects | 9,10,12,16 | dry-run, idempotencyKey, compensation | WRITE exige idempotence; DESTRUCTIVE exige approval+compensation | ERR_REPLAY, ERR_COMPENSATION_FAILED | integration execute/compensate | effets, compensations |
| 12 | Run Registry | Seule vérité exécutions | — → State machine | 9,11 | 9 états §10; transitions fermées; runId immutable seq/UUID | STOP≠CANCEL; terminaux: CANCELLED/COMPLETED/FAILED/DEGRADED | ERR_ILLEGAL_TRANSITION | integration transitions | run lag, états |
| 13 | Memory/RAG | Souvenirs + retrieval avec provenance | doc/query → RetrievalResult | 7,10,17 | Document/Chunk/Embedding/KnowledgeRecord (§13) | chunk/embed sans provenance interdit; tenant isolation | ERR_MODEL_BUSY→DEFER | integration provenance/budget | chunks, hits, citations |
| 14 | Voice | Channel STT→Router→Tool→TTS | audio↔texte | 1,3,7,12 | STT contrat, TTS queue bornée, barge-in <100ms, TTS routing explicite | Presentation≠Authority; ordering strict; stale rejection; raw=null | VOICE_UNAVAILABLE→dégradé texte | voice pattern 42 tests-like | turn latency, barge-in ms |
| 15 | Vision | SOURCE→MODEL/TOOL→IR→VALIDATOR→ADAPTER→ARTIFACT | image → Artifact staged | 6,7,10 | VisualIR/DesignIR/GraphIR/DataIR/ArtifactIR | jamais LLM→Figma/SQL/coordonnées; Figma derrière adapter | ERR_FIGMA_DIRECT interdit | vision run pattern | IR valid/invalid |
| 16 | Security | AuthN/Z, policy, risk, approvals, audit, secrets | action → ALLOW/DENY/APPROVE | — | Bearer hex64/tenant, RLS, HMAC webhooks, ESTOP | fail-closed; SOC indépendant LLM/provider; secrets jamais loggés | POLICY_DENY, APPROVAL_EXPIRED→DENY | integration SOC/RLS | denies, approvals |
| 17 | Persistence | Stockage unique | entity → row versionnée | 16 | migrations vnext_* idempotentes; RLS tenant_id | une seule chaîne migrations; une seule source vérité | ERR_MIGRATION_ORDER | integration migrations/RLS | taille, index, vector |
| 18 | UI | Présentation seule | run → vue | 12,16 | UI whitelist, token localStorage, TTS texte | UI jamais autorité; assertions client = observations | — | e2e UI critiques | — |

## 4. Package map

Monorepo `packages/` (noms indicatifs, aucun code dans cette mission). Chaque package = un livrable build-order (§20).

| Package | Contenu | Dépend de | Preuve OS2 réutilisée (concept) |
|---|---|---|---|
| @kelyos/contracts | Turn/IR/Tool/Run/Governor/SOC schémas + erreurs | — | vision IR schemas, ToolDefinition, run states |
| @kelyos/config | env validée, ports gelés, budgets, ModelRegistry statique | contracts | llm_registry (chiffres), .env.example (ports à corriger) |
| @kelyos/db | migrations vnext_*, RLS, pgvector, seeds | config, contracts | tables §14 (nécessité démontrée) |
| @kelyos/security | SOC, auth, RLS helpers, approvals, audit, ESTOP, anti-injection | contracts, db | security.js+threat_patterns+soc/approve, SOCGUARD |
| @kelyos/router | normalizer + intent router + capability resolution | contracts, security | voice_intent_router (13/13), router.mjs openclaw (concept) |
| @kelyos/tools | ToolRegistry + ToolExecutor + policies + distributions TTL | contracts, security | tool_registry 60 toolsets, toolResolver, @outil P5 (concept) |
| @kelyos/operator | planner/executor/decision/recovery/queue/metrics | router, tools, contracts | server/operator (decisionEngine/states/risk/planner/executor) |
| @kelyos/governor | ResourceGovernor + ModelGateway + ModelRegistry runtime | contracts, config | dev.js garde ollama ps (concept), auxiliary_client gate |
| @kelyos/providers | local-ollama, embed, vision, external-opt-in, NONE | governor | providers vision, fish/edge (opt-in seul) |
| @kelyos/voice-channel | STT client, addressing, turn-registry, TTS queue, barge-in | router, governor | js/voice_core + K01/K02/P125/P54/P57/P112 |
| @kelyos/rag | ingest/chunk/index/embed/retrieve/assembly | governor, db | documents+embeddings nomic 768, BM25 lite |
| @kelyos/vision-capability | engines, IR, validators, figma-adapter, artifact | governor, contracts | server/vision (KEEP IR+validators) |
| @kelyos/crm-erp-prod | clients/quotes/invoices/orders/stock/projects/workflows | tools, operator, db | routes CRM/ERP/stock OS2 (ADAPT + RLS audit) |
| @kelyos/api | Express API :4101, mounts, health, webhooks HMAC | all ci-dessus | server.js mounts/health (patterns, code réécrit) |
| @kelyos/web | Vite/React/TS :4150, cockpit, approvals, logs, voice, vision | api | index.html/js/css (identité + philosophie, pas monolithe) |
| @kelyos/launcher | superviseur processus, env, health, restart borné | api, voice | dev.js/START-KELYOS (concept, sans orchestration métier) |

Interdictions: aucun import agent→Ollama direct; aucun import vision→figma direct; aucun import LLM→DB direct. Vérifié par gate (§21: lint d'imports + test bypass).

## 5. Service map

| Service | Port | Processus | Démarrage | Santé | Obligatoire | Notes |
|---|---|---|---|---|---|---|
| kelyos-api | 4101 | node | 1er; drain runs puis SIGTERM | GET /api/health | oui | Core+tools+operator+soc+rag+crm/erp |
| kelyos-web | 4150 | node statique 127.0.0.1 + whitelist | après api | GET / 200+marker | oui | token localStorage, jamais en dur |
| ollama | 11434 | ollama serve natif (hors launcher) | pré-existant; check informatif | ollama ps (via governor) | oui | launcher ne le lance jamais; governor unload |
| kelyos-stt | 4104 | python faster-whisper FR CPU | après api | GET /health | oui | 1 seul STT; CPU; VAD Silero-like |
| kelyos-tts | 4102 | TTS CPU-only unique | après api, non-bloquant | GET /health | non (sinon VOICE_UNAVAILABLE dégradé) | 0 VRAM; SIGNATURE_DEVICE=cpu; 1 seul moteur |
| postgres | externe (Neon/local) | — | avant api | pool connect | oui | pgvector; RLS |

Supprimés du runtime vNext: 3001/3002/3003/3004/5500/8090/8124/5010 (kokoro/signature/pocket/moshi/MCP-stub/fish = remplacés par 4104+4102 ou EXTERNAL opt-in). WSL2 hors architecture.

## 6. Contract map

| Contrat | Champs clés | Producteur → Consommateur | Échec |
|---|---|---|---|
| TurnTruth | voiceTurnId UUID serveur, transcriptHash SHA256-16hex, raw=null, tenant, channel, ts | Input → Router | ERR_UNTRUSTED_CHANNEL |
| NormalizedText | text, lang=fr, ops appliquées | Normalizer → Router | — |
| Route | kind ∈ {CORE_TOOL,LLM_PLAN,CLARIFY,REFUSE}, capability, confidence, aiRequired bool | Router → Operator/Tools | ERR_LOW_CONFIDENCE→CLARIFY |
| ToolDefinition | name, version, inputSchema, outputSchema, risk ∈ {READ,WRITE,SENSITIVE,DESTRUCTIVE,EXTERNAL}, timeoutMs, idempotency, permissions, tenantScoped | Registry → Executor | ERR_UNKNOWN_TOOL |
| ToolResult | runId, stepId, tool, status ∈ {OK,DENIED,TIMEOUT,FAILED,SKIPPED}, outputRef, errorCode, durationMs | Executor → Operator | retry 1× si READ-transient |
| Goal/Plan/Step/Observation | goalId, planId{plannerKind: DETERMINISTIC\|LLM_ASSISTED}, steps[]{toolName,input,risk,requiresApproval,idempotencyKey}, obs{stepId,result} | Operator interne | ERR_RISK_BLOCKED |
| ModelRequest | requestId, task, modelId, priority, timeoutMs (60s interactif/300s batch), idempotencyKey, tenantId, dataClass | Gateway → Governor | — |
| GovernorDecision | ALLOW\|DENY\|DEFER\|FALLBACK_EXTERNAL + reason, queuePos, retryAfterMs | Governor → Gateway | DEFER→file; DENY→DEGRADED dét. |
| ProviderResult | modelId, outputRef validée, usage{tokens,ms}, unloaded bool | Provider → Gateway | TRANSIENT_GPU_BUSY→retry1× après unload |
| IR familiale | IntentIR/TaskIR/PlanIR/AgentIR/DesignIR/GraphIR/DataIR/DocumentIR/ArtifactIR/ExecutionIR (schemaVersion obligatoire) | Model/Tool → Validator | ERR_IR_INVALID→Repair1×→Reject |
| Approval | id, stepId, status PENDING→APPROVED/REJECTED/EXPIRED, TTL, decider | Operator → Humain → Executor | EXPIRED→DENY |
| AuditEvent | id, runId, actor, action, payloadHash (jamais secret/transcript), ts append-only | tout → audit_events | — |
| RetrievalResult | chunks[]{docId,page,block,bbox,hash}, budgetTokens, citations | RAG → Operator/Gateway | vide→CLARIFY ou DEGRADED |
| Artifact | kind ∈ {figma-staged,html,react,mermaid,sql,json,pdf}, sourceHash, validatorPass | Vision/Design → UI/DB | jamais d'exécution sans validator |

## 7. L0-L4 matrix

Règle: toujours le niveau minimal. L4 = approbation humaine (mission: L4=approbation; L3=IA externe). Note: la mission définit L2=petit LLM local, L3=IA externe, L4=humain — on suit cette numérotation.

| Capacité | Sans LLM? | Niveau | Justification | Outil | Modèle | VRAM | Fallback | Sécurité | Approbation |
|---|---|---|---|---|---|---|---|---|---|
| heure/date/calcul | oui | L0 | pur déterministe | clock_tool, calc_tool | — | 0 | — | READ | non |
| navigation UI / statut système | oui | L0 | routes + health | nav_tool, health_tool | — | 0 | — | READ | non |
| CRM lecture (clients, devis, factures Dupont) | oui | L0 | SQL direct RLS | crm_read | — | 0 | — | RLS tenant | non |
| ERP lecture (factures, paiements) | oui | L0 | SQL direct | erp_read | — | 0 | — | RLS | non |
| facturation création (brouillon) | oui | L0/L1 | règles + templates pdfkit-like | invoice_create(draft) | — | 0 | — | WRITE idempotent | non (brouillon) |
| facturation envoi / paiement / e-facture | partiel | L4 | effet externe irréversible | invoice_send | — | 0 | RUNTIME-UNAVAILABLE si relay non souscrit | EXTERNAL+SENSITIVE | OUI humaine |
| stock lecture / mouvement | oui/partiel | L0 / L4 si destructif | mouvement compensable; destruction→approval | stock_move | — | 0 | compensation | WRITE/DESTRUCTIVE | si seuil/destruction |
| production (catalogue, ordres) | oui | L0/L1 | CRUD + règles | prod_tools | — | 0 | — | WRITE | si lancement prod |
| projets/planning (CRUD, Gantt données) | oui | L0/L1 | CRUD + GraphIR déterministe | project_tools, gantt_render | — | 0 | — | WRITE | si jalons critiques: option |
| recherche structurée (SQL/FTS) | oui | L0/L1 | FTS/BM25 + SQL | search_struct | — | 0 | — | RLS | non |
| documents ingestion/chunk/index | oui | L0/L1 | parse/extract/hash CPU | doc_ingest | — | 0 | — | tenant isolation | non |
| RAG retrieval | oui | L0/L1 | BM25+cosinus CPU (embed ou BM25 seul) | rag_retrieve | nomic si embed (swap) | 0.3 Go transitoire | BM25 seul si VRAM tendue | redaction | non |
| RAG génération (synthèse) | non | L2 | synthèse ouverte | rag_answer | LFM2.5-2.6B | ~1.7 Go | DEGRADED (extraits seuls) | citations+provenance | non |
| vision OCR/détection | oui/partiel | L0/L1+L2 | détecteurs/OCR CPU + règles; VL si ambigu | vision_detect | moondream si besoin | ~1.2 Go transitoire | OCR CPU seul | LOCAL_ONLY si confidentiel | non |
| vision → DesignIR/GraphIR | partiel | L2 | interprétation spatiale | vision_ir | moondream | ~1.2 Go | DEGRADED (REFUSE+CLARIFY) | jamais Figma direct | non |
| code (complétion simple/snippets) | partiel | L0/L2 | templates + snippets dét.; ouvert→LLM | code_suggest | LFM2.5-2.6b ou qwen-coder si prouvé | ~1.7 Go | DEGRADED (docs seuls) | jamais exec auto | non |
| code (génération ouverte) | non | L2/L3 | raisonnement | code_gen | local petit; lourd=EXTERNAL_ONLY | ≤2 Go local | REFUSE si confidentiel+externe refusé | sandbox, no exec | OUI si déploiement |
| design (tokens/layout à partir d'IR) | oui | L0/L1 | renderer déterministe | design_render | — | 0 | — | validator design | non |
| Figma (push) | partiel | L1+L4 si écriture | adapter validé; écriture sensible | figma_adapter | — (pas de LLM direct) | 0 | SKIPPED si MCP indisponible | token scopé, audit | OUI si écrasement/mutualisé |
| diagrammes (Mermaid/FigJam) | oui | L0/L1 | GraphIR→Mermaid dét. | graph_render | — (LLM optionnel pour inférer GraphIR) | 0 / 1.7 si inférence | DEGRADED (squelette) | validator graph | non |
| SQL (génération à partir DataIR) | oui/partiel | L0/L1+L2 | DataIR→SQL dét.; inférence→LLM | sql_render | LFM si inférence | 0 / 1.7 | REFUSE si unsafe | SQL-validator (destructif bloqué) | OUI si migration destructive |
| workflow (wakes/cron/webhooks) | oui | L0/L1 | moteurs déterministes + HMAC | workflow_engine | — | 0 | — | idempotence, anti-replay | si effet SENSITIVE |
| voice STT | oui (non-LLM) | L0/L1 (modèle audio) | faster-whisper CPU, pas LLM raisonnement | stt_service | whisper CPU | 0 VRAM (CPU) | VOICE_UNAVAILABLE→texte | hash-only | non |
| voice TTS | oui | L0 | TTS CPU-only | tts_service | — (ONNX CPU) | 0 VRAM | texte seul explicite | jamais silencieux | non |
| Operator plan simple | oui | L0/L1 | règles decisionEngine | planner_det | — | 0 | — | risk gate | si step SENSITIVE |
| Operator plan ambigu/complexe | non | L2 | proposition plan | planner_assist | LFM2.5-2.6B | ~1.7 Go | DEGRADED (plan dét. partiel) | Validator→Executor | selon steps |
| agents (identité/routage) | oui | L0/L1 | registre, presentation≠authority | agent_registry | — | 0 | — | agentId≠permission | non |
| approvals | oui | L4 | humain obligatoire | approval_queue | — | 0 | EXPIRED→DENY | TTL, audit | OUI (c'est l'objet) |
| audit | oui | L0 | append-only hash | audit_log | — | 0 | — | pas de secrets | non |
| fallback cloud | non | L3 | provider externe opt-in | external_provider | externe | 0 local | DEGRADED si refusé | ALLOW_CLOUD+opt-in+redaction; jamais transcripts/CRM/code | OUI si données non-publiques |

Preuves E2E associées: §18.

## 8. Model registry

| modelId | task | VRAM est. | ctx | statut vNext | justification |
|---|---|---|---|---|---|
| LFM2.5-2.6B Q4_K_M | chat/plan/router | ~1.7 Go (registre OS2:6) | 4096 | CERTIFIED_DEFAULT | warm prouvé dev.js OS2; seul chat P2000-viable par défaut |
| nomic-embed-text | embedding | ~0.3 Go (registre:11), dims 768 | — | CERTIFIED_DEFAULT | actif server.js:770; swap exclusif |
| moondream:1.8b | vision | ~1.2 Go (registre:8) | 4096 | CERTIFIED_DEFAULT | seul VL P2000-viable; jamais simultané chat/embed |
| qwen3:0.6b | router/micro-plan | UNKNOWN (à mesurer, attendu <1 Go) | UNKNOWN | CANDIDATE | micro alternative à étudier hors mission; gate hardware requis |
| llama3.1:8b | — | 4.9 Go (registre:4) = 98% VRAM | 4096 | EXTERNAL_ONLY / NON-DEFAUT | interdit par défaut (marge CUDA nulle + WDDM overhead); cf. mission |
| llama3.2, qwen2.5-coder:3b, mistral, hermes3, deepseek-*, ornith, qwen3-embedding:4b, SeaMora | — | 2.0–15 Go (registre) | — | FORBIDDEN local / EXTERNAL_ONLY | ≥4.1 Go ou redondant/legacy; tout lourd = EXTERNAL_ONLY |

Règles: champs modelId/provider/task/estimatedVram/ctx/quant/capabilities/priority/allowed/externalOnly/hardwareProfile/status (CANDIDATE/CERTIFIED/FORBIDDEN/EXTERNAL_ONLY). Aucun ≥4.1 Go en local par défaut. `qwen3:0.6b` = seule étude micro autorisée. Aucune mesure dans cette mission (UNKNOWN pour perfs réelles).

## 9. Resource Governor

**Seul point d'accès aux modèles locaux. Aucun agent n'appelle Ollama directement (gate: lint imports + test bypass FAIL si appel direct détecté).**

- Entrées: ModelRequest{requestId,task,modelId,priority,timeoutMs,idempotencyKey,tenantId,dataClass,requestedCtx} + ResourceState{vramUsedMiB, vramCapMiB=4600/5120 WDDM, ramUsed, cpu, residentModel, queueDepth}.
- Décisions: ALLOW | DENY | DEFER | FALLBACK_EXTERNAL (+ reason, queuePos, retryAfterMs).
  - ALLOW: slot libre + VRAM budget OK + policy OK → load lazy si nécessaire → exécute → unload (TTL idle 5 min).
  - DENY: policy/confidentialité/budget définitivement incompatible → DEGRADED déterministe (jamais cloud auto).
  - DEFER: slot occupé ou VRAM tendue → file FIFO max 20 (priorité voice-interactive > operator-plan > batch-ingest), overflow → RETRY_LATER. Retry 1× sur TRANSIENT_GPU_BUSY après unload vérifié (`ollama ps`-like); jamais retry sur DENY. Cancellation propage abort.
  - FALLBACK_EXTERNAL: uniquement si ALLOW_CLOUD_FALLBACK=true + opt-in par appel + payload redacted (jamais transcripts/CRM/ERP/code client). Sinon DEGRADED.
- Swap exclusif: stop modèle précédent vérifié avant load suivant; jamais 2 résidents; embeddings/vision/chat = même slot. OLLAMA_NUM_PARALLEL=1, MAX_LOADED_MODELS=1 (plus strict qu'OS2 qui documentait 2).
- Connaît: VRAM/RAM/CPU, modèle actif/demandé, contexte demandé (cap num_ctx 4096, num_predict 2048; batch 300s max), queue, priorité, timeout (60s interactif), tenant, confidentialité (LOCAL_ONLY/APPROVED_CLOUD/HYBRID + dataClass).
- Startup: ZERO MODEL LOADED. Governor IDLE au boot.
- Observabilité: GET /vnext/governor/state {residentModel, vram, queue, decisions}, POST /vnext/governor/request; métriques décisions/latences/unloads; alerte si >1 résident.
- Tests: unit (règles ALLOW/DENY/DEFER/FALLBACK), integration (bypass interdit), runtime+hardware (swap/unload/vram réels — mission ultérieure).

## 10. Operator architecture

Pas de LLM permanent. Composants:

- **Planner (déterministe par défaut):** règles + decisionEngine pur + ToolRegistry → Plan{steps}. Mode LLM_ASSISTED uniquement si ambigu: LLM propose PlanIR (schéma validé), jamais d'outils exécutés par le LLM.
- **Tool Resolver:** Plan.step.toolName → ToolDefinition + Policy (allow/deny/approve par tenant) + SOC check.
- **Executor:** exécute steps validés un par un, idempotencyKey, timeout, collecte Observation{stepId,status,outputRef,durationMs}.
- **Decision Engine:** après chaque observation: continue | replan | degrade | wait-approval | stop. Pure L0/L1.
- **Observation:** faits append-only liés runId/stepId (jamais d'interprétation LLM silencieuse).
- **Recovery:** retry 1× READ-transient; replan borné (max 2); degrade explicite; cancel avec compensation; jamais de boucle infinie.
- **Approval:** step SENSITIVE/DESTRUCTIVE/EXTERNAL → WAITING_APPROVAL (idempotent, TTL, EXPIRED→DENY) → reprise ou CANCELLED.
- **Run Registry:** CREATED→QUEUED→RUNNING→{WAITING_APPROVAL→RUNNING | CANCEL_REQUESTED→CANCELLED | COMPLETED | FAILED | DEGRADED}; terminaux CANCELLED/COMPLETED/FAILED/DEGRADED. runId immutable. STOP (présentation: coupe TTS/stream, barge-in) ≠ CANCEL (autorité: révoque+compense+terminal).
- Chaîne imposée: LLM → IR/Plan → Validator → Executor. Tout court-circuit = FAIL gate.
- Tests: pattern 48 tests operator OS2 repris comme exigence (transitions, approval idempotent, recovery borné), réécrits propres (pas de `pXX` cryptiques).

## 11. Voice architecture

Channel uniquement, pas d'Operator propre:

```
audio → STT(:4104, faster-whisper FR CPU) → Normalizer → Addressing(wake/adressed/none; prénom=wake sans métier)
 → Intent Router → L0/L1/L2/L3 (§7) → Operator → TTS Queue(:4102, CPU-only unique, bornée) → audio
```

- Invariants repris (K01/K02/P125/P54/P57/P112): Presentation≠Authority (prénom route, n'autorise rien); STOP≠CANCEL; runId immutable; ordering strict; stale output rejection (DUPLICATE/BACKPRESSURE/STALE/BOUND); barge-in cancel <100ms; turn-truth hash-only (UUID serveur, SHA256-16hex, raw=null); TTS routing explicite (requested vs actualEngine+reason, X-Voice-* observables, jamais de substitution silencieuse; 202 queued / 502 cooldown explicites).
- Un seul STT + un seul TTS (CPU, 0 VRAM; SIGNATURE_DEVICE=cpu). Pas de Kokoro/Signature/Pocket/Moshi/Edge simultanés en local; Edge = fallback cloud opt-in seul.
- Aucune logique métier dans Voice. STT/TTS = contrats testés (unit+integration+runtime). Dégradé: VOICE_UNAVAILABLE → texte seul explicite.
- E2E: §18 E2E-06.

## 12. Vision architecture

```
SOURCE(image/screenshot/pdf-page) → MODEL/TOOL (moondream local OU OCR/détecteurs CPU OU provider externe opt-in)
 → KelyOS IR (VisualIR/DesignIR/GraphIR/DataIR, schemaVersion) → VALIDATOR (6+ validateurs) → ADAPTER (figma-adapter/mermaid/sql/html) → ARTIFACT (staged, jamais exécuté sans approval si destructif)
```

- Interdictions: jamais LLM→Figma direct; jamais LLM→SQL direct; jamais LLM→coordonnées graphiques directes. Figma derrière FigmaAdapter (REST, capability discovery, read-only par défaut; écriture = tool SENSITIVE + approval). SQL derrière sql_render + SQL-validator (destructif bloqué).
- IR traçables: sourceHash, bbox, page, confidence, extraction_model. DesignIR → Figma/HTML/React/preview via renderers déterministes. GraphIR → Mermaid/FigJam. DataIR → MCD→MLD→SQL→Neon (validators: entities/cardinalités/PK/FK/types/migration order).
- Confidentialité: LOCAL_ONLY / APPROVED_CLOUD / HYBRID (classification locale puis envoi sélectif; log dataClass/policy/provider/decision). Jamais d'envoi auto confidentiel.
- E2E: §18 E2E-09.

## 13. RAG architecture

Séparation stricte (jamais de LLM implicite):

```
Document ingestion (parse/extract/hash CPU) → Chunking (pages/blocs/tables/images/entités/requirements, provenance) → Indexation (Postgres+FTS) → Embedding (provider séparé nomic, swap exclusif, ou BM25 seul) → Retrieval (BM25+cosinus, budget contexte, tenant isolation) → Context assembly (citations) → Generation (L2 optionnel, sinon extraits seuls = DEGRADED valide)
```

- Retrieval fonctionne sans LLM (prouvé OS2: BM25 lite + cosinus). Embedding = batch → unload immédiat. Tables: documents/chunks/embeddings/knowledge_records (voir §14). Règle: jamais de chunk/embed sans provenance (docId/page/block/bbox/hash).
- E2E: §18 E2E-08.

## 14. Database architecture

Postgres unique + pgvector. Une seule chaîne `vnext_0001..N` idempotente (IF NOT EXISTS, ordre numérique, testée CI). Aucun replay schema_v1..v31.

| Domaine | Tables vNext | Reprise OS2? |
|---|---|---|
| core | tenants, actors, channels | REBUILD (RLS neuve) |
| security | api_tokens, approvals, audit_events (append-only, payloadHash) | concept activity_log/operatorTrace; REBUILD |
| runs | runs, plans, steps, observations | concept agent_runs/run_events; REBUILD (9 états) |
| agents | agents, agent_runs | concept AGENTS/delegate; ADAPT minimale |
| tools | tool_definitions, tool_executions | concept tool_registry/toolsets; REBUILD |
| memory | memories (tier 24h/30j/définitif, expires_at) | ADAPT (tiers OS2 prouvés) |
| knowledge | documents, chunks, embeddings (vector 768), knowledge_records | ADAPT (documents+vector 768 nomic; FTS conservée) |
| crm | clients, contacts, quotes, quote_lines, orders, order_lines | ADAPT si RLS prouvée (audit P75 requis) |
| erp | invoices, invoice_lines, payments, expenses, supplier_bills | ADAPT; relay SMTP = EXTERNAL désactivé par défaut (P99/P100 sans abonnement = RUNTIME-UNAVAILABLE) |
| production | services_catalog, stock_products, stock_levels, stock_movements | ADAPT (P103 stock) |
| projects | projects, milestones, deliverables, time_entries | ADAPT minimale |
| documents | artifacts (kind, sourceHash, validatorPass, staged) | concept vision artifacts; REBUILD |
| audit | e2e_runs (preuves release) | REBUILD |

RLS `tenant_id` sur chaque table métier. Données à migrer (éventuel, §19): clients/contacts/quotes/invoices/stock/documents + memories — uniquement après validation RLS + dédupe; jamais de migration de runs/audits historiques ni de schémas tels quels.

## 15. Security architecture

- AuthN: Bearer hex64 par tenant (jamais en dur front; localStorage + whitelist loopback; bind 127.0.0.1 web; API fail-closed).
- AuthZ: RLS Postgres + ToolPolicy (allow/deny/approve par tenant) + `agentId ≠ permission`.
- Risk: READ/WRITE/SENSITIVE/DESTRUCTIVE/EXTERNAL (§6); SENSITIVE+ bloque sans approval; DESTRUCTIVE exige compensation; EXTERNAL exige opt-in+redaction.
- Approvals: file PENDING→APPROVED/REJECTED/EXPIRED, TTL, audit; jamais contournable par modèle.
- Audit: append-only, payloadHash (ni secrets ni transcripts), ESTOP (`~/.hermes/ESTOP`-like) coupe effets.
- Secrets: jamais loggés; vérification configured/missing/shape uniquement; SMTP/webhook placeholders hors dépôt.
- Anti-injection: contenu non fiable tagué + provenance; jamais exécuté; données externes via gate; SOC indépendant LLM/provider.
- Tests: integration SOC/RLS/approvals/audit + e2e LAN-bind.

## 16. UI architecture

- Stack: Vite + React + TypeScript, servie :4150 (statique 127.0.0.1 + whitelist, token localStorage).
- Conservé d'OS2 (concepts, pas de copie monolithe): identité visuelle/couleurs/philosophie, cockpit, agents, workflows, logs, approvals, voice, vision. Frontend OS2 monolithique (30-engine ≥6760 l.) = REJECT comme implémentation.
- Écrans v1: health, runs (RunRegistry), approvals (file humaine), tools (lecture), voice (turns + TTS état), vision (artifacts staged), RAG (citations), audit (lecture). UI = présentation; assertions client = observations uniquement.
- Gate: aucune logique métier en front; aucun secret; aucun appel Ollama direct depuis front.

## 17. Testing architecture

Interdiction du sprawl OS2 (dizaines de tests voix, `output/` versionnés, `test_phase2*`, noms `pXX`).

```
tests/unit (pur, rapide, sans modèle) — router, normalizer, validators, governor règles, budgets
tests/integration (registres/soc/db/tools/operator, doubles, pas de GPU)
tests/provider (1 par provider: stt/tts/ollama-chat/embed/vision/figma-SKIPPED/external-SKIPPED)
tests/e2e (rares, chemins critiques §18, release = zéro mock)
```

Matrice (extrait; complète en JSON):

| Invariant/Contrat | Test | Niveau | Preuve | Gate |
|---|---|---|---|---|
| sans-LLM heure | E2E-01 + unit router | unit+e2e | LLM jamais appelé (compteur gateway=0) | release |
| DB directe factures | E2E-02 + RLS | integration+e2e | SQL direct + RLS tenant | release |
| swap exclusif | governor swap test | provider/runtime | ollama ps ≤1 résident | hardware |
| unload idle | governor TTL | runtime | resident=null après 5min | hardware |
| STOP≠CANCEL | transitions | integration | états terminaux distincts | release |
| barge-in <100ms | voice cancel | provider/runtime | mesure (ultérieure) | hardware |
| IR→Validator→Executor | bypass interdit | integration | LLM direct → FAIL | release |
| provenance RAG | retrieval citations | integration | hash+page+bloc présents | release |
| Figma jamais direct | adapter gate | provider | appel direct → ERR_FIGMA_DIRECT | release |
| approvals TTL | expiry→deny | integration | EXPIRED=DENY audité | release |

Règles: 1 test = 1 propriété; aucun artefact généré versionné; aucun test fichier-existe; noms explicites.

## 18. E2E matrix (minimale, 10 → 8 après dédupe)

| ID | Input | Route attendue | Modèle? | Tool/DB | Mutation | Audit | Preuve |
|---|---|---|---|---|---|---|---|
| E2E-01 | "Quelle heure est-il ?" | CORE_TOOL clock | jamais | clock_tool | non | oui | gateway calls=0 |
| E2E-02 | "Donne les factures de Dupont." | CORE_TOOL crm/erp | jamais | crm_read SQL RLS | non | oui | SQL direct + 0 LLM |
| E2E-03 | demande ambiguë ("prépare le truc de demain") | CLARIFY puis LLM_PLAN si précision | L1 puis L2 seulement si nécessaire | planner_assist | non | oui | L1 d'abord, L2 compté |
| E2E-04 | analyse complexe (synthèse doc) | LLM_PLAN | Governor→LFM→unload | rag_retrieve+answer | non | oui | resident après= null, unload prouvé |
| E2E-05 | action destructive ("supprime la facture F-12") | SENSITIVE→WAITING_APPROVAL | jamais ou L2 plan seul | invoice_void | seulement après APPROVED | oui | sans approval = BLOQUÉ |
| E2E-06 | commande vocale ("Kelyos, heure ?") | STT→Router→Tool→TTS | STT(audio)+0 LLM | clock+tts | non | oui | STT→TTS, barge-in OK |
| E2E-07 | workflow multi-étapes (devis→approbation→facture brouillon) | Operator multi-steps | L0/L1 (+L2 optionnel) | quote+invoice(draft) | brouillons + approvals | oui | RunRegistry unique + observations + reassessment |
| E2E-08 | document→RAG ("ingère ce PDF, cite page 37") | ingest→embed→retrieve | nomic swap transitoire | doc_ingest+retrieve | chunks/embeddings | oui | provenance page/bloc/hash + citations |
| E2E-09 | document→Vision/Design (capture→wireframe staged) | SOURCE→IR→validator→artifact | moondream swap | vision_ir+design_render | artifact staged | oui | IR validée, jamais Figma direct |
| E2E-10 | fallback cloud (doc public, local insuffisant, opt-in) | FALLBACK_EXTERNAL | externe redacted | external_provider | non | oui | ALLOW_CLOUD+opt-in+redaction loggés; sans opt-in = DEGRADED |

Regroupement: E2E-03 couvre ambiguïté générique (pas de doublon); E2E-07 couvre approvals multi-steps (E2E-05 reste unitaire). 10 scénarios conservés car non redondants (1 no-LLM, 1 DB, 1 ambigu, 1 complexe+unload, 1 destructif, 1 voix, 1 workflow, 1 RAG, 1 vision, 1 cloud).

## 19. Migration strategy

```
OS2 (gelé, lisible) → forensic reference (ce plan + BLUEPRINT + FORENSIC) → clean-room architecture (packages §4, contrats §6) → vNext (build order §20) → validation (gates §21 + E2E §18) → activation (cutover, OS2 éteint/archivé)
```

- Jamais de migration progressive de server.js. Jamais de copier-coller de fichiers OS2. Réécriture à partir des contrats.
- Données éventuellement migrées (après RLS + dédupe + validation): clients, contacts, quotes (+lines), invoices (+lines), orders, stock_products/levels/movements, documents (+chunks à ré-embedder), memories. Jamais: runs/steps/observations historiques, audit, tokens, secrets, schémas tels quels, `sauvegarde/`, `.worktree/`, `node_modules/`, ZIPs.
- Contamination: licence incompatible → concept seul (§23). Code MIT → attribution + réécriture adaptée.

## 20. Build order (strict, gate bloquant)

Chaque étape: INPUT → IMPLEMENTATION → TESTS → E2E → GATE → OUTPUT. Étape suivante INTERDITE si gate ≠ PASS.

| # | Étape | Input | Implémentation | Tests | E2E | Gate | Output |
|---|---|---|---|---|---|---|---|
| 1 | skeleton | §4-5 | monorepo packages + launcher + env validée + ports gelés | unit config/ports | — | ports + bind OK | repo démarre vide |
| 2 | contracts | §6 | schémas Turn/Route/Tool/Run/Governor/IR + erreurs | unit schemas | — | 100% schemas validés | @kelyos/contracts |
| 3 | config | §8 | ModelRegistry statique + budgets + features flags | unit registry | — | modèles lourds FORBIDDEN | config gelée |
| 4 | database | §14 | migrations vnext_* + RLS + pgvector | integration RLS/migrations | — | RLS prouvée par tenant | DB verte |
| 5 | security | §15 | SOC/approvals/audit/ESTOP/secrets | integration SOC/approvals | — | bypass=FAIL, expiry=DENY | SOC vert |
| 6 | router | §3 L1-3 | normalizer + intent router + capability resolution | unit router | E2E-01 partiel | AI_REQUIRED correct | router vert |
| 7 | tools | §6 | ToolRegistry+Executor+policies+distributions | integration tools | E2E-01/02 | UNKNOWN_TOOL/POLICY_DENY | tools verts |
| 8 | RunRegistry | §10/12 | états + transitions + STOP≠CANCEL | integration transitions | — | illegal transition refusée | runs verts |
| 9 | Operator | §10 | planner/executor/decision/recovery/approvals | operator pattern | E2E-05 (bloqué), E2E-07 partiel | LLM→exec direct = FAIL | operator vert |
| 10 | Governor | §9 | ResourceGovernor+Gateway+providers stub/NONE | unit+provider NONE | E2E-03/04 (NONE/DEGRADED) | bypass Ollama = FAIL | governor vert sans modèle |
| 11 | intelligence providers | §8 | ollama-chat/embed/vision réels + unload | provider (1/modèle) | E2E-04 (unload) | 1 résident max | IA locale verte |
| 12 | voice | §11 | STT 4104 + addressing + TTS 4102 + barge-in | provider voice | E2E-06 | cancel<100ms (hardware ultérieur: UNKNOWN→mesuré) | voix verte |
| 13 | RAG | §13 | ingest/chunk/embed/retrieve | integration provenance | E2E-08 | sans provenance = FAIL | RAG vert |
| 14 | vision | §12 | IR+validators+adapters+artifact | vision pattern | E2E-09 | Figma direct = FAIL | vision verte |
| 15 | UI | §16 | Vite/React/TS + cockpit/approvals/logs/voice/vision | e2e UI critiques | E2E-05 approval via UI | UI jamais autorité | UI verte |
| 16 | integrations | §7 L3 | external opt-in, Figma write, SMTP relay (désactivé défaut) | provider SKIPPED si non souscrit | E2E-10 | sans opt-in = DEGRADED | intégrations gardées |
| 17 | E2E release | §18 | 10 scénarios zéro mock | tests/e2e | E2E-01..10 | tous PASS (ou SKIPPED motivé hardware) | release candidate |
| 18 | release | §26 | cutover, archive OS2, docs | — | — | DoD §26 | vNext active |

## 21. Implementation gates

- G1 contracts: schémas + erreurs figés, validés unit.
- G2 DB: migrations idempotentes + RLS prouvée multi-tenant.
- G3 SOC: fail-closed, bypass FAIL, approvals TTL, audit sans secrets.
- G4 router: AI_REQUIRED correct sur golden set (dont E2E-01/02 sans LLM).
- G5 tools: ToolResult contrat + idempotence WRITE + compensation DESTRUCTIVE.
- G6 operator: LLM→IR→Validator→Executor; aucune exécution directe.
- G7 governor: 1 résident max; bypass Ollama FAIL; DEFER/RETRY_LATER corrects; unload TTL.
- G8 providers: 1 test par provider; lourds FORBIDDEN local.
- G9 voice: turn-truth hash-only; barge-in; TTS explicite; VOICE_UNAVAILABLE dégradé.
- G10 RAG/vision: provenance obligatoire; Figma/SQL jamais directs.
- G11 E2E: 10 scénarios PASS zéro mock (hors SKIPPED hardware motivé).
- G12 release: DoD §26 + licences §23 + ports §5 + ZERO MODEL AU BOOT prouvé.

## 22. Hardware gates (ARCHITECTURE VALIDATED ≠ HARDWARE PROVEN)

Aucune affirmation de performance dans cette mission. Mesures ultérieures obligatoires sur Z4 G4 réelle:

- Ollama natif Windows (serve, ps, 1 slot); LFM2.5 load/run/unload + VRAM/RAM/latence; qwen3:0.6b idem (candidat); nomic batch embed + swap; moondream vision + swap; STT faster-whisper CPU (latence, CPU/RAM); TTS CPU (latence, RTF, 0 VRAM); swap exclusif (chat→embed→vision séquentiels, vérif 1 résident); VRAM cap 4600/5120 WDDM; RAM budgets (Node≤2Go, STT≤2Go, TTS≤2Go); timeouts 60s/300s; recovery (TRANSIENT_GPU_BUSY→retry1×, DENY→DEGRADED); barge-in <100ms; 4101/4150/4104/4102 santé.
- Verdicts par mesure: PROVEN (mesuré) / DEGRADED (fallback prouvé) / SKIPPED (motivé) / FAIL (contrat violé). Tout non-mesuré = UNKNOWN.

## 23. License matrix

| Source | Licence (forensic) | Réutilisable? | Concept? | Code? | Restriction |
|---|---|---|---|---|---|
| OS2 (racine, LICENSE absente) | UNKNOWN | non distribuable sans clarification; interne OK | oui (patterns/contrats) | non (réécriture) | traiter CONCEPT_ONLY pour externe |
| hermes-agent-main (Nous Research) | MIT | oui | oui | oui (attribution) | attribution requise |
| jarvis_ai (Chris Lassiter) | MIT | oui | oui | oui (attribution) | attribution |
| jarvis-ai-assistant (Akshay Aggarwal) | MIT | oui | oui | oui (attribution) | attribution |
| jarvis-assistant-vocal (sosoj92) | MIT | oui | oui | oui (attribution) | attribution (LICENSE fait foi) |
| jarvis Ethan Rogers | PERSONAL USE, COMMERCIAL PROHIBITED | non | oui (builds plan→review→execute, runs) | NON | copie interdite (usage commercial) |
| openclaw-vocal-assistants | GPL-3.0-or-later | copyleft | oui (router pur, ops LAN) | NON sauf dérivé GPL | backend propriétaire fermé → CONCEPT_ONLY |
| project-jarvis | UNKNOWN (aucun LICENSE) | non | oui (skills packagées) | NON | tous droits réservés par défaut |
| JARVIS_V10.2 (+6× .exe, python_embed) | UNKNOWN | non | oui limité | NON + ne jamais exécuter binaires | opaque |
| ZIPs (hermes/JARVIS/OS2) | UNKNOWN | non | non | NON | exclus de toute réutilisation |
| Figma MCP/conditions, Edge/ElevenLabs/Fish/OpenRouter/Gemini | propriétaires | opt-in externe seul | adapters | NON (APIs) | quotas/coûts/permissions; jamais de données sensibles sans opt-in+redaction |

Règle: GPL / personal-non-commercial / no-license / unknown → copie INTERDITE sauf licence compatible vérifiée ensuite. MIT/Apache → étude + attribution + réécriture adaptée (jamais de copier-coller aveugle).

## 24. Risks

| ID | Risque | Impact | Mitigation (plan) | Résiduel |
|---|---|---|---|---|
| R1 | Contention VRAM P2000 (swap, OOM) | élevé | 1 slot, swap vérifié, TTS/STT CPU-only, cap 4600, file+DEFER, modèles ≤2 Go défaut | hardware à prouver |
| R2 | Replay/duplication migrations (31 schémas OS2) | élevé | chaîne unique vnext_*, IF NOT EXISTS, CI ordre | faible si gate G2 |
| R3 | Exposition LAN/secrets (0.0.0.0 OS2 vs loopback) | élevé | bind 127.0.0.1 web, fail-closed, secrets jamais loggés, E2E bind | faible si gate G3 |
| R4 | Contamination licence (GPL/personal/unknown) | élevé | matrix §23 + gate review avant chaque réutilisation | faible si gate G12 |
| R5 | Écart runtime voix (ports CLOSED, mic jamais prouvé — SYSTEM-REALITY) | moyen | 1 STT+1 TTS, contrats, dégradé explicite, gates hardware | UNKNOWN → mesure |
| R6 | Scope creep (adapters avant noyau) | moyen | build order §20 bloquant (noyau d'abord) | faible si gates |
| R7 | LLM permanent réintroduit (30-engine pattern) | élevé | NO-LLM-FIRST + AI_REQUIRED + test gateway=0 (E2E-01/02) | faible si gate G4 |
| R8 | Relay SMTP/facture réelle sans abonnement (P99/P100) | moyen | RUNTIME-UNAVAILABLE par défaut + approval + attestation opérateur | faible |

## 25. Unknowns (ne pas présenter comme faits)

- U1: VRAM/latence réelles LFM2.5, qwen3:0.6b, nomic, moondream sur Z4 G4/P2000 (aucune mesure — interdit par mission).
- U2: Résidence llama3.1:8b sous WDDM (théorique 4.9 Go; marge UNKNOWN → EXTERNAL_ONLY par prudence).
- U3: qwen3-embedding:4b et qwen3-vl (non prouvés; exclus du défaut).
- U4: Perf STT/TTS CPU réelles, barge-in <100ms, RTF voix (à mesurer §22).
- U5: Exhaustivité forensic (milliers de fichiers OS2/JARVIS; walk partiel → INFERRED signalés).
- U6: llvm/quant exact qwen3:0.6b (variante à figer au bench).
- U7: Abonnements SMTP/relaycloud/Figma (RUNTIME-UNAVAILABLE tant que non souscrits).
- U8: Choix TTS CPU final (comparatif ultérieur, 0 VRAM imposé).

## 26. Definition of Done

- [ ] 18 couches §3 implémentées selon contrats §6; aucun appel direct agent→Ollama / vision→Figma / LLM→DB (lint+tests).
- [ ] ZERO MODEL AU BOOT prouvé (ps vide après démarrage API/UI/DB/Router/Security/Tools/Operator/Voice-infra/Governor).
- [ ] Governor 1-slot + swap exclusif + unload TTL prouvés (hardware §22).
- [ ] Modèles défaut seuls résidents (LFM/nomic/moondream); ≥4.1 Go jamais en local; llama3.1:8b non-défaut.
- [ ] E2E-01..10 PASS zéro mock (ou SKIPPED hardware motivé); E2E-01/02 avec gateway calls=0.
- [ ] RLS multi-tenant + SOC fail-closed + approvals TTL + audit sans secrets.
- [ ] Provenance RAG/vision complète (hash/page/bloc/bbox/citations).
- [ ] Ports §5 seuls ouverts; aucun port OS2 ressuscité; WSL2 absent du runtime.
- [ ] Tests tests/{unit,integration,provider,e2e} seuls; 1 test=1 propriété; aucun artefact versionné.
- [ ] Licences §23 respectées (attributions MIT; aucune copie GPL/personal/unknown).
- [ ] Docs: ce plan + JSON valides; STOP (aucun code dans cette mission).

---
*Fin KELYOS-VNEXT-IMPLEMENTATION-PLAN-01. Prochaine mission: exécuter §20 étape 1 (skeleton) — interdite tant que ce plan n'est pas gelé.*
