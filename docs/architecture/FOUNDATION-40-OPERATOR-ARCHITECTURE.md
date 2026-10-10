# FOUNDATION-40 · 3. OPERATOR-ARCHITECTURE — how the core becomes an AI Developer / Operator

> The Operator is **not a new authority**. It is the existing `orchestration.ts` + `ToolPlaneOperator` + `ApprovalStore` + Governor/Gateway, re-sequenced to drive a project from intent to deliverable. `CODE_CHANGE = 0`.

## 1. Definition

The **KelyOS Operator** is the governed control loop that turns a `UserIntent` into validated, approved, executed, proven steps. It is composed entirely of already-proven single authorities:

```text
UserIntent
  │
  ├─ Intent        routing (pure, guard 14b)            → classify + RouteKind (CORE_TOOL|LLM_PLAN|CLARIFY|REFUSE)
  ├─ Planner       governed LLM (Governor→Gateway) OR   → candidate step plan (NOT executed yet)
  │                deterministic template
  ├─ Orchestrator  orchestration.ts::runOrchestration    → deterministic ordered steps (NO-LLM, guard 14q/14r)
  ├─ Approval      ApprovalStore + risk policy           → AUTO | PROPOSITION | VALIDATION | DENY gate
  └─ Execution     ToolPlaneOperator (sole door, 14j/k)  → registry+policy+permission+approval+idempotency+run+events
        │
        └─ RunRegistry → EventStore → ExecutionProof (read-only reconstruct, verifyDurableExecution)
```

## 2. NO-LLM-FIRST inside the Operator

Order of effort for any step:
1. **Deterministic** (routing, template, tool, calc) — always tried first.
2. **Governed LLM** only when a step genuinely needs language/reasoning value; the call goes **only** through Governor→Gateway (`decide`→`decideAdmission`, single reservation ledger, `aiGateway.calls` increments only on authorized `provider.infer`).
3. **External fallback** only when policy allows (FALLBACK_EXTERNAL, requires opt-in + redaction; never silent).

The LLM **proposes**; the Operator **decides**. A plan produced by the LLM is inert until the deterministic Approval gate and Orchestrator accept it.

## 3. Operator responsibilities vs. forbidden responsibilities

| Operator DOES | Operator NEVER does |
|---|---|
| Normalises intent, sequences steps, requests approval, delegates execution to the sole ToolPlaneOperator, records proof | Run a tool handler itself · write SQL · call a model except via Governor→Gateway · create a Run/Event except through the authorities · bypass registry/policy/approval · self-authorise |

(Inherited verbatim from `operator.ts` HARD INVARIANT `OPERATOR != TOOL EXECUTOR`.)

## 4. Project lifecycle the Operator drives (target, phased)

```text
IDEA → CLARIFY → SPEC → APPROVE → PLAN → APPROVE → BUILD → VERIFY → PROVE → DELIVER → APPROVE
        (LLM)   (PROJECT IR)  (human) (orch.) (human) (tools) (tests) (proof) (artifact) (human)
```
- Each arrow that crosses a *sensitive* boundary passes the deterministic Approval gate.
- **BUILD** in F41 is deliberately limited to *non-destructive* outputs (a rendered spec artifact), so it needs neither PC file-write nor deploy approval yet. Real code scaffold/build/deploy come later and are VALIDATION-required.

## 5. The Operator's single AI door (proof anchors)

- **Governor** `governor.ts::decide` → `decideAdmission` (F15) — ADMIT/DEFER/DENY/FAIL_CLOSED.
- **Gateway** `gateway.ts` — sole `fetch`, shared only with `providers/ollama.ts` (guards `14n`/`14p`).
- **Reservation Ledger** `reservation.ts` — exactly one instance (guard `14o`).
- Any Operator step needing intelligence calls `POST /api/ai/demand` (deterministic) or `POST /api/ai/infer` (governed) — the **existing** routes. No new AI endpoint is authorised in F40/F41.

## 6. STOP / CANCEL in the Operator

`STOP` = the chain ran to its bounded end normally; `CANCEL` = caller aborted before composition. They are DISTINCT (`LOOP_CONTROL_ACTIONS`; run states mirror it). Known gap (from F39): **STOP is not yet HTTP-triggerable** — closing this belongs to a governance hardening phase, not to F41's vertical slice, unless F41 needs mid-run cancellation (it does not).

## 7. Readiness classification of the Operator today

| Sub-part | Status |
|---|---|
| Intent routing | PROVEN (`routing`, guard 14b) |
| Deterministic orchestration | RUNTIME-PROVEN (`orchestration.ts`, NO-LLM) |
| Governed inference step | RUNTIME-PROVEN (qwen3:1.7b) |
| Execution sole door | RUNTIME-PROVEN (ToolPlaneOperator) |
| Approval gate | PROVEN (ApprovalStore, TTL→DENY) |
| Proof reconstruction | RUNTIME-PROVEN (verifyDurableExecution on real PG) |
| Project-aware Operator (spec→artifact) | **NOT_IMPLEMENTED — this is exactly what F41 adds** |

The Operator's *machinery* is proven; only its *project awareness* (a `PROJECT` IR step + a Document render/serve rung) is missing. That is why the vertical slice is low-risk.
