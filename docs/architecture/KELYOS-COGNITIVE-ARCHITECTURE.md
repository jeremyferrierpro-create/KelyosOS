# KELYOS — COGNITIVE ARCHITECTURE FOUNDATION (FOUNDATION-55)

> **Phase nature.** FOUNDATION-55 is the *reconciliation + target-foundation* phase requested by the
> "Cognitive Architecture Foundation" specification. It does **not** re-do the already-completed
> `FOUNDATION-15-REPORT.md` (that report is *Governor live integration* — a different concern; its
> number is historical and is **not** reused or overwritten here). It does **not** implement the
> cognitive capabilities. It maps the requested cognitive vision onto the **actual** code, classifies
> every capability with a proof pointer, defines the **implementation-ready target substrate** as
> composable foundations (not a chatbot), fixes the **interfaces** between them, and produces an
> explicit **gap + dependency sequence**. `CODE_CHANGE_RUNTIME = 0` (see §10 and the report).
>
> **Evidence order** (`.qoder/rules` §3): CODE / TREE / CONFIG / TESTS → FOUNDATION reports → design
> docs. Every claim below is anchored to a real file; anything not provable is `MISSING`, `BLOCKED`,
> `UNKNOWN` or `NOT YET JUSTIFIED` — never upgraded to a proof. ARIA
> (`docs/research/ARIA-STEFANE-DELGADO.md`) is inspiration only; it invents no capability here.

---

## 0. The one question this foundation answers

> *What architecture lets KelyOS understand, remember, reason, use tools, execute, verify and act
> under authorization — without turning the system into an incoherent pile of agents and abstractions,
> and without creating a second authority beside the governed runtime that already exists?*

Answer, in one line: **a cognitive *substrate* that is strictly subordinate to the existing governed
spine** — every cognitive component *proposes / represents / recalls*; only the existing authorities
(Governor, classifier, ApprovalStore, ToolPlaneOperator, ExecutionProof, DataStorePort) *decide /
authorize / execute / prove*. `LLM ≠ authority. Agent ≠ authority. Memory ≠ authority. MCP ≠ authority.
Tool ≠ authority.`

---

## 1. Absolute invariants (non-negotiable, carried from `.qoder/rules`)

1. **One authority per concern; no second authority.** No duplicate/shadow Governor, ApprovalStore,
   Artifact builder, Renderer, ExecutionProof deriver, DataStore, IR root, or AIGateway.
2. **Deterministic logic outranks probabilistic output.** The LLM is never its own validator
   (`intelligence.ts`), never an admission authority (`admission.ts`), never a permission grant.
3. **Fail-closed, no placeholder success, no fake memory / RAG / agents / persistence.**
4. **Additive evolution over rewrite.** New cognition attaches as *consumers* of existing authorities,
   never as parallel ones (the `loop.ts` compositor and vertical slices are the model of this).
5. **Business domains (CRM/ERP/PROJECT/DOCUMENT/Production) stay capabilities built *on* the substrate —
   they are not the cognitive architecture itself.**
6. **No speculative framework** (`AgentFramework`, `SkillFramework`, `CapabilityEngine`,
   `UniversalAIManager`, `UniversalMemoryManager`, `Orchestrator`) without a demonstrated,
   ≥-two-consumer need (the two-consumer rule; the precedent set by F54 and the loop).

---

## 2. Current architecture map (verified against code)

Single-instance authorities, with INPUT → OUTPUT → DEPENDENCIES. Paths are the real shipped source.

| Concern | Authority (single) | File | INPUT → OUTPUT | Depends on |
|---|---|---|---|---|
| Identity / principal | edge identity + principal resolution | `services/api/src/identity.ts`, `principal.ts` | token → `TenantContext`(tenant,actor,scopes) | security |
| Security invariants | tenant/trace mandatory, endpoint allowlist, log redaction, audit hash | `packages/security/src/index.ts` | ctx → assert / sanitized | contracts |
| Demand classification | `classifyAiDemand` (L0–L4, deny-never-guess) | `packages/governor/src/classifier.ts` | `AiDemand` → level/decision | contracts |
| Resource admission | `decideAdmission` (ADMIT/DEFER/DENY/FAIL_CLOSED) | `packages/governor/src/admission.ts` | cfg+model+budget+ctx+slot → verdict | registry, context-budget |
| Governor (state/door) | `ResourceGovernor.decide` delegates to `decideAdmission` | `packages/governor/src/governor.ts` | request → ALLOW/DENY/DEFER/FALLBACK | admission, reservation |
| Reservation ledger | `ModelReservationLedger` (exclusive slot/queue) | `packages/governor/src/reservation.ts` | admit → reserve | registry |
| Model registry | local-fit / forbidden / VRAM gates | `packages/governor/src/registry.ts` | modelId → admissibility | config |
| AI frontier | `AIGateway` (only module allowed to reach model endpoint) | `packages/governor/src/gateway.ts` | `AIRequest` → `GatewayResult` | governor, provider |
| Provider (real IO) | `OllamaProvider` (single `fetch`) | `packages/governor/src/providers/ollama.ts` | request → text/usage (embed/chat/vision/plan) | network |
| Tool plane front door | `ToolPlaneOperator` (discover/validate/execute) | `packages/tools/src/operator.ts` | ctx+toolId+input → `OperatorOutcome` | registry, executor |
| Tool execution | `ToolExecutor` (policy+tenant+schema+permission+approval+idempotency+timeout+run) | `packages/tools/src/executor.ts` | call → run+event | DataStorePort, approvals |
| Tool model | `ToolDefinition` (id/version/schema/risk/capabilities/perms/exec flags) | `packages/tools/src/types.ts` | declarative + `classifyRisk` | — |
| Data plane (port) | `DataStorePort` (runs/events/approvals/executions/idempotency, tenant-gated) | `packages/data/src/port.ts`, `store.ts` | logical ops → rows | — |
| Postgres impl | `PgDataStore` + `PostgresPool` (sole `pg` seam) | `packages/data/src/postgres/*` | env `DATABASE_URL` → real store | `pg`, config |
| Approvals | `ApprovalStore` | `packages/data/src/approvals.ts` | approval rows | DataStorePort |
| Execution proof | `deriveExecutionProof` (reconstruct from persisted run+events) | `services/api/src/execution-spine.ts`, `contracts/index.ts` | store+ctx+runId → `ExecutionProof` | DataStorePort |
| Orchestration | F10 multi-step decision loop, journals `orchestration.observation` on `run_events` | `services/api/src/orchestration.ts`, `migrations/0006` | intent/steps → observations | runtime, events |
| Runtime router | `KelyosRuntime.handleText` → route → L0 deterministic / L2 gateway | `packages/runtime/src/index.ts`, `packages/routing/src` | input+ctx → `KelyosResponse` | router, gateway, governor |
| IR root | `KelyosIr` + `validateIr` (single structural authority) | `contracts/intelligence.ts`, `validator.ts` | candidate IR → validated | — |
| Artifact / render | `buildArtifact` (F22) / `renderArtifact` (F23) | `contracts/artifact.ts`, `renderer.ts` | IR → artifact → rendered | validator |
| Context builder | `buildContextSnapshot` / `ContextPolicy` / `hashContent` | `contracts/context.ts`, `knowledge.ts` | records+policy → `ContextSnapshot` | provenance |
| Server (single) | one `createServer`, authorities injected once | `services/api/src/server.ts` | HTTP → routes → authorities | all above |

**Where a cognitive layer may attach WITHOUT a new authority** (the sanctioned seams):
- *Reasoning/proposal* → produce an `AIRequest`/`AiResult` through `AIGateway` (never a new fetch).
- *Retrieval/selection* → produce a `ContextSnapshot` through `buildContextSnapshot` (never a new store).
- *Action* → propose a `ToolCall` executed only by `ToolPlaneOperator`→`ToolExecutor`.
- *Memory write* → append an event to `run_events` / persist through `DataStorePort` (never a 2nd store).
- *Proof* → reference the `ExecutionProof` from `deriveExecutionProof` (never re-derive elsewhere).

---

## 3. Requested-capability reconciliation (the classification the mission requires)

Legend (`.qoder/rules` §4 + mission §26): `IMPLEMENTED · RUNTIME-PROVEN · CONTRACT-PROVEN ·
PARTIALLY IMPLEMENTED · MISSING · BLOCKED · NOT YET JUSTIFIED`.

| # | Cognitive capability | Real status | Evidence |
|---|---|---|---|
| 1 | **Context** — represent active (user/tenant/project/client/task/artifacts/constraints/goals/tools/history) | **PARTIALLY IMPLEMENTED** — deterministic selection/assembly + snapshot are `IMPLEMENTED/TESTED`; the *runtime cognitive consumer that assembles live project/client/task context* is not wired | `contracts/context.ts` `buildContextSnapshot`; `contracts/knowledge.ts`; loop CONTEXT stage (`loop.ts:311`); HUD `server.ts:731` knowledge = CONTRACT-ONLY |
| 2 | **Observation** — business data / exec events / documents | **RUNTIME-PROVEN** (in-memory) via `run_events` + `deriveExecutionProof` + verticals | `data/events.ts`, `execution-spine.ts`, `document-vertical.ts` |
| 2b | Observation — external (files, repositories, Figma, diagrams, tools) | **MISSING / NOT YET JUSTIFIED** (no fs/net observer outside the single provider frontier) | only `providers/ollama.ts` fetches; guards 14a/14n |
| 3a | **Memory — episodic / execution** (what KelyOS did, referencing proof) | **IMPLEMENTED / RUNTIME-PROVEN** (in-memory); **DURABILITY = BLOCKED** (no `DATABASE_URL`) | `data/runs.ts`,`events.ts`; migrations `0002` runtime persistence, `0004/0005/0006` ai/orchestration events |
| 3b | **Memory — short/medium/long-term cognitive engines** (indexing, decay, invalidation, semantic recall) | **MISSING** — only the *representation* (records/snapshot/provenance) exists; no memory lifecycle engine | `knowledge.ts` "implements NO engine"; `intelligence.ts` |
| 3c | Memory — vector / semantic store | **MISSING** (no pgvector, no index, no embedding runtime engine) | grep: embeddings exist only as `AI_TASKS` + registry entries + `EMBEDDING` IR type |
| 4 | **Knowledge / RAG** — ingestion→chunking→embedding→index→retrieval→rerank→context | **CONTRACT-PROVEN** (source/record/context contracts) ; **pipeline MISSING / NOT YET JUSTIFIED** to implement now | `knowledge.ts` "no parsing/ingestion/embeddings/retrieval/RAG"; HUD `server.ts:731` |
| 5 | **GraphQL** — read-model / context aggregation | **MISSING / NOT YET JUSTIFIED** — deliberately absent; must stay a read surface over authorities, never a DB or write path | STATE-12 "no GraphQL introduced"; ADR-COG-003 |
| 6 | **LLM layer** — model request/response/metadata/provenance/cost; local+remote+specialized | **IMPLEMENTED / RUNTIME-PROVEN** (local Ollama), remote = CONTRACT seam, **NOT PROVEN** | `gateway.ts`, `providers/ollama.ts`, `contracts/intelligence.ts` `AiResult`/`Provenance`, `InferenceUsage` |
| 7 | **Agents** — objective/context/tools/constraints/planning/action/observation/verification/stop | **MISSING** — no `Agent`/`AgentProfile` in runtime (only a declared seam); the F54 verdict names the minimal Agent/AgentProfile contract as the real prerequisite | F54 §5/§11/§30; `loop.ts` is a *compositor*, not an executor |
| 8 | **Orchestration** — coordinate intent→context→plan→propose→authorize→execute→verify→proof | **IMPLEMENTED / RUNTIME-PROVEN** (in-memory), as *coordinator* not truth-source; journals on the single event spine | `orchestration.ts`; `migrations/0006` `orchestration.observation` |
| 9 | **Human authorization** — OBSERVE/PROPOSE/PREPARE/REQUEST_APPROVAL/EXECUTE/VERIFY, classifiable, no agent bypass | **IMPLEMENTED / RUNTIME-PROVEN** — `ApprovalStore` + risk gating + fail-closed; agent bypass architecturally impossible | `data/approvals.ts`, `tools/types.ts` `classifyRisk`, `executor.ts` approval gate |
| 10 | **Tools** — id/name/desc/input+output schema/permissions/risk/exec-mode/provenance/verification | **IMPLEMENTED / RUNTIME-PROVEN** — the `ToolDefinition` already covers nearly every spec field | `tools/types.ts`, `operator.ts`, `executor.ts`, `builtin.ts` |
| 11 | **MCP** — protocol adapter for external tools/context, never governance/identity/persistence/orchestrator | **MISSING (runtime)** — no MCP adapter in vNext; boundary defined here; client-side support exists in the *authoring tool* (Qoder), not the KelyOS runtime | §8 of report; `CallMcpTool` env ≠ KelyOS runtime |
| 12 | **Verification loop** — plan→execute→observe→verify→accept/reject→repair/escalate, proof-backed | **PARTIALLY IMPLEMENTED** — proof derivation + `realInferenceProven=false` discipline exist; a *runtime* verify/repair loop is not a first-class component | `execution-spine.ts`, `loop.ts` OBSERVATION/PROOF stages (contract-level) |
| 13 | **Autonomy loop + stop conditions** | **MISSING / NOT YET JUSTIFIED** — depends on the Agent host (7); stop-condition vocabulary exists in loop (`STOP`/`CANCEL`) but not an autonomous driver | `loop.ts` `LOOP_CONTROL_ACTIONS` |
| 14 | **Observability** — intent/retrieval/model req/resp/tool sel/auth/exec/obs/verif/proof/mem-write/fail/stop | **IMPLEMENTED / RUNTIME-PROVEN** for the governed spine (typed `run_events`, `DecisionRecord`); cognitive-specific events (retrieval/memory-write) not yet emitted | `data/events.ts`, `gateway.ts` `record()`; `security.ts` sanitization |
| 15 | **Security boundaries** — USER→IDENTITY→AUTHZ→AGENT→TOOL→EXTERNAL, no secret leakage/cross-tenant/arbitrary write | **IMPLEMENTED / RUNTIME-PROVEN** | `security/index.ts`, tenant-scoped `DataStorePort`, endpoint allowlist, RLS + `withTenant` |
| 16 | **Persistence** — durable substrate | **IMPLEMENTED** (port + pg impl + migrations) ; **RUNTIME DURABILITY = BLOCKED** (env) | `data/postgres/*`, `migrations/0001–0006` |

**Net reading:** the *governed execution spine* (6,8,9,10,15,16 and episodic memory 3a) is largely real
and proven. The *cognitive front-end* (Context-assembler 1, Memory engines 3b/3c, RAG 4, GraphQL 5,
Agents 7, Autonomy 13, MCP runtime 11, live Verification loop 12) is contracts-and-boundaries or
absent — which is exactly the state a foundation phase is supposed to characterize, not fake.

---

## 4. Target cognitive substrate (composable, subordinate)

The target is the shape the user drew — a **substrate layered under/behind the governed spine**, not a
parallel product. Every downward arrow is a *proposal* that must pass the governed gate on the right.

```
                         CURRENT KelyOS (governed spine — the AUTHORITY)
   Governance · Identity/Authorization · Execution Spine · Proof · Data plane · Cockpit(read-model)
        ▲                                                                     │
        │ decides/authorizes/proves                                           │ reads/state (never authored by cognition)
        │                                                                     ▼
   ┌────────────────────────────  COGNITIVE SUBSTRATE (proposes/recalls)  ─────────────────────┐
   │                                                                                           │
   │   CONTEXT ── MEMORY ── KNOWLEDGE/RAG           (representation + selection + recall)       │
   │        └──────────┬──────────┘                                                             │
   │                   ▼                                                                         │
   │              REASONING  (LLM via AIGateway — never an authority)                             │
   │                   ▼                                                                         │
   │          PLANNING / AGENTS  (Agent/AgentProfile = capability-scoped actor, narrowing-only)  │
   │                   ▼                                                                         │
   │          MCP / TOOLS / APPS  (proposed ToolCall; MCP adapter = transport, not governance)   │
   │                   ▼                                                                         │
   │          GOVERNED EXECUTION ──► VERIFICATION + PROOF ──► MEMORY/CONTEXT UPDATE (referenced) │
   └────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Contract of the layering:** a substrate component may only ever hand a *candidate* to the spine
(an `AIRequest`, a `ContextSnapshot`, a `ToolCall`, a memory *reference to* an `ExecutionProof`). The
spine decides. The substrate never stores a competing truth: memory/knowledge entries **reference
business authorities** (`recordId`/`runId`/`sourceId`/`tenantId` + `Provenance`), never re-author them.

### 4.1 Deterministic vs probabilistic separation (explicit)

| Deterministic & authoritative (governed spine) | Probabilistic & non-authoritative (substrate) |
|---|---|
| `validateIr`/`Validator` (sole VALID/INVALID producer) | model `AiResult.output` (a proposal) |
| `classifyAiDemand` (L0–L4), `decideAdmission` | planner/agent suggestions |
| `ApprovalStore`, `classifyRisk`, tenant/RLS binding | retrieval ranking hints (rerank suggestions) |
| `deriveExecutionProof`, `hashContent`, `canonicalize` | embeddings, summarizations |
| `DataStorePort` writes (single store) | memory *references* (pointers to proven rows) |

Rule: **NO-LLM-FIRST stays.** Deterministic operations never traverse the Governor as an AI call
(`runtime/index.ts` L0 path; E2E-01 `aiGateway=NOT_CALLED`). The probabilistic layer is entered only
for a genuinely model-requiring step, always gated.

---

## 5. Interfaces / contracts required between the layers

These are the **target** seams. Most already exist and must be **reused, not re-declared**. `NEW`
marks a contract a *future* phase may add **only when a ≥2-consumer need is proven** — this phase
defines them here and creates **no** unconsumed `.ts` (per F54 precedent, §10).

- **Context** — REUSE `buildContextSnapshot(policy,sources,records) → ContextSnapshot`
  (`contracts/context.ts`). *Gap:* a runtime provider that **assembles live** project/client/task/tool/
  history into `KnowledgeRecord[]` from business authorities. Target seam:
  `ContextAssembler(tenant, scope) → KnowledgeRecord[]` (a *reader* over `DataStorePort`/verticals).
- **Memory (episodic)** — REUSE `run_events` + `deriveExecutionProof`. Target seam (NEW, only when a
  consumer exists): `ExecutionMemoryEntry { runId, tenantId, traceId, proofRef, ts, scope }` — a
  **reference to** the proof, never a copy (mission §18 "ne pas dupliquer ExecutionProof").
- **Memory (semantic/long-term)** — target seam (NEW, deferred): `MemoryRecord = KnowledgeRecord +
  { kind: STRUCTURED_FACT|SEMANTIC|DOCUMENT|EPISODIC, lifecycle, invalidation, confidence }` all
  carrying `Provenance`. Every entry MUST carry `source`/`owner`/`tenant`/`scope`/`timestamp`/
  `confidence`/`lifecycle` (mission §5). No third data store: it persists through `DataStorePort`.
- **Retrieval / RAG** — target seam (NEW, deferred, contract-only today): an *engine* implementing
  `ingest→normalize→chunk→embed→index→retrieve→rerank` **behind** the `KnowledgeRecord`/`ContextItem`
  vocabulary; output is only ever a `ContextSnapshot` fed to the gateway. The LLM/gateway never ingests
  directly.
- **LLM layer** — REUSE `AIGateway.request(AIRequest, taskClass) → GatewayResult` and `AiResult`/
  `Provenance`/`InferenceUsage`. Extend **additively** for specialized models (vision/voice/reasoning)
  as new `AI_TASKS`/providers **behind the same single frontier** — never a second gateway/fetch.
- **Agents** — target seam (NEW; this is F54's identified real prerequisite): a **capability-scoped
  actor**, `AgentProfile { identity, purpose, capabilityCeiling, toolAccess, riskCeiling }` that
  **composes** existing `AiDemand` + tool `capabilities[]` and can only **narrow** rights (F54 §9/§10).
  No `AgentFramework`. An agent's action = a proposal to Governor/ToolPlane, never a grant.
- **Orchestration** — REUSE F10 loop + `orchestration.observation`. Target: orchestration stays
  *coordinator*; it may **not** bypass identity/authorization/Governor/ToolPlane/Proof (mission §10).
- **Tools / MCP** — REUSE `ToolDefinition`/`ToolPlaneOperator`. MCP target seam (NEW, deferred): an
  **adapter** registered as a `ToolDefinition` whose handler routes through the operator; MCP is a
  transport/access protocol, never governance/identity/persistence/orchestrator (mission §13).
- **Authorization / Execution / Verification / Proof** — REUSE `ApprovalStore`, `ToolExecutor`,
  `deriveExecutionProof`. Target: a *runtime* verification component that consumes proofs + domain
  invariants/tests and can emit REPAIR/ESCALATE as **events**, never declaring success without a proof
  when one is available (mission §21).

---

## 6. Neon MCP and PostgreSQL — findings of this phase (investigation, not connection)

Full evidence in `FOUNDATION-55-REPORT.md`. Summary:

- **Qoder MCP support = PROVEN present.** Two MCP servers are active in this session
  (`browser-use` 16 tools, `genui` 2 tools) via `CallMcpTool`; a user-editable `mcpServers` config
  exists (`…/extension/local/mcp.json`, currently empty). Whether Qoder natively accepts a remote
  **Streamable-HTTP** server entry (vs requiring a stdio bridge) is **UNVERIFIED from inspectable
  evidence** and is a user-UI determination — the agent will not invent a Qoder config.
- **Neon MCP = capability-grounded (public docs).** `https://mcp.neon.tech/mcp` is a hosted
  **Streamable-HTTP** MCP server; local stdio package is **deprecated**; portable path for stdio-only
  clients is `npx -y mcp-remote@latest https://mcp.neon.tech/mcp`. Supports **OAuth or API key**,
  `?readonly=true`, `?projectId=`, `?category=` scoping, and tool categories incl. `schema`,
  `querying` (`inspect_database` diagnostics), `branches`, `projects`. Neon itself says **dev/test
  only, never production, review/authorize every LLM action.**
- **Neon MCP ≠ KelyOS runtime `DATABASE_URL`.** Correct order (§ report): cognitive architecture →
  controlled Postgres/Neon activation → cognitive build. MCP inspection is a *developer* path; the
  KelyOS runtime needs its own pooled/direct connection with proper roles and **secrets out of code**.
- **PostgreSQL runtime = BLOCKED, honestly.** `DATABASE_URL` is **not set**; `pg` driver is installed;
  `node scripts/probe-postgres.mjs` reproducibly prints
  `BLOCKED / DATABASE_NOT_CONFIGURED`. The persistence layer is fully **IMPLEMENTED** (port +
  `PgDataStore` + `PostgresPool` sole `pg` seam + `withTenant` RLS + idempotency + migrations
  `0001–0006`); only *runtime durability* is environmental **BLOCKED** — never relabeled as proven.
  No destructive action, no migration against an unknown DB, no credentials were handled.

---

## 7. Gap map → dependency-ordered build sequence (foundation-by-foundation)

Each step is a *separate, provable* phase. Nothing here auto-starts. `→` = hard prerequisite.

```
G0 (done) governed spine: identity/authz · governor · gateway · tool plane · approval · proof · data plane
    │
    ├─(env only, not cognition) P-A  PostgreSQL runtime durability → set authorized DATABASE_URL + run
    │        probe + test:database → promotes PERSISTENCE/DURABILITY from BLOCKED to RUNTIME-PROVEN.
    │        Prerequisite for durable Memory/RAG, NOT for the contract work below.
    │
    ├─ S1  Context runtime assembler   (reads business authorities → KnowledgeRecord[] → ContextSnapshot)
    │        → gives OBSERVE/CONTEXT a real consumer; testable without any LLM.
    ├─ S2  Episodic-memory read layer  (typed references to run_events + ExecutionProof; no new store)
    │        depends on S1 scope; must not copy proofs.
    ├─ S3  Minimal Agent/AgentProfile contract  (F54's named prerequisite; capability-scoped, narrowing-only)
    │        depends on nothing new; consumed immediately by S4.
    ├─ S4  Governed capability-scoped actor runtime  (a real actor that only proposes AIRequest/ToolCall)
    │        depends on S1+S3; reuses governor/toolplane/approval/proof unchanged.
    ├─ S5  Runtime verification component  (consume proof + invariants/tests → accept/repair/escalate events)
    │        depends on S4 (needs a real action to verify).
    ├─ S6  Autonomy loop + stop conditions  (observe→think→propose→authorize→act→verify→continue/stop)
    │        depends on S4+S5; stop conditions are explicit, never bypass authorization.
    ├─ S7  Knowledge/RAG engine  (ingest→embed→index→retrieve→rerank behind the Knowledge contracts)
    │        depends on S1 + P-A (durable store) + a proven embedding provider path; contract-first.
    ├─ S8  Long-term / semantic memory engines  (lifecycle, invalidation, confidence over MemoryRecord)
    │        depends on S7 + P-A.
    └─ S9  MCP adapter (external tools/context as governed ToolDefinitions) + specific tools (Git/Figma/…)
             depends on S4 (an actor) + S-tool-plane (unchanged); MCP never becomes an authority.

GraphQL: DEFERRED to a point where ≥2 read-model consumers exist (S1→S7 evidence the need); positioned
         only as a read/aggregation surface over authorities (ADR-COG-003). Not on the critical path.
```

**Dependency-ordered "first justified code moves" after validation:** P-A (env), S1, S2, S3. These four
are additive readers/contracts with real consumers and create **zero** new authority. Everything
probabilistic/external (S7–S9) is gated behind durable persistence and a proven actor runtime.

---

## 8. Duplicate-authority prevention (the anti-patterns this foundation forbids)

- **No second data store.** Memory/RAG/knowledge persist through `DataStorePort`; Postgres stays the
  only DB seam (`postgres/pool.ts`). No Redis/Kafka/Vector-DB-as-new-source-of-truth; a vector index
  is a *derived* retrieval aid, disposable, referencing authoritative rows.
- **No second orchestrator.** F10 orchestration is the single coordinator; agents/skills never add a
  parallel plan/loop engine.
- **No second AI frontier.** `AIGateway`/`providers/ollama.ts` is the only model contact; new models
  (vision/voice/reasoning) are providers *behind* it (guards 14a/14n).
- **No second proof / IR / artifact / renderer / governor.** All cognitive outputs validate through
  `validateIr` and prove through `deriveExecutionProof`.
- **No parallel UI/backend.** Cockpit stays read-model (vanilla 4101 per F40 ADR-UI-STACK); cognition
  feeds it read data, never a new authoritative surface.
- **No runtime Skill/Agent framework now.** Agent is introduced (S3/S4) only as a *capability-scoped
  actor contract*, per F54 — not a `AgentFramework`/`SkillEngine`/`UniversalAIManager`.

---

## 9. Testability & proof contract for the substrate (future DoD)

Each future layer is independently testable through the seams in §5, reusing the existing discipline:
`Context` (deterministic snapshot reproducibility — F18 tests), `Memory` (reference-integrity: a memory
entry must resolve to a real run/proof, no dangling/copy), `Retrieval` (retrieval returns only
tenant-scoped `ContextItem`s; never invents), `LLM` (NO-LLM-FIRST + `provider.calls` assertions, as
F15 E2E), `Agent` (capability ceiling: effective set = profile ∩ demand classification, narrowing-only;
escalation attempt ⇒ deny), `Authorization/Execution/Verification/Proof` (the existing E2E spine).
**No fake implementation is ever presented as runtime** — a fixture proves the CONTRACT level only,
mirroring `loop.ts` (`nature = CONTRACT_EXECUTED`, `realInferenceProven = false`).

---

## 10. Scope guard for this phase (what FOUNDATION-55 deliberately did NOT do)

`CODE_CHANGE_RUNTIME = 0`. This phase wrote **only** documentation (this file, `ADR-COGNITIVE.md`,
`FOUNDATION-55-REPORT.md`, `kelyos_vnext_foundation_55.json`). It did **not**: implement agents/autonomy,
a chatbot, RAG, memory engines, GraphQL, Voice/Vision, external tools, a cockpit redesign, a
`SkillDefinition`/`AgentProfile` `.ts` (no consumer yet — F54 precedent), connect Neon, run migrations,
or overwrite any historical report. It did **not** start STATE-15. Each of these has an explicit,
evidence-gated home in §7.

**Final answer to the mission's closing question (§35):** **PARTIAL → foundation-ready.** See the report
verdict for the justification; the substrate is architecturally clear and non-contradictory, but the
cognitive *front-end* is contracts-and-boundaries awaiting the dependency-ordered build of §7.
