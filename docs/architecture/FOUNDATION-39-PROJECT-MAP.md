# FOUNDATION-39 — KelyOS vNext Project Cartography & Roadmap Reconciliation

> **Phase:** FOUNDATION-39 · **Nature:** READ-ONLY forensic cartography · **CODE_CHANGE = 0**
> **Date:** 2026-10-04 · **Verdict:** FOUNDATION-39 = COMPLETE
> **Method:** evidence-first. Truth order: CODE > TESTS/EXECUTION > FOUNDATION REPORTS > DOCUMENTATION > MASTER CONTEXT > HYPOTHESIS.
> **Security:** no secret, no `DATABASE_URL`, no token, no credential value appears anywhere in this document or its JSON companion. Legacy `OS2/OS2` was inspected read-only only; it was not modified, copied, migrated or used as a runtime dependency.

---

## 1. Central question — one-line answer

KelyOS vNext today is a **genuinely built, single-authority, governance-first runtime spine** (Governor → Gateway → Ollama, Tool Plane → Operator, Data Plane → DataStorePort → PgDataStore, EventStore, RunRegistry, ExecutionProof) that is **runtime-proven for governed AI inference and durable PostgreSQL persistence**, plus a **contract-only IR/domain layer** (Document/Design/Graph/Artifact/Renderer/Voice/Business/Loop) and a **honest vanilla read-model UI** (Home + HUD/Control). It is **NOT** the full product of the initial roadmap: the target Vite/React UI, Voice/Vision/Figma runtimes, CRM/ERP/Production, autonomous agents, RAG/knowledge runtime and external providers remain **contract-only or not implemented**.

---

## 2. Evidence taxonomy used in this map

| Token | Meaning |
|---|---|
| `PROVEN` | asserted by code + deterministic tests (contract/unit) |
| `MEASURED` | a number observed by executing something real |
| `RUNTIME-PROVEN` | exercised against real infrastructure (real Ollama model, real PostgreSQL) |
| `CONTRACT-PROVEN` | pure contract/validator behaviour proven; no external I/O |
| `PARTIALLY PROVEN` | some sub-claims proven, others blocked/not-proven |
| `BLOCKED` | real I/O needed but authorized infrastructure absent at that moment (≠ FAIL ≠ PASS) |
| `NOT_PROVEN` | no evidence either way |
| `NOT_IMPLEMENTED` | the capability does not exist in code |
| `INCOMPATIBLE` | roadmap claim contradicted by what was actually built |
| `FUTURE` | intentionally declared only (destination discriminant, contract seam) |

A contract is **never** promoted to a runtime proof in this document.

---

## 3. Repository reality (entry points actually present)

- **Monorepo (npm workspaces), TS composite build (`tsc -b`), Node ≥ 22 ESM.** vNext root `c:\Users\jerem\Desktop\OS2` is **not** a git repository → `GIT_STATUS = NOT_APPLICABLE`.
- **Packages:** `packages/{contracts,core,data,governor,routing,runtime,security,tools}`.
- **Single runtime service:** `services/api/src/server.ts` (840 lines, raw `node:http`, `API_PORT = 4101`, bound `127.0.0.1`, `zeroModelAtBoot`, only runtime dep in the whole vNext tree is `pg`, confined to `packages/data/src/postgres/pool.ts` by guard `14h`).
- **Runtime engines:** `inference-engine.ts` (`runControlledInference`, single), `orchestration.ts` (`runOrchestration`, single), `application-engine.ts`, `ai-engine.ts` (`evaluateAiDemand`), `data-reference.ts`, `development-loop.ts` (F27 governed bridge, the single sanctioned consumer of the loop/context plane), `execution-persistence.ts` (`verifyDurableExecution`, read-only).
- **UI layer:** plain static files under `services/api/public/` served through an exact-path allowlist — `home.html/home.css/home.js`, `index.html/hud.css/hud.js/state.js`, `design-system.css`. No framework, no bundler, no jsdom/Playwright harness in vNext.
- **Migrations:** `database/migrations/0001_foundation … 0006_orchestration_events` (6 files, additive chain).
- **Tests:** 59 `.test.mjs` across `tests/{unit(26),integration(9),e2e(14),database(4),helpers,fixtures}`; the architecture guard suite is `tests/unit/architecture.test.mjs` (834 lines, **31 guards `14a`→`14ae`**).
- **Scripts:** `scripts/probe-postgres.mjs` (honest availability probe, exit 1 when no `DATABASE_URL`).

---

## 4. Roadmap of reference vs. reality

The reference roadmap is `docs/architecture/KELYOS-VNEXT-IMPLEMENTATION-PLAN.md` (18 layers, NO-LLM-FIRST, ZERO-MODEL-AT-BOOT, SWAP EXCLUSIF, Governor as the sole model door, frozen ports API 4101 / WEB 4150 / STT 4104 / TTS 4102 / Ollama 11434, target UI **Vite/React/TS** at §16, build order §20, gates §21, DoD §26).

| Domaine | Roadmap prévue | Phase(s) réelle(s) | Code réel | Preuve | Statut | Gap |
|---|---|---|---|---|---|---|
| Core spine (contracts, governor, gateway, data, tools, routing, runtime) | §L0–L5 | F01–F12, F14–F15 | yes | RUNTIME-PROVEN | **PROVEN** | none |
| Governed local AI inference | §Governor/Gateway/Ollama | F08/F09/F15/F28 | yes | RUNTIME-PROVEN (qwen3:1.7b real) | **PROVEN** | real inference not re-run in F39 |
| Model Registry / certification | §Model registry | F07/F14/F28 | yes | PROVEN + RUNTIME-PROVEN | **PROVEN** | llama3.1:8b EXTERNAL_ONLY |
| Reservation ledger (single slot, swap exclusif) | §Governor | F07/F08/F15 | yes | RUNTIME-PROVEN | **PROVEN** | none |
| Durable PostgreSQL persistence | §DB (RLS, tenancy) | F03/F04/F04B/F05/F12/F29/F34 | yes | RUNTIME-PROVEN (F04B/F12/F34 real Neon) | **PROVEN** | owner-role RLS bypass caveat |
| EventStore / RunRegistry / ExecutionProof | §Execution | F02/F06/F08/F12 | yes | RUNTIME-PROVEN (reconstructible from PG) | **PROVEN** | none |
| Idempotency (durable) | §Application | F03/F05/F12/F34 | yes | RUNTIME-PROVEN | **PROVEN** | none |
| STOP / CANCEL semantics | §Execution | F06/F10/F11 | yes | PROVEN (integration) | **PROVEN** | STOP not HTTP-triggerable |
| IR authority (KelyosIr/validateIr/hashContent/Provenance) | §IR | F16/F17/F18 | yes | CONTRACT-PROVEN | **PROVEN** | no IR persistence plane |
| Document engine (PDF) | §Documents | F19 | yes (pure extractor) | CONTRACT-PROVEN | **PARTIAL** | not runtime-wired |
| Design/Vision IR | §Vision | F20 | yes (normalizer) | CONTRACT-PROVEN | **PARTIAL** | no vision provider |
| Graph/Diagram IR | §Graph | F21 | yes (normalizer) | CONTRACT-PROVEN | **PARTIAL** | no renderer |
| Artifact + Renderer contracts | §Artifact/Figma | F22/F23 | yes (descriptor only) | CONTRACT-PROVEN | **PARTIAL** | **Figma NOT_IMPLEMENTED** |
| Voice (STT/TTS) | §Voice | F24 | contracts only | CONTRACT-PROVEN | **NOT_PROVEN** | runtime NOT_IMPLEMENTED |
| Business CRM/ERP/Production | §CRM/ERP | F25 | contracts only | CONTRACT-PROVEN | **NOT_IMPLEMENTED** | runtime NOT_IMPLEMENTED |
| Development Loop | §Loop/Agents | F26/F27 | compositor + bridge | CONTRACT-EXECUTED | **PARTIAL** | real-world loop BLOCKED |
| UI / Home / HUD / Control | §16 **Vite/React @ 4150** | F36/F37/F38 | vanilla HTML/CSS/ES @ 4101 | RUNTIME-PROVEN (served) | **INCOMPATIBLE** (stack) | framework divergence |
| Knowledge / RAG runtime | §RAG | F18 (contracts) | contracts only | CONTRACT-PROVEN | **NOT_IMPLEMENTED** | no embeddings/vector store |
| Autonomous agents / Operator agents | §Agents | — | none | — | **NOT_IMPLEMENTED** | — |
| External AI provider (cloud) | §Providers | F15 P10 | contract only | CONTRACT-ONLY | **NOT_PROVEN** | not simulated (correct) |

**Two explicit report/code contradictions (not silently corrected):**

1. **Target UI stack.** Roadmap §16 mandates a Vite/React/TS app on port 4150. The code actually shipped a **vanilla** static UI served from the API on 4101 (`HUD_ASSETS` allowlist → `home.html`/`index.html`). `F36.audit_before_modify.framework = "none (vanilla HTML/CSS/ES modules)"`. → status `INCOMPATIBLE` (roadmap-vs-code), honestly built as a read-model, but not the documented stack.
2. **PostgreSQL "BLOCKED" chain vs. earlier "PROVEN" durability.** F30/F30R/F31/F32/F33 record `POSTGRESQL_UNAVAILABLE` / `POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED` (`CODE_CHANGE=0`, all F30-RT skipped), yet **F04B, F05 and F12 already executed DATABASE-REAL-01…13 PASS against real Neon**, and **F34 re-certified durability (A-DURABLE-CERTIFIED)**. These are not mutually exclusive: the BLOCKED phases ran in a credential-less sandbox and correctly refused to install/fabricate; the PROVEN phases had an authorized/available connection (F04B/F12 injected a transient credential read **read-only** from the legacy `OS2/OS2/.env`; F34 used a human-authorized input). Net fact for the map: **PgDataStore durability is RUNTIME-PROVEN** (F34, corroborated by F04B/F12), and this phase must not let the F30→F33 "BLOCKED" wording erase that, nor let the PROVEN wording erase that the durability was **not** reproducibly available on demand in every environment.

---

## 5. FOUNDATION history (reconstructed from code + phase JSONs + reports)

Legend per row: objective → deliverables/verdict → evidence → regression (tests/suites/pass/fail/skipped).

- **F01 — Bootstrap (implicit; no report, no JSON).** Repo skeleton, base `@kelyos/*` packages, contracts AIRequest/TaskClass/DataClass, **ResourceGovernor as sole AI door**, single gateway frontier, NO-LLM-FIRST, ZERO-MODEL-AT-BOOT. Baseline "F01/F02 = 72".
- **F02 — Data Plane + Tool Plane + Aria forensic.** `packages/data` (DataStore 7 tables tenant-gated, RunRegistry 7 states STOP≠CANCEL, EventStore append-only 13 types, ApprovalStore TTL→DENY), `packages/tools` (ToolDefinition/ToolRegistry/ToolExecutor/7 builtin tools + fail-closed `safeEvaluate`), migration `0001_foundation`, `sanitizeForLog`. Guards `14a–14g`. Report only, **no JSON**.
- **F03 — Real PostgreSQL Data Plane + deterministic vertical slice (NO LLM).** `DataStorePort` (`MaybePromise`), `postgres/{config,pool,migrate,repositories,pg-store,index}`, `connectDataPlane`, migration `0002_runtime_persistence`, `vertical-slice.ts`. Guard `14h` (pg driver → pool.ts only). `106/21/100/0/6`; NO-LLM PROVEN.
- **F04 — Postgres gate hardening (NO LLM).** `probe-postgres.mjs`, DATABASE-REAL-01…12 authored, pool transaction/rollback/withTenant, `describeDatabaseTarget` redaction. G7/G8 **BLOCKED** (no server). `126/25/114/0/12`.
- **F04B — Neon activation, G7/G8 closure.** Real Neon used; DATABASE-REAL-01…12 **PASS**; fixed DEF-01 (0001 PK-expression → unique index), DEF-02 (approval event FK 23503). Credential injected transiently from legacy `.env` (read-only). NO-LLM PROVEN.
- **F05 — Application Execution Core.** NO-LLM PROVEN; idempotency durable (Neon DATABASE-REAL-13); migration `0003_application_idempotency`.
- **F06 — Tool Plane + deterministic Operator.** `operator.ts` `ToolPlaneOperator` sole door; risk engine `classifyRisk` L0–L4; tool discovery (list/get/schema). Guards `14j/14k/14l`. `179/30/166/0/13`.
- **F07 — AI Demand & Resource Governor.** `classifier.ts`, `lifecycle.ts`, `reservation.ts` `ModelReservationLedger`, `ai-engine.ts` `evaluateAiDemand`; migration `0004_ai_demand_events` (+9 `ai.*`); guards `14m/14n`. maxConcurrency=1, maxLoadedModels=1. `215/37/202/0/13`.
- **F08 — Model lifecycle + controlled local inference.** `inference-engine.ts` `runControlledInference`; `POST /api/ai/infer`, `GET /api/ai/models`; migration `0005_ai_inference_events`; guard `14o`. Real inference **BLOCKED** (0 model). `242/43/229/0/13`.
- **F09 — Real local provider (Ollama).** `providers/ollama.ts` `OllamaProvider` (real HTTP behind the single gateway frontier); guard `14p` SINGLE-OLLAMA-BOUNDARY. Real inference **BLOCKED** (0 model installed). `267/48/254/0/13`; guards 16.
- **F10 — Deterministic multi-step orchestration.** `orchestration.ts` `runOrchestration`, `data-reference.ts`; migration `0006_orchestration_events`; guard `14q` (NO-LLM, operator-only, STOP≠CANCEL). `316/63/303/0/13`; PG **BLOCKED**.
- **F11 — Runtime validation & local-inference gate (consolidation).** Guards `14r` (exactly one orchestration + one inference runtime; routes carry no SQL/pg). STOP/CANCEL integration (F11-05a/b/c). `332/71/319/0/13`.
- **F12 — Durable persistence & tenant isolation gate (real Neon).** DATABASE-REAL-01…13 + F12-C/D/E/TENANT; ExecutionProof fully reconstructible from PG rows; fixed FK 23503 (ensureTenant early). Guards 18. `337/73/320/0/17` canonical, `57/57` with DB.
- **F13 — Resource & Model Governor (SPEC).** Forensic spec `FOUNDATION-13-RESOURCE-MODEL-GOVERNOR.md` + JSON; verdict **B / spec-ready**.
- **F14 — Governor CODE (phases 0–6; spec truncated past 6).** `config.ts` (VRAM caps single source), `context-budget.ts`, `admission.ts` `decideAdmission` (pure, **not** yet on live path), registry cost field + example models. `365/93/348/0/17`.
- **F15 — Live Resource Governor integration.** `decideAdmission` becomes the single admission policy; `governor.decide` delegates; verdict mapping ALLOW/DENY/DEFER/FAIL_CLOSED. RUNTIME-PROVEN (stub provider); external provider **CONTRACT-ONLY/NOT_PROVEN**. `385/93/368/0/17`.
- **F16 — Governor CERTIFIED + intelligence contracts.** `intelligence.ts` (KelyosIr/AiResult/Provenance/ValidationResult); guard `14s`; Ollama real **0 models = BLOCKED**. `439/110/422/0/17`.
- **F17 — IR + Validator foundation.** `validator.ts` `validateIr` (single); guard `14t`. `495`.
- **F18 — Context/Knowledge foundation.** `context.ts` (`hashContent` key-sorted sha256, `buildContextSnapshot`, `ContextSnapshot`), `knowledge.ts`; guard `14u`. `536`.
- **F19 — Document engine (PDF).** `contracts/document.ts` + `core/document.ts` `extractDocument` (`node:zlib`, zero new dep); guard `14v`. `591`.
- **F20 — Vision/Design engine.** `design.ts` `normalizeVisualAnalysis`/`DesignIr` (`Omit<KelyosIr>`); guard `14w`. `669`.
- **F21 — Graph/Diagram engine.** `graph.ts` `normalizeGraph`/`GraphIr` (per-kind cycle policy); guard `14x`. `725`.
- **F22 — Artifact/Figma engine (contract).** `artifact.ts` `buildArtifact`/`ARTIFACT_TYPES` (FIGMA/MERMAID as discriminants); guard `14y`. `765`; renderer/adapter declared-not-implemented.
- **F23 — Renderer/Adapter (contract).** `renderer.ts` `RenderedArtifact`/`renderArtifact` (deterministic descriptor only); guard `14z`. `814`; **Figma NOT_IMPLEMENTED**.
- **F24 — Voice foundation (contract).** `voice.ts` (VoiceInput→Transcription→Response→Synthesis); guard `14aa`. `867`; **STT/TTS NOT_PROVEN**.
- **F25 — Business domain (contract).** `business.ts` (Party/Item/CommercialDocument/ProductionOrder/WorkItem); guard `14ab`. `926`; CRM/ERP/Production runtime **NOT_PROVEN**.
- **F26 — Full Development Loop (contract compositor).** `loop.ts` `runDevelopmentLoop` (`nature = CONTRACT_EXECUTED`, `realInferenceProven: false`); guard `14ac`. `979`.
- **F27 — Governed loop runtime bridge.** `development-loop.ts` `runGovernedDevelopmentLoop` (the single sanctioned consumer, maps ContextSnapshot→AIRequest.context via `snapshotToAiContext`); guard `14ad`; real-world loop **BLOCKED**. `1023`.
- **F28 — Local model certification.** real governed **qwen3:1.7b** inference **RUNTIME-PROVEN** on Quadro P2000; only source change was `registry.ts`; comment-stripping pitfall documented. `1043`.
- **F29 — Durable read-back verifier.** `execution-persistence.ts` `verifyDurableExecution` (read-only, fail-closed); guard `14ae`; PG **BLOCKED** (no server that run). `1066/502/1044/0/22`.
- **F30 / F30R — PG infrastructure certification & replay.** `CODE_CHANGE=0`, `POSTGRESQL_UNAVAILABLE`; F30-RT-01…20 honestly BLOCKED. `1088/506/1046/0/42`.
- **F31 — PG enablement & environment binding.** Case **C** `POSTGRESQL_INFRASTRUCTURE_NOT_AUTHORIZED` (no docker/psql/ports; no dotenv/env-loader/config authority introduced); `F31-04/06` BLOCKED.
- **F32 / F33 — PG activation gates.** Case **C** BLOCKED. `1106/507/1061/0/45`.
- **F34 — Authorized Neon durable certification.** verdict **A-DURABLE-CERTIFIED** (write/commit/fresh-connection read-back/ExecutionProof/RLS tenant isolation/idempotency/fail-closed all **PASS**; F30-RT 22/22 + F29-RT 6/6 green on real PG). **Disclosed finding:** an ambient `DATABASE_URL` turned ~9 older e2e suites red (environment-caused false negatives).
- **F35 — E2E environment isolation.** `tests/helpers/e2e-env.mjs::deterministicEnv()` pins 9 e2e suites to memory (test-only boot isolation, production unchanged); full suite `1113/1113/0` under activation, default `1113/507/1068/0/45`; guards 31/31.
- **F36 — HUD / Control Surface foundation.** `services/api/public/{index.html,hud.css,state.js,hud.js}`; new read-only `GET /api/hud`; guards `14ac/F26-45/F27-33` respected via the `developmentLoopStages()` bridge (server.ts holds 0 guarded loop tokens). verdict **A**; `1127/509/1082/0/45`.
- **F37 — Design System bridge & HUD visual reconstruction.** `design-system.css` extracted **read-only** from legacy `OS2/OS2/css/kelyos.css` `:root` tokens (`.kelyos-*`); OS2 env SHA256 unchanged before/after. verdict **A-COMPLETE / VISUAL-PENDING-HUMAN**; `1141/511/1096/0/45`.
- **F38 — Main Experience / Home surface.** `home.html/home.css/home.js`; routes `/`,`/home` → Home (immersive orb+clock); `/hud`,`/control` remain the control surface. verdict **A-COMPLETE / HOME RUNTIME-PROVEN / VISUAL VALIDATED** (screenshot captured & inspected); `1157/513/1112/0/45`.

---

## 6. Functional cartography (per domain, with status)

### Core
`KelyosRuntime` (`packages/runtime/src/index.ts`) composes the Governor + Gateway. Routing (`packages/routing`) is a pure intent router (guard `14b` forbids gateway/governor/provider imports). All RUNTIME-PROVEN.

### Governance (`packages/governor`)
- **Governor** (`governor.ts`) = sole resource/admission door; `decide` delegates local admission to `decideAdmission` (F15). **ADMIT/DEFER/DENY/FAIL_CLOSED**. Single-slot, swap-exclusif, queue-max 20, VRAM caps single-source (`config.ts`). **RUNTIME-PROVEN**.
- **Admission** (`admission.ts`), **Classifier** (`classifier.ts`, capability→demand level, deny reasons), **Risk** (tool-plane `classifyRisk` L0–L4, deterministic), **Permissions** (`permissionResolver` seam; strict only when injected), **Fail-closed** everywhere. **PROVEN**.

### AI
- **Gateway** (`gateway.ts`) is the **single network frontier**; only `gateway.ts` + `providers/ollama.ts` may touch Ollama (guards `14n`/`14p`). `calls` increments only on authorized `provider.infer`. **RUNTIME-PROVEN**.
- **Ollama provider** (`providers/ollama.ts`) — real HTTP adapter, status-first `load` (never pulls), `keep_alive` semantics, error taxonomy, URL validation fail-closed. Policy-free (no Governor logic). **PROVEN**.
- **Model Registry / Lifecycle** (`registry.ts`, `lifecycle.ts`) — certification vs availability separated; `qwen3:1.7b` **RUNTIME-PROVEN**; llama3.1:8b `EXTERNAL_ONLY`.
- **Reservation Ledger** (`reservation.ts`) — one instance shared by demand + inference planes (guard `14o` asserts exactly one). **RUNTIME-PROVEN**.
- **AI Demand** (`ai-engine.ts` `evaluateAiDemand`) — deterministic, `aiGateway: NOT_CALLED`. **PROVEN**.

### Execution (`packages/tools`, `services/api`)
ToolRegistry (single authority for definitions) → ToolExecutor → **ToolPlaneOperator** (the sole execution door; guards `14j`/`14k`) → RunRegistry → EventStore (append-only) → ExecutionProof (derived only from persisted run+events; `null` if unreadable). STOP≠CANCEL. Idempotency `reserveIdempotency`. **RUNTIME-PROVEN (incl. reconstruction on real PG, F12).**

### Persistence (`packages/data`)
`DataStorePort` (single port) with two interchangeable backends — in-memory `DataStore` and real `PgDataStore`. `PostgresPool.withTenant` sets `app.tenant_id`; every route goes through the port (no SQL in routes, guard `14r`). `connectDataPlane` opens a **new** pool per call (fresh independent connection). `verifyDurableExecution` is the read-only read-back node (guard `14ae`). Migrations 0001–0006. RLS + parameterized tenant gate. **RUNTIME-PROVEN** (F04B/F12/F34). Caveat: the Neon service role owns tables, so engine-level RLS filtering is bypassed; isolation is guaranteed by the parameterized tenant gate (defense-in-depth), documented honestly.

### IR family (all in `packages/contracts`, pure, I/O-free, additive over a single root)
| IR | file | phase | validator | renderer/adapter | persistence | status |
|---|---|---|---|---|---|---|
| KelyosIr root | `intelligence.ts` | F16 | `validateKelyosIr` | — | none | CONTRACT-PROVEN |
| validateIr | `validator.ts` | F17 | `validateIr` (single) | — | none | CONTRACT-PROVEN |
| Context/Knowledge | `context.ts`,`knowledge.ts` | F18 | `buildContextSnapshot`/`hashContent` | — | none | CONTRACT-PROVEN |
| Document | `document.ts` + `core/document.ts` | F19 | `validateDocumentIr`/`extractDocument` | PDF bytes | none | PARTIAL (unwired) |
| Design | `design.ts` | F20 | `validateDesignIr`/`normalizeVisualAnalysis` | none | none | PARTIAL |
| Graph | `graph.ts` | F21 | `validateGraphIr`/`normalizeGraph` | none | none | PARTIAL |
| Artifact | `artifact.ts` | F22 | `validateArtifact`/`buildArtifact` | none | none | PARTIAL |
| RenderedArtifact | `renderer.ts` | F23 | `validateRenderedArtifact`/`renderArtifact` | descriptor only | none | PARTIAL |
| Voice | `voice.ts` | F24 | validateVoice* | none | none | CONTRACT-ONLY |
| Business | `business.ts` | F25 | validateBusiness* | none | none | CONTRACT-ONLY |
| Development Loop | `loop.ts` | F26/F27 | `runDevelopmentLoop` compositor | via bridge | none | CONTRACT-EXECUTED |

There is **no** `ProjectIR`, **no** `DataIR`, **no** IR-persistence plane. Every domain plane composes the single F16 root + F17 `validateIr` + F18 `hashContent` (guards `14s`–`14ae`), so IR authority is genuinely single.

### Design / UI
Served from `services/api/public/` via an exact-path allowlist (traversal refused; 404 off-allowlist). See §8.

### Vision / Documents-Knowledge / Graph / Figma / Artifact / Voice / Agents / CRM-ERP-Production
Contracts and pure validators exist (above). **Runtime** for Vision providers, Figma import/adapters, Voice STT/TTS, autonomous agents, CRM/ERP/Production workflows and Knowledge/RAG is **NOT_IMPLEMENTED**. `GET /api/hud` buckets each of these honestly (`CONTRACT-ONLY` or `NOT_IMPLEMENTED`).

---

## 7. Architecture diagrams

### 7.1 CURRENT architecture (only components that really exist)

```mermaid
graph TD
  subgraph UI["UI (vanilla static, served by API on 4101, read-model only)"]
    HOME["/ and /home -> home.html (F38 Home)"]
    CTRL["/hud, /control -> index.html (F36/F37 HUD/Control)"]
    DS["design-system.css (tokens extracted read-only from legacy kelyos.css)"]
    STATE["state.js buildHomeViewModel / homeVisualState"]
  end

  subgraph API["services/api (raw node:http, single server, zeroModelAtBoot)"]
    SRV["server.ts routes + GET /api/hud read model"]
    INF["inference-engine.ts runControlledInference (single)"]
    ORCH["orchestration.ts runOrchestration (single)"]
    APP["application-engine.ts"]
    AIE["ai-engine.ts evaluateAiDemand"]
    LOOP["development-loop.ts (F27 governed bridge: single loop/context consumer)"]
    EXEC["execution-persistence.ts verifyDurableExecution (read-only)"]
  end

  subgraph GOV["Governor (single AI authority)"]
    REG["ResourceGovernor decide -> decideAdmission"]
    CLS["classifier"]
    RES["ModelReservationLedger (one, shared)"]
    LIFE["lifecycle"]
    GW["AIGateway (single network frontier)"]
    OLL["providers/ollama.ts (real HTTP)"]
  end

  subgraph TOOLS["Tool plane"]
    TOP["ToolPlaneOperator (sole door)"]
    TREG["ToolRegistry"]
    TEX["ToolExecutor"]
  end

  subgraph DATA["Data plane"]
    PORT["DataStorePort (single)"]
    MEM["in-memory DataStore"]
    PG["PgDataStore"]
    RUN["RunRegistry"]
    EV["EventStore (append-only)"]
    AP["ApprovalStore"]
    POOL["postgres/pool.ts (sole pg driver)"]
  end

  subgraph CONTRACTS["Contracts / IR (pure, in @kelyos/contracts)"]
    IR["KelyosIr root + validateIr + hashContent + Provenance"]
    DOC["Document/Design/Graph/Artifact/Renderer/Voice/Business/Loop"]
  end

  OLLAMA[("Ollama @ localhost:11434, qwen3:1.7b CERTIFIED")]
  POSTGRES[("Neon PostgreSQL, migrations 0001-0006, RLS")]

  HOME --> SRV
  CTRL --> SRV
  HOME -.uses.-> STATE
  CTRL -.uses.-> STATE
  DS -.styles.-> HOME
  DS -.styles.-> CTRL
  SRV --> INF
  SRV --> ORCH
  SRV --> APP
  SRV --> AIE
  SRV --> LOOP
  LOOP --> INF
  LOOP --> CONTRACTS
  INF --> REG
  AIE --> REG
  REG --> CLS
  REG --> RES
  REG --> LIFE
  RES --> GW
  GW --> OLL
  OLL --> OLLAMA
  ORCH --> TOP
  APP --> TOP
  TOP --> TREG
  TOP --> TEX
  INF --> RUN
  ORCH --> RUN
  RUN --> PORT
  EV --> PORT
  AP --> PORT
  PORT --> MEM
  PORT --> PG
  PG --> POOL
  POOL --> POSTGRES
  SRV --> EXEC
  EXEC --> PORT
  CONTRACTS --> DOC
  IR --> DOC
```

### 7.2 TARGET architecture (documented roadmap) — FUTURE / NOT_IMPLEMENTED clearly marked

```mermaid
graph TD
  TARGET_UI["Vite/React/TS UI @ port 4150 (roadmap §16)"]:::future
  WEB["Web server 4150"]:::future
  API["Kelyos API @ 4101 (built)"]:::built
  GOV["Governor/Gateway/Registry/Reservation (built)"]:::built
  OLL["Ollama provider (built, qwen3:1.7b proven)"]:::built
  DATA["DataStorePort/PgDataStore/RLS (built, durable proven)"]:::built
  IR["IR root + validators (built, contract-only)"]:::built

  RAG["Knowledge / RAG / embeddings runtime"]:::future
  VISION["Vision provider runtime"]:::future
  STT["STT @ 4104"]:::future
  TTS["TTS @ 4102"]:::future
  FIGMA["Figma import + real adapters"]:::future
  RENDER["Real Document/Design/Graph renderers"]:::future
  CRM["CRM/ERP/Production workflows"]:::future
  AGENTS["Autonomous agents / multi-agent"]:::future
  LOOPRT["Development-loop real-world runtime"]:::future
  EXT["External/cloud AI provider"]:::future

  API --> GOV --> OLL
  API --> DATA
  IR --> API
  TARGET_UI --> WEB --> API
  API -.planned.-> RAG
  API -.planned.-> VISION
  API -.planned.-> STT
  API -.planned.-> TTS
  API -.planned.-> FIGMA
  IR -.planned.-> RENDER
  API -.planned.-> CRM
  API -.planned.-> AGENTS
  API -.planned.-> LOOPRT
  GOV -.planned.-> EXT

  classDef built fill:#0f3,stroke:#072,color:#000;
  classDef future fill:#f00,stroke:#900,color:#fff,stroke-dasharray: 5 5;
```

The two diagrams are kept separate: **7.1 lists only components that exist**; **7.2 marks everything else as FUTURE/NOT_IMPLEMENTED**.

---

## 8. UI — real state (§11)

| Surface | Routes | Files | Backend | Data | Real state | Proof |
|---|---|---|---|---|---|---|
| **Home** | `/`, `/home` | `home.html`,`home.css`,`home.js` + `state.js`,`design-system.css` | `GET /api/hud` | governor/ai/data/loop read model | orb + real clock + honest state buckets | **RUNTIME-PROVEN** (F38, screenshot captured & inspected) |
| **HUD / Control** | `/hud`, `/hud/`, `/control` | `index.html`,`hud.css`,`hud.js`,`state.js` | `GET /api/hud` | radial orbs of capabilities | token-reconstructed visual (F37) | **RUNTIME-PROVEN** (served); human visual sign-off **PENDING** in F37, satisfied in F38 |
| **Read model** | `GET /api/hud` | `server.ts hudSnapshot()` | derived from authorities | 12-value capability taxonomy | `authorityNote = "READ MODEL ONLY"` | PROVEN |

Honesty invariants held by the UI: memory → `persistence = NOT_PROVEN`; model discovered-but-not-resident → `ai = READY`; contract-only planes shown as `CONTRACT-ONLY`; CRM/ERP/Production shown as inert `NOT_IMPLEMENTED` tiles; state never encoded by colour alone; reduced-motion honoured; static serving is an exact-path allowlist (traversal refused). The UI is **not** a business/state authority and never upgrades a proof. `HOME_LISTENING`/`HOME_SPEAKING` are never auto-fired (no real mic/audio → `audio_reactivity = CONTRACT-ONLY`).

---

## 9. Single-authority audit (§9)

| Authority | Location | Consumers | Duplicate? | Bypass? | Status |
|---|---|---|---|---|---|
| Governor | `governor.ts` (decide→decideAdmission F15) | ai-engine, inference-engine, gateway | none (`14l`) | none (`14m`,`14o`) | **PROVEN** |
| AI Gateway | `gateway.ts` (single frontier) | governor/runtime; provider | none | none (`14n` only gateway+ollama fetch) | **RUNTIME-PROVEN** |
| Model Reservation Ledger | `reservation.ts` | demand + inference (shared instance) | none (`14o` asserts exactly one `new ModelReservationLedger`) | none | **PROVEN** |
| ToolRegistry / Operator / Executor | `tools/{registry,operator,executor}.ts` | orchestration, application | none (`14j`/`14k`/`14l`) | operator is the sole door; executor never reached directly | **PROVEN** |
| EventStore / RunRegistry / ApprovalStore / DataStore | `packages/data/*` | all engines + routes | none (`14l`,`14r`) | no raw SQL / no pg in routes (`14r`,`14h`) | **PROVEN** |
| Orchestration runtime | `orchestration.ts` `runOrchestration` | server route | exactly one (`14r`) | no-LLM (`14q`) | **PROVEN** |
| IR authority | `intelligence.ts` root + `validator.ts` `validateIr` | all domain planes | no second root/validator (`14s`–`14ae`) | domain planes import, never redeclare | **PROVEN** |
| Hash authority | `context.ts` `hashContent` | design/graph/artifact/renderer/voice/business/loop | no second hash (`14y`/`14ab`/`14ac`) | — | **PROVEN** |
| Provenance authority | `intelligence.ts` `makeProvenance`/`validateProvenance` | voice/business/loop | no second | — | **PROVEN** |
| Durable read-back verifier | `execution-persistence.ts` `verifyDurableExecution` | server | strictly read-only (`14ae`) | no write/decision surface | **PROVEN** |

**Network frontier:** `fetch` appears only in `gateway.ts` + `providers/ollama.ts` (guards `14n`/`14p`). **pg driver:** only in `postgres/pool.ts` (guard `14h`). **Loop/context plane:** exactly one runtime consumer `development-loop.ts` (guards `14ac`/`14ad`); `server.ts` reaches loop stages only through the `developmentLoopStages()` bridge and contains **zero** guarded loop tokens. **Bypass:** none detected. The 31 architecture guards (`14a`→`14ae`) are the enforcement mechanism and are green (`31/31/0`).

---

## 10. Test / proof matrix (§10)

| Capacité | Test contractuel | Test runtime | Infrastructure réelle | Preuve durable | Statut |
|---|---|---|---|---|---|
| AI governance (Governor/Admission) | yes (F14/F15 unit) | yes (F15 P4-P7) | Ollama | n/a | **RUNTIME-PROVEN** |
| Single gateway frontier | yes (guards 14n/14p) | yes | — | n/a | **PROVEN** |
| Ollama provider | yes (F09 18 unit, injected transport) | yes (F09 OLLAMA-REAL auto-gate) | reachable, 0 model then → BLOCKED; qwen3:1.7b later installed | n/a | **RUNTIME-PROVEN (F28)** |
| Real inference qwen3:1.7b | — | F28-RT on P2000 | real Ollama | n/a | **RUNTIME-PROVEN** |
| PostgreSQL | yes (F03 contract 21) | DATABASE-REAL-01…13 | **real Neon** (F04B/F12/F34) | write+commit+fresh read-back | **RUNTIME-PROVEN** |
| Commit / fresh connection | F29 unit | F12/F34 | Neon | yes | **RUNTIME-PROVEN** |
| Read-back (`verifyDurableExecution`) | F29 unit (16 tests, all fail-closed causes) | F34-RT 6/6 | Neon | yes | **RUNTIME-PROVEN** |
| ExecutionProof reconstruction | F12/F29 | F12-E / F34 | Neon | yes | **RUNTIME-PROVEN** |
| RLS / tenant isolation | F03/F04 contract | F12-TENANT / F34-RT | Neon (owner role → parameterized tenant gate guarantees; engine RLS caveat documented) | yes | **PROVEN / PARTIAL (RLS engine caveat)** |
| Idempotency | F03/F05 contract | F12 / F34-RT-18 | Neon (one physical run) | yes | **RUNTIME-PROVEN** |
| STOP / CANCEL | F11 integration 3/3 | F11-05a/b/c | memory | — | **PROVEN** |
| IR / validators | F16/F17/F18 unit | n/a | n/a | n/a | **CONTRACT-PROVEN** |
| Document/Design/Graph/Artifact/Renderer | F19–F23 unit | none wired | none | none | **PARTIAL (contract-only, un-wired by guards)** |
| Voice | F24 unit | none | none | none | **NOT_PROVEN (STT/TTS NOT_IMPLEMENTED)** |
| Business (CRM/ERP/Prod) | F25 unit | none | none | none | **NOT_IMPLEMENTED** |
| Development loop | F26/F27 unit | bridge wired; real-world BLOCKED | none | none | **CONTRACT-EXECUTED** |
| UI runtime (HUD/Home served) | F36/F37/F38 e2e | served + a11y/DOM measured | — | — | **RUNTIME-PROVEN (served)** |
| Home | F38 unit+e2e 16 | real server screenshot inspected | — | — | **RUNTIME-PROVEN** |
| Accessibility (keyboard, not-colour-only, text equiv) | F36/F37/F38 e2e | measured (real key input, a11y snapshot) | — | — | **PROVEN** |
| Reduced motion | F36/F37/F38 (CSS+JS matchMedia+toggle) | verified | — | — | **PROVEN** |

**F39 re-measured (BEFORE, memory backend, `DATABASE_URL` emptied):** `tests 1157 / suites 513 / pass 1112 / fail 0 / skipped 45 / todo 0`; architecture guards `31/31/0`; `tsc -b --force` EXIT 0; `OS2/.env` SHA256 = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` (unchanged). The 45 skips are the honest `DATABASE-REAL` / F12 / F29-RT / F30-RT infrastructure blocks that self-skip without a live server — **never** promoted to PASS.

---

## 11. Qoder Skills inventory (READ-ONLY) (§12)

Inspected `OS2/OS2/.agent/skills` in read-only mode. **Nothing was copied, created, deleted or modified. No `.qoder/skills` was created.**

- **Count:** 430 top-level skill directories, **430/430 contain a `SKILL.md`** at depth 1.
- **Composition:** a generic library (e.g. `design-system`, `frontend-design-direction`, `liquid-glass-design`, `ui-ux-designer`, `browser-qa`, `accessibility`, `verification-loop`, `architecture-decision-records`, `agent-architecture-audit`, `api-design`, `e2e-testing`, `database-migrations`, plus many language/stack skills) **and a 100-member `kelyos-*` family** (all 21-line stubs).
- **Frontmatter conformity:**
  - Generic skills use Qoder-compatible `--- name / description / metadata ---` (e.g. `design-system` has `name`, `description`, `metadata.origin`). **Directly portable.**
  - `kelyos-*` stubs use `name / description / version / author / tags / category`. `name`+`description` are present and valid; the extra keys are non-standard but harmless. **Format-compliant, content not.**

**Migration assessment (future only):**

| Group | Present? | Format | Content portability | Action needed before real use |
|---|---|---|---|---|
| 22 spec-named KelyOS-critical skills | **all present** (kelyos-code-read/propose/apply/front-ui/a11y-wcag/figma-import/vocal-stt-tts/vocal-bargein/orchestration/db-migrate/security-owasp/test-unit/run-e2e + design-system/liquid-glass-design/frontend-design-direction/ui-ux-designer/browser-qa/accessibility/verification-loop/architecture-decision-records/agent-architecture-audit) | valid frontmatter | generic ones high; `kelyos-*` low | rewrite bodies |
| `kelyos-*` 100-stub family | present | valid, terse | **low** | **bodies are legacy-coupled** — reference `js/30-engine.js`, `database/schema.sql`, `SPEC_AUTOCODE.md`, "Neon FS", "Hermes→SOC allow", tool `code_read` — none of which exist in vNext. They document OS2/OS2 legacy operations, not vNext. |
| Stack/language skills (Angular/Django/Golang/…) | present | valid | n/a to vNext | out of scope |

Verdict: format conversion to Qoder is trivial (frontmatter already parses), but **semantic migration of the `kelyos-*` family requires rewriting every body against the real vNext authorities/paths** (Governor/Gateway/DataStorePort/guards/`/api/hud`, not `js/30-engine.js`). The generic design/a11y/QA/ADR/audit skills are the highest-value immediate candidates. No migration was performed in this phase.

---

## 12. Gaps (§13) — VISION → ROADMAP → CODE → TESTS → PREUVE → PRODUIT

| # | Gap | Severity |
|---|---|---|
| G1 | **No product-level vertical feature** — every business capability (CRM/ERP/Production/Voice/Vision/Knowledge/Figma) is contract-only or not implemented; nothing a user can actually *do* end-to-end beyond an honest status HUD. | **CRITICAL** |
| G2 | **UI stack divergence** — roadmap mandates Vite/React @ 4150; shipped vanilla static @ 4101. No component framework, no router, no DOM test harness. | **HIGH** |
| G3 | **IR planes are not wired to any runtime/renderer/provider** — Document/Design/Graph/Artifact/Voice/Business exist as pure contracts + validators but no live path (by design, enforced by guards). | **HIGH** |
| G4 | **No Knowledge/RAG runtime** — embeddings/vector retrieval/`nomic-embed-text` declared but never run. | **HIGH** |
| G5 | **Development loop real-world runtime BLOCKED** — F26/F27 compositor + bridge exist; an actual governed loop producing a real artifact is not demonstrated. | **MEDIUM** |
| G6 | **Voice STT/TTS not implemented** (ports 4104/4102 frozen but unused); audio reactivity is CONTRACT-ONLY. | **MEDIUM** |
| G7 | **Figma import + real adapters NOT_IMPLEMENTED** (only discriminants declared). | **MEDIUM** |
| G8 | **External/cloud provider path is CONTRACT-ONLY** (`EXTERNAL_PROVIDER_NOT_CONFIGURED`); no real external inference. | **LOW** (intentional) |
| G9 | **Durability is environment-dependent** — proven on Neon when authorized, BLOCKED when not; no self-hosted PG in the sandbox. Owner-role RLS bypass caveat. | **MEDIUM** |
| G10 | **Historical roadmap drift** — F27–F38 interleaved domain-contract/UI phases in an order not present in the §20 build plan; F01/F02 partially undocumented (no F01, no F02 JSON). | **LOW** |

---

## 13. Debt & risks (§14)

- **Architectural debt:** low. Single-authority spine is clean and guard-enforced (31 guards). The 9 IR/domain planes are real files with real validators but zero consumers — a growing surface of *proven-contract, un-wired* code that must eventually be wired or consciously pruned.
- **Test debt:** low for the spine (strong). The 45 permanent `DATABASE-REAL`/F30-RT/F29-RT skips mean durability proof is **not** continuously regression-covered in the default (sandbox) lane — it only turns green under an authorized DB (F35 `deterministicEnv()` deliberately isolates the rest).
- **UI debt:** the vanilla static UI cannot express the roadmap's componentized React app; state lives in `state.js` view-models. Reconciling roadmap §16 vs the shipped UI is an open decision, not a defect.
- **Infrastructure debt:** PostgreSQL + Ollama model availability are external preconditions the phases kept tripping over (F04/F29/F30/F31/F32/F33 BLOCKED). Reproducible proof requires an authorized, persistent DB.
- **Documentation debt:** F01 has neither report nor JSON; F02 has a report but no JSON; F30 has F30/F30R plus F32/F33 duplicate activation-gate BLOCKED records — the durability story is spread across contradictory-status phases (§4.2).
- **Legacy coupling:** `design-system.css` tokens were extracted **read-only** from `OS2/OS2/css/kelyos.css` (allowed for F37, but it is a visual-lineage dependency); the `kelyos-*` skills still describe legacy OS2 paths.
- **Duplication risk:** none observed (guards prevent a second Governor/Gateway/Ledger/ToolRegistry/EventStore/DataStore/IR/validator). The **real** duplication risk is the ~38 `kelyos-*` business skills vs. the un-built CRM/ERP contracts — two parallel representations of the same future domain.
- **Bypass risk:** none (single frontier + single pg owner + operator-sole-door + read-only verifier).
- **Product drift risk:** **HIGH** — 38 phases of immaculate foundation/honest HUD can become an end in itself; the vision (a usable AI OS for work: docs, CRM/ERP, voice, agents) still has no runnable vertical feature.

---

## 14. Final cartography (§15)

```text
KELYOS vNext
│
├── CORE
│   ├── Routing (pure intent router)                         PROVEN
│   ├── Runtime (KelyosRuntime composes governor+gateway)     RUNTIME-PROVEN
│   └── API (services/api single node:http server)            RUNTIME-PROVEN
│
├── GOVERNANCE
│   ├── Governor / decideAdmission                           RUNTIME-PROVEN
│   ├── Admission / Classifier / Risk L0-L4                   PROVEN
│   ├── Permissions (resolver seam)                           PARTIAL (needs injection)
│   └── Fail-closed                                           PROVEN
│
├── AI
│   ├── Gateway (single frontier) / OllamaProvider           RUNTIME-PROVEN
│   ├── Model Registry / Lifecycle (qwen3:1.7b)              RUNTIME-PROVEN
│   ├── Reservation Ledger (single slot, swap exclusif)       RUNTIME-PROVEN
│   ├── AI Demand (NOT_CALLED deterministic)                  PROVEN
│   └── External provider                                     CONTRACT-ONLY / NOT_PROVEN
│
├── EXECUTION
│   ├── ToolRegistry / Operator / Executor                    RUNTIME-PROVEN
│   ├── RunRegistry / EventStore / ApprovalStore              RUNTIME-PROVEN
│   ├── ExecutionProof (derived from durable rows)            RUNTIME-PROVEN
│   ├── Orchestration (deterministic, NO-LLM)                 RUNTIME-PROVEN
│   ├── STOP / CANCEL                                         PROVEN
│   └── Idempotency                                           RUNTIME-PROVEN
│
├── DATA
│   ├── DataStorePort (single)                                PROVEN
│   ├── in-memory DataStore                                   PROVEN
│   ├── PgDataStore + RLS + pool                              RUNTIME-PROVEN (F04B/F12/F34)
│   └── verifyDurableExecution (read-only)                    RUNTIME-PROVEN
│
├── IR (pure, contract-only)
│   ├── KelyosIr / validateIr / hashContent / Provenance      CONTRACT-PROVEN
│   ├── Document / Design / Graph / Artifact / Renderer       PARTIAL (un-wired)
│   ├── Voice / Business                                      CONTRACT-ONLY
│   ├── Development Loop (compositor + F27 bridge)            CONTRACT-EXECUTED
│   └── ProjectIR / DataIR / IR-persistence                   NOT_IMPLEMENTED
│
├── DESIGN
│   ├── design-system.css (legacy kelyos.css tokens)          PROVEN (extracted read-only)
│   └── visual_state model (HOME_* buckets)                   PROVEN
│
├── UI
│   ├── HOME (/ and /home, orb+clock)                         RUNTIME-PROVEN (served)
│   ├── HUD (/hud, radial control surface)                    RUNTIME-PROVEN (served)
│   ├── CONTROL (/control -> index.html)                      RUNTIME-PROVEN (served)
│   └── GET /api/hud (read model only)                        PROVEN
│
├── VISION        NOT_IMPLEMENTED (no provider runtime)
├── DOCUMENT      PARTIAL (contract + pure PDF extractor, un-wired)
├── KNOWLEDGE/RAG NOT_IMPLEMENTED (contracts only, no embeddings)
├── GRAPH         PARTIAL (contract normalizer, no renderer)
├── FIGMA         NOT_IMPLEMENTED (discriminant only)
├── ARTIFACT      PARTIAL (contract + descriptor renderer, un-wired)
├── VOICE         NOT_IMPLEMENTED (STT/TTS contracts only)
├── AGENTS        NOT_IMPLEMENTED
├── CRM           NOT_IMPLEMENTED (business contracts only)
├── ERP           NOT_IMPLEMENTED (business contracts only)
└── PRODUCTION    NOT_IMPLEMENTED (business contracts only)
```

---

## 15. Verdict — the 12 questions (§19)

1. **Where is KelyOS vs. the initial project?** It has become a rigorously governed *foundation*: a real, single-authority runtime spine with proven governed AI + durable persistence + honest UI, but not yet the full AI-OS *product* the vision described. The spine matches the roadmap; the product does not yet exist.
2. **What is really built?** Core spine (governor/gateway/ollama/data/tools/orchestration/events/proof), IR/domain contracts + validators, a vanilla Home + HUD/Control read-model UI, 6 migrations, 59 test files / 31 architecture guards.
3. **What is really proven (runtime)?** Governed local inference (qwen3:1.7b), durable PostgreSQL write→commit→fresh read-back→ExecutionProof→RLS-isolation→idempotency→fail-closed, the single-network-frontier, operator-sole-door, and the UI being served/rendered.
4. **What is only contractual?** Every IR/domain plane (Document/Design/Graph/Artifact/Renderer/Voice/Business/Loop) and the external-provider path — pure contracts + validators, no runtime/provider/renderer wiring.
5. **What is missing?** Any runnable vertical product feature; Vision/Voice/Figma runtimes; Knowledge/RAG; CRM/ERP/Production; autonomous agents; the documented React UI.
6. **What was abandoned / reoriented?** The Vite/React @ 4150 UI was effectively reoriented to a vanilla static read-model on 4101 (F36–F38). Knowledge/RAG and external providers were deferred to contracts. Roadmap phase ordering was interleaved (F27–F38 added domain/UI layers between infra gates).
7. **Which F16–F26 roadmap parts are truly done?** As **contracts**: the IR root + validator (F16/F17), context/knowledge (F18), document (F19), design (F20), graph (F21), artifact (F22), renderer (F23), voice (F24), business (F25), loop (F26) — all CONTRACT-PROVEN/EXECUTED and guard-protected. As **runtime features**: none of them (un-wired by design).
8. **Where does F38 sit?** It is the current UI apex (Home surface) of a domain-contract/UI arc (F16→F38) that built *breadth of contracts and an honest status front-end* on top of the already-solid governance spine — it does not add new runtime capability beyond the read-model UI.
9. **Top 5 gaps:** (1) no vertical product feature; (2) UI stack divergence; (3) IR planes unwired; (4) no Knowledge/RAG runtime; (5) dev-loop real-world runtime BLOCKED.
10. **Top 5 next-phase candidates (proposed only, NOT started):** (a) wire ONE IR plane to a real end-to-end vertical slice (e.g. Document→Artifact→a served artifact) to break the "contract-only" wall with the least new authority; (b) reconcile the UI decision — commit to vanilla *or* stand up the React @ 4150 surface per §16; (c) make durability continuously provable (authorized persistent PG in CI, converting the 45 skips to green without weakening); (d) Knowledge/RAG runtime on the certified embedding model; (e) Voice (STT/TTS) runtime behind the frozen ports.
11. **Must the historical roadmap be reordered?** Not re-ordered retroactively (history is factual), but the *forward* plan should be re-sequenced: infra/authorization gates (DB, model) that repeatedly blocked F29–F34 belong ahead of further contract breadth, and the UI-stack decision must be settled before more surface work.
12. **Which phase logically comes next?** Candidate (a): **foundation-first vertical slice** — prove one domain (Document or Knowledge) from IR contract → real artifact output → served in the UI, without introducing a second authority. This is the single change that most reduces the CRITICAL "no product feature" gap while respecting every existing invariant. (Chosen by the architect, not by this phase.)

---

## 16. STOP (§20)

```text
FOUNDATION-39 = COMPLETE
STATUS        = read-only forensic cartography delivered (PROJECT-MAP.md + foundation_39.json)
VERDICT       = governance spine PROVEN / RUNTIME-PROVEN; domain planes CONTRACT-ONLY; product features NOT_IMPLEMENTED
CODE_CHANGE   = 0 (production code untouched; only two documentation artefacts created)
REGRESSION    = BEFORE == AFTER = tests 1157 / suites 513 / pass 1112 / fail 0 / skipped 45 / todo 0; guards 31/31/0; tsc EXIT 0
OS2_MODIFIED  = false
OS2_SECRETS_USED = false   (OS2/.env SHA256 unchanged = C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C)
NEXT_PHASE    = NOT_STARTED
STOP          = TRUE
```

One phase. One cartography. One proof. Then STOP.
