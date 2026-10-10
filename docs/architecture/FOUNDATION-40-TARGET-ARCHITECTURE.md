# FOUNDATION-40 · 2. TARGET-ARCHITECTURE — the product reference architecture

> Goal: the complete target decomposition **without creating a second authority**. Every plane below must be proven to map onto an existing single authority or be declared additive. `CODE_CHANGE = 0`.

## 1. Reference tree (target)

```text
KELYOS
├── Interaction      → UserIntent normaliser (Text/Voice/UI/API)         [Operator seam; no new authority]
├── Operator         → Intent·Planner·Orchestrator·Approval·Execution    [orchestration.ts + ToolPlaneOperator + ApprovalStore]
├── Intelligence     → Context·Knowledge·Memory·Reasoning                [context.ts/knowledge.ts + Governor→Gateway]
├── Project          → Requirements·Planning·Tasks·Decisions·Deliverables[NEW = additive PROJECT irType payload — the ONE new concept]
├── Design           → Vision·Design IR·Figma·Artifacts                  [design.ts/artifact.ts/renderer.ts contracts]
├── Engineering      → Architecture·Code·Database·Tests·Security·QA      [tools builtin + security pkg; code-gen/file-write FUTURE]
├── Business         → CRM·ERP·Pricing·Quotes·Documents                  [business.ts + NEW additive pricing primitives]
├── Communication    → Email·Social·Messaging                            [FUTURE adapters, provider behind Gateway]
├── Skills           → Registry·Selector·Execution                       [NEW registry; executed through ToolPlaneOperator]
├── Agents           → Roles·Policies·Orchestration                      [NEW; orchestrated by Operator, NEVER direct provider]
├── Computer Operator→ Files·Terminal·Browser·Applications               [OS adapter behind ToolPlaneOperator + risk gate]
├── Loops            → Development·QA·Diagnosis·Evolution                [loop.ts + F27 bridge]
└── Governance       → Governor·Gateway·ToolPlaneOperator·Approval·Risk·Proof·Audit·STOP/CANCEL  [ALL EXISTING — the shared floor]
```

## 2. Single-authority reconciliation (the mandatory §20 check)

| Target plane | Backing existing authority (verified) | New authority created? | Duplicate / bypass risk |
|---|---|---|---|
| Interaction | routing (pure intent, guard `14b`) + a UserIntent→Operator call | **No** — normaliser only | Must not call provider/model directly (guard `14n`/`14p` hold) |
| Operator | `orchestration.ts::runOrchestration` (single, `14r`) + `operator.ts::ToolPlaneOperator` (sole door, `14j/k`) | **No** | Planner must delegate execution to the Operator, never re-implement it |
| Intelligence | `context.ts::hashContent/buildContextSnapshot` (`14u`) + Governor→Gateway | **No** | Memory/context reuses `snapshotToAiContext` bridge, no second hash |
| **Project** | composes `KelyosIr` root + `validateIr` + `DataStorePort` | **One additive domain concept**: `PROJECT` irType + payload contract. NOT a second IR root | New guard `14af` (32nd) asserts single Project authority + validates through `validateIr` |
| Design | `design.ts`/`graph.ts`/`artifact.ts`/`renderer.ts` (all compose root+`validateIr`+`hashContent`) | **No** | Renderers wired later must still validate through `validateIr` |
| Engineering | `tools/{registry,executor}` + `security` pkg | **No** | Code-gen/file-write = new *tools* registered in the single ToolRegistry, risk-classified |
| Business | `business.ts` (CommercialDocument etc.) + NEW pricing primitives | **No** — pricing primitives are additive contracts under `business` | Pricing calc is deterministic, no model call |
| Communication | adapters behind Gateway (single frontier) | **No** (FUTURE) | Any external send is EXTERNAL risk ⇒ VALIDATION-required |
| Skills | NEW registry, but skill *execution* only through ToolPlaneOperator | **No** — registry ≠ execution authority | A skill is data+capability description, never a runner |
| Agents | orchestrated by Operator; agent LLM calls go through Governor→Gateway | **No** | Guard forbids agent→provider direct (roadmap §interdictions) |
| Computer Operator | OS adapter behind ToolPlaneOperator + `classifyRisk` | **No** | Sole door preserved; each op typed/permissioned/audited |
| Loops | `loop.ts` compositor + F27 bridge (single consumer, `14ad`) | **No** | New loop kinds reuse the one bridge; no second loop runtime |
| Governance | **all existing** | **No** | This is the shared floor the whole tree stands on |

**Conclusion:** the target tree introduces **exactly one** new domain authority (the additive `PROJECT` IR payload) plus additive *contracts* (pricing, skill registry). It creates **no** second Governor / Gateway / Ledger / ToolExecutor / DataStore / EventStore / RunRegistry / ExecutionProof / IR root / validator. Therefore **no F40-STOP on invariants**.

## 3. How a request flows through the target (one path, one brain)

```text
UserIntent (text|voice|ui|api)
  → Understanding  [governed LLM via Governor→Gateway OR deterministic; NO-LLM-FIRST]
  → Project spec   [PROJECT IR, validateIr, persisted via DataStorePort]
  → Approval gate  [AUTO|PROPOSITION|VALIDATION|DENY policy — deterministic, see APPROVAL-MODEL.md]
  → Planning       [orchestration.ts deterministic steps]
  → Execution      [ToolPlaneOperator sole door → tools/skills/agents/adapters]
  → Artifact       [Document/Design/Graph IR → renderer (FUTURE) → served]
  → Proof          [RunRegistry + EventStore → ExecutionProof, read-only reconstruct]
  → HUD            [GET /api/hud read model — never an authority]
  ↘ STOP ≠ CANCEL available at every gate
```

## 4. Interaction planes (PLAN 1–4 of the mission)

- **PLAN 1 Interaction:** every channel emits the same `UserIntent {intentId, traceId, tenantId, modality, text, sourceHash, ambiguities?}`. Voice/UI are front doors (§3 PROJECT-VISION).
- **PLAN 2 Understanding:** intention/context/objectives/constraints/ambiguity extraction. The LLM *may propose*; **invariants stay deterministic** (fail-closed field checks, `UNKNOWN` sentinels, never a guess).
- **PLAN 3 Project/Product:** one Project authority managing Project/Requirements/Personas/Scope/Milestones/Tasks/Decisions/Approvals/Deliverables/ProjectContext — as `PROJECT` IR payload + rows via DataStorePort. **No competing ProjectIRs.**
- **PLAN 4 Planning/Orchestration:** roadmap/backlog/Gantt/Kanban/dependencies/phases/agents/skills/acceptance-criteria. LLM planning must be **validated before execution** (Approval gate).

## 5. IR family strategy (concretisation without forking the root)

`intelligence.ts` `IR_TYPES` grows **only additively** (`DOCUMENT`,`DESIGN`,`GRAPH` already proved this pattern). F40 recommends, in later phases, the ordered additions:
`PROJECT` (F41) → optionally `PLANNING`, `PRICING` payloads composed from existing `BUSINESS`/`DOCUMENT`. Each validates **through** `validateIr`; each persists **through** `DataStorePort`; each hashes **through** `hashContent`. There is, and stays, one structural core (`validateKelyosIr`) composed by one foundation (`validateIr`).

## 6. Hardware envelope the target must respect (NO-LLM-FIRST)

Quadro P2000 · 5 GB VRAM · MAX_PARALLEL = 1 · MAX_LOADED_MODELS = 1 · on-demand load · Governor mandatory · external fallback only when authorized · non-LLM functions stay deterministic. The Operator must attempt deterministic/routing/tool paths first and reach the LLM only where it adds real value.
