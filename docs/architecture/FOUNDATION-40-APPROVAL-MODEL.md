# FOUNDATION-40 · 5. APPROVAL-MODEL — human-in-the-loop + decision policy

> The policy is **deterministic and independent of the LLM**. It is expressed entirely on existing seams: `RiskLevel`, `classifyRisk`, `ToolDefinition.approvalRequired`, `ApprovalStore` (TTL→DENY), `approval.requested/resolved` events. `CODE_CHANGE = 0`.

## 1. The mandated loop

```text
INTENTION → ANALYSE → PLAN → PROPOSITION → VALIDATION UTILISATEUR → EXÉCUTION → PREUVE → VALIDATION → ÉTAPE SUIVANTE
```
No step advances past a **VALIDATION REQUIRED** boundary without an explicit human decision recorded in `ApprovalStore` and emitted as an event (so it appears in the ExecutionProof).

## 2. Decision categories ↔ existing seams (the key reconciliation)

| Category | Definition | Backed by (verified) | Behaviour |
|---|---|---|---|
| **AUTO** | deterministic, reversible, low-risk | `RiskLevel = READ` / low `classifyRisk` result + `approvalRequired=false` | Execute immediately; still record run+events+proof |
| **PROPOSITION** | KelyOS proposes, does not execute | `RouteKind = LLM_PLAN` produced but gated; `approvalRequired=true` on the realising tool | Emit a proposal artifact; open NO execution until approved |
| **VALIDATION REQUIRED** | explicit human approval mandatory | `ToolDefinition.approvalRequired=true` (SENSITIVE/WRITE/DESTRUCTIVE/EXTERNAL) | Open a PENDING `ApprovalStore` entry (`approvalId`); block downstream; TTL→DENY on expiry |
| **DENY** | forbidden action | policy/fail-closed; Governor DENY; unmet permission | Halt; structured error; never silently proceeds |

Examples (from the mission, mapped):
- AUTO: formatting, temp file, static analysis, calculation, file sort, draft generation.
- PROPOSITION: architecture, tech choice, project structure, quote, design, strategy.
- VALIDATION REQUIRED: real project creation, deletion, deploy, send email, publish, modify existing system, financial action, external service use, change KelyOS config, self-evolution.
- DENY: anything failing permission/risk policy or an explicitly forbidden operation.

## 3. Risk vocabulary (already in code)

`tools/types.ts`: `RiskLevel = READ | WRITE | SENSITIVE | DESTRUCTIVE | EXTERNAL`.
`classifyRisk` precedence: *explicit `riskClass` > external/destructive/financial > sensitive-or-approval > write > read*. **A financial capability token is treated as L4** because it can move value — this is why **Pricing/Quote emission is always VALIDATION REQUIRED**, never AUTO.

Recommended deterministic category derivation (F41+):
```text
category =
  DENY                if permission not granted OR governor DENY
  VALIDATION_REQUIRED if riskLevel ∈ {SENSITIVE, DESTRUCTIVE, EXTERNAL} OR approvalRequired OR financial
  PROPOSITION         if step is an LLM_PLAN candidate not yet realised
  AUTO                otherwise (READ, deterministic, reversible)
```

## 4. Permission plane (exists, needs injection to be strict)

- `ToolDefinition.requiredPermissions[]`; `ToolCallContext.actorId?`, `approvalId?`.
- F39 noted the `permissionResolver` seam is **strict only when injected**. Target: the Operator injects a tenant+role-aware resolver so an unmet permission ⇒ fail-closed DENY (never a permissive default).

## 5. Approval lifecycle (durable, proof-anchored)

```text
step needs approval
  → ApprovalStore.insertApproval(PENDING)        [event approval.requested]
  → human resolves via UI/voice/API (APPROVE|DENY) [event approval.resolved]
  → APPROVE ⇒ execution proceeds; DENY/timeout ⇒ DENY (TTL→DENY)
  → both paths persisted; ExecutionProof shows approvalId + resolution
```
`ApplicationResult.approvalId` already carries the PENDING approval to the caller when a sensitive action opens one (verified in `contracts/index.ts`).

## 6. UI/voice/API are inputs, not authorities

The HUD (`GET /api/hud`) is a **read model** ("READ MODEL ONLY"). Approvals must be actions on a command path (Operator), never a HUD-side effect. Voice/UI approval = the same `ApprovalStore` resolution, so all channels converge on one audit trail.

## 7. Invariants preserved

- Policy independent of the LLM (the LLM proposes; deterministic gates decide).
- fail-closed everywhere (unmet permission/expiry ⇒ DENY).
- `STOP ≠ CANCEL`: STOP halts the loop at a gate normally; CANCEL aborts the run — both distinct from a DENY (a decision, not an abort).
- tenant isolation on approval rows (via DataStorePort / parameterized tenant gate).
- No second approval store: **the single `ApprovalStore`** is the only authority; skills/agents reuse it.

## 8. Readiness

| Element | Status |
|---|---|
| ApprovalStore + TTL→DENY + events | PROVEN (code + integration) |
| Risk classification | PROVEN (`classifyRisk`, deterministic) |
| Category policy (AUTO/PROP/VALIDATE/DENY) | CONTRACT/DESIGN — the deterministic mapper is NOT_IMPLEMENTED |
| Strict permission resolver | PARTIAL (seam exists; needs injection) |
| Approval surfaced in ExecutionProof | PROVEN (`approvalId`, `approval.*` events) |
