# FOUNDATION-40 · 4. AGENT-SYSTEM — agents + skill registry / selector

> An agent is **never a new authority**. It is a bundle the Operator orchestrates. The 430 observed skills are a **capability library**, not 430 agents. `CODE_CHANGE = 0`.

## 1. What an agent is (and is not)

```text
AGENT = ROLE + SYSTEM INSTRUCTIONS + SKILLS + TOOLS + CONTEXT + LIMITS + OUTPUT CONTRACT
```
- **Not** a runner, **not** a Governor, **not** a provider client.
- LLM calls inside an agent go through **Governor→Gateway** exactly like any other step (roadmap interdiction: *no agent imports Ollama directly*; enforced by import-lint + bypass test).
- Tool calls inside an agent go through **ToolPlaneOperator** (sole door).
- The agent's OUTPUT is an IR-shaped object validated through **validateIr** — the agent never self-certifies.

## 2. Per-agent contract template (to define when an agent is actually built — NOT in F40)

| Field | Meaning |
|---|---|
| `responsibility` | one verb-scoped duty |
| `inputs` | IR / context it may read (tenant-gated) |
| `outputs` | concrete `irType` payload it must produce |
| `skills` | skill ids it may invoke (from the registry) |
| `tools` | tool ids it may call (all via ToolPlaneOperator) |
| `permissions` | `requiredPermissions[]` subset; fail-closed if not granted |
| `validation` | which deterministic validator + which Approval category |
| `limits` | token/latency/iteration budget; MAX_PARALLEL=1 respected |
| `successCriteria` | observable, proof-anchored (ExecutionProof fields) |

## 3. Planned agent roles (FUTURE — declared, none implemented in F40)

`Product Owner · Business Analyst · UX/UI · Architect · Database · Frontend · Backend · Security · Accessibility · QA · DevOps · Documentation · Pricing · Communication`

They are **not** built in F40 and must not be built as parallel orchestrators. Each becomes a configuration the **single** Operator instantiates, never a second control loop.

## 4. Skill Registry (the 430 → governed library)

Verified reality (F39): `OS2/OS2/.agent/skills` holds **430** top-level dirs, 430/430 with `SKILL.md`; a generic library + a **100-member `kelyos-*` stub family** whose bodies reference legacy paths (`js/30-engine.js`, `database/schema.sql`, "Neon FS") that **do not exist in vNext**. Therefore the library is **not** directly usable against vNext without body rewrites.

Conceptual registry schema (additive contract, no new execution authority):

```text
Skill {
  id, name, description, domain, version,
  capabilities[], requiredTools[], requiredPermissions[],
  riskLevel ∈ {READ,WRITE,SENSITIVE,DESTRUCTIVE,EXTERNAL},   // reuse tools/types.ts
  compatibleTasks[], dependencies[], status, provenance
}
```
**Skill execution is only ever performed by ToolPlaneOperator.** The registry *describes*; it never *runs*. This keeps the "one execution door" invariant intact.

## 5. Skill Selector / Skill Router

Deterministic-first selection from the project context:

```text
ProjectContext (PROJECT IR) → deterministic filter (domain/task/risk/permissions)
   → candidate skills → (LLM MAY narrow the ranking) → governed decision → selected set
```
- *"Créer un site e-commerce de thé"* must **not** load 430 skills — it selects a narrow set (product analysis, requirements, UX, UI, ecommerce, database, frontend, backend, security, accessibility, testing, documentation, pricing, PDF).
- The **selector is deterministic as far as possible**; the LLM only proposes ranking. **The governed system decides** what is actually loaded.
- Selection budget must respect hardware limits (do not load skills that require unavailable models/providers).

## 6. Migration stance (future only)

- **Format** conversion to a Qoder-style skill is trivial (frontmatter already parses).
- **Semantics**: the 100 `kelyos-*` stubs need every body **rewritten against real vNext authorities** (Governor/Gateway/DataStorePort/guards/`/api/hud`), not legacy OS2 paths. Highest-value ready candidates = the generic design/a11y/QA/ADR/audit skills.
- No migration performed in F40. The duplication risk to avoid: `kelyos-*` business skills vs. the un-built CRM/ERP contracts are **two parallel representations of the same future domain** — reconcile them when the Project/Business runtime is actually built, not before.

## 7. Readiness table

| Concept | Status in F40 |
|---|---|
| Agent model / roles | NOT_IMPLEMENTED (design only) |
| Skill Registry | NOT_IMPLEMENTED (schema designed) |
| Skill Selector / Router | NOT_IMPLEMENTED (policy designed; deterministic-first) |
| Single execution door for skills | PROVEN (ToolPlaneOperator exists, guards 14j/14k) |
| Skill bodies valid for vNext | NOT_PROVEN (legacy-coupled) |
