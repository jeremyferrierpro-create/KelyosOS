# FOUNDATION-55 · ADR-COGNITIVE — Cognitive Architecture Decision Records

> Six decisions only — the ones genuinely required to fix the cognitive boundary without creating a
> second authority. Written to the repo's `docs/architecture` ADR style (see
> `FOUNDATION-40-ADR-UI-STACK.md`). Each: **Context → Options → Decision → Consequences**.
> `CODE_CHANGE = 0`; these are boundary decisions that bind *future* phases, not features delivered now.
> Rejected alternatives are recorded so no later phase silently reopens them.

---

## ADR-COG-001 — Cognitive architecture boundary (substrate is subordinate, never authoritative)

**Context.** KelyOS already has a governed spine (identity/authz, Governor/classifier, AIGateway,
ToolPlaneOperator, ApprovalStore, `deriveExecutionProof`, `DataStorePort`, F10 orchestration) that is
single-instance and guard-tested. The cognitive vision (understand/observe/remember/reason/propose/
execute/verify/learn/act) must attach to it without becoming a competing authority or a chatbot.

**Options.**
- A) A parallel "AI layer" with its own store/gateway/agent-manager → rejected: second authority,
  forbidden by `.qoder/rules` §5/§8.
- B) Wire cognition as **proposers/readers** that only hand candidates to existing authorities →
  the F54/loop precedent.
- C) Do nothing → rejected: leaves the target undefined and invites ad-hoc builds.

**Decision.** **B.** The cognitive substrate may only ever emit an `AIRequest`, a `ContextSnapshot`, a
`ToolCall`, or a **reference** to an `ExecutionProof`. The spine alone decides/authorizes/proves/persists.
`LLM ≠ authority. Agent ≠ authority. Memory ≠ authority. MCP ≠ authority. Tool ≠ authority.` Deterministic
governance/validation/proof always outranks probabilistic output.

**Consequences.** Every future cognitive component must name the existing authority it proposes to and
add no new one. NO-LLM-FIRST is preserved. Fail-closed posture is inherited, not re-implemented.

---

## ADR-COG-002 — Memory architecture (three horizons, one store, proofs referenced not copied)

**Context.** Mission §4–5, §17–19 require short/medium/long-term + structured/semantic/episodic/document
memory, each with source/provenance/owner/tenant/scope/timestamp/confidence/lifecycle. KelyOS already has
an episodic substrate (`run_events` + `deriveExecutionProof`) and representation contracts
(`knowledge.ts` records, `context.ts` snapshots). It must NOT build three independent systems or a store
that competes with business data.

**Options.**
- A) Three separate memory stores → rejected: duplicate data stores, no single truth.
- B) One representation vocabulary (`KnowledgeRecord`/`ContextSnapshot`/memory entries) persisted through
  `DataStorePort`, differentiated by a `kind`+`lifecycle` field; episodic entries **reference** proofs.
- C) Store all conversations verbatim → rejected: §20 forbids blind context-as-memory.

**Decision.** **B.** Structured facts, semantic knowledge, episodic execution and document memory are the
**same** tenant-scoped record vocabulary with distinct `kind`/lifecycle/confidence, living in the single
data plane. Execution memory points at `ExecutionProof` (never duplicates it). A vector index is a
**derived, disposable** retrieval aid referencing authoritative rows — never a source of truth.

**Consequences.** Memory engines (S2/S8 in the target doc) are additive readers/writers over the existing
port. Durability of durable-on-demand memory tracks PostgreSQL (currently BLOCKED) and is honestly gated.

---

## ADR-COG-003 — GraphQL deferred; positioned as a read/aggregation surface only

**Context.** The vision lists GraphQL. Today it is entirely absent; STATE-12 explicitly avoided new
infrastructure. The risk is GraphQL becoming "a new database" or an arbitrary LLM write path (mission §6).

**Options.**
- A) Introduce GraphQL now as the cognitive API → rejected: unconsumed, risks a second authority/write path.
- B) Defer; fix its role as a **read model / context aggregation** layer over the *existing* domain
  authorities; writes stay on the governed command/tool path.
- C) Never → rejected: roadmap wants a query surface once real consumers exist.

**Decision.** **B.** GraphQL may be introduced only when ≥2 real read-model consumers exist (context
assembler + cockpit/agent), strictly as `GraphQL → READ MODEL/CONTEXT → DOMAIN AUTHORITIES`, never
`LLM → GraphQL → arbitrary write`.

**Consequences.** Not on the critical path (§7). The ADR keeps the door open while banning the anti-pattern.

---

## ADR-COG-004 — RAG contract-first; no pipeline until a proven consumer + durable store

**Context.** RAG needs ingestion→chunking→embedding→index→retrieval→rerank→context. KelyOS has the
representation contracts and an embedding-capable provider, but HUD marks knowledge/RAG **CONTRACT-ONLY,
no runtime**. Implementing the full pipeline now would be speculative.

**Options.**
- A) Build RAG now → rejected: premature, no proven consumer, needs durable store.
- B) Keep contracts; define the engine seam to run **behind** `KnowledgeRecord`/`ContextItem`, emitting only
  a `ContextSnapshot` to the gateway → chosen.

**Decision.** **B.** The retrieval engine is a future component (S7) gated on (i) a proven context consumer,
(ii) durable PostgreSQL, (iii) a governed embedding path behind the single frontier. Output is a snapshot;
the gateway never ingests directly; retrieval results are tenant-scoped and never invented.

**Consequences.** No new store, no second frontier. RAG inherits memory/tenant/provenance guarantees from ADR-COG-002.

---

## ADR-COG-005 — Agent / orchestration boundary; MCP is transport, never governance

**Context.** F54 proved there is no `Agent`/`Skill`/`AgentProfile` in the runtime and named the **minimal
capability-scoped Agent/AgentProfile contract** as the real next prerequisite (not a `SkillDefinition`).
Orchestration (F10) already exists as a coordinator. MCP exists only in the authoring environment, not the
KelyOS runtime.

**Options.**
- A) Build an Agent/Skill framework → rejected (`.qoder/rules` §8; F54).
- B) Introduce an **AgentProfile that can only narrow** an actor's effective capability set
  (profile-ceiling ∩ per-skill subsets), reusing `AiDemand`+tool `capabilities[]`; the F10 orchestrator stays
  the single coordinator; MCP arrives as a `ToolDefinition` adapter routed through `ToolPlaneOperator`.
- C) Let MCP own governance/identity/persistence → rejected (mission §13).

**Decision.** **B.** Agent = capability-scoped actor, never an authority. Orchestration = coordinator that may
not bypass identity/authz/Governor/ToolPlane/Proof. MCP = external tool/context **transport/adapter**; its
handlers are ordinary governed tools. No autonomous loop or `Orchestrator`/`AgentFramework` is created.

**Consequences.** Autonomy (S6) is explicitly gated behind a proven actor + verification component and always
honors stop conditions and human authorization; agents propose, the spine disposes.

---

## ADR-COG-006 — PostgreSQL / Neon roles: MCP for developer inspection, `DATABASE_URL` for runtime

**Context.** Neon provides a hosted Streamable-HTTP **MCP** server for AI-assisted project/branch/schema/
diagnostic work; the KelyOS runtime connects to PostgreSQL via its own `DATABASE_URL` (`postgres/pool.ts`,
env-driven, fail-closed, RLS `withTenant`). These are two different things and must not be confused.

**Options.**
- A) Use Neon MCP as the app's DB access → rejected: MCP is a dev/agent surface, not a runtime data plane.
- B) Keep them separate: MCP = developer/agent inspection & safe dev-branch experimentation; runtime =
  a properly-provisioned `DATABASE_URL` with least-privilege roles and **secrets out of code**; PostgreSQL
  runtime stays **BLOCKED** until an authorized reachable DB is provided; never use mocks/pg-mem as live proof.

**Decision.** **B.** Correct order: cognitive architecture → controlled PostgreSQL/Neon activation
(non-destructive, reversible validation; prove isolation/authn/RLS/durability/restart-read where possible) →
cognitive build. Qoder MCP support is proven to exist; the exact remote-HTTP-vs-stdio transport for Neon is a
user-UI determination; no credentials are ever written to repo/report/git.

**Consequences.** `PERSISTENCE_RUNTIME`/`DURABILITY` may be promoted from BLOCKED only by real, reproducible
proof. `test-passed ≠ production`, `contract ≠ runtime`, `runtime ≠ durable` remain enforced.
