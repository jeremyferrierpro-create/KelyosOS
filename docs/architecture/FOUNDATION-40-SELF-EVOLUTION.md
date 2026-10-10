# FOUNDATION-40 · 7. SELF-EVOLUTION — loops, self-diagnosis & governed evolution

> Loops are bounded, budgeted, validated and proof-bearing. Diagnosis may be automatic; **modification of the system is not, by default**. The LLM must **never** be able to "rewrite KelyOS" directly. `CODE_CHANGE = 0`.

## 1. Loop engine (§13)

Target loop shape:
```text
OBSERVE → UNDERSTAND → PLAN → ACT → VERIFY → REFLECT → CONTINUE / STOP
```
Hard requirements (all enforceable on existing seams):
- **no infinite loop**: `maxIterations` bound + budget + timeout;
- **validation** before each ACT that crosses a sensitive boundary (Approval gate);
- **STOP / CANCEL** honoured and DISTINCT (`LOOP_CONTROL_ACTIONS`);
- **proof per step** (`LOOP_STAGES` already includes `PROOF`).

New contracts to declare later (design only):
```text
LoopPolicy { maxIterations, budgetTokens, timeoutMs, allowedStages, approvalRequiredStages, stopConditions }
LoopExecutionProof { loopId, iterations[], perStage LoopStage[], budgets, outcome ∈ {STOP,CANCEL,RUNNING}, proofs[] }
```
The existing `loop.ts` compositor is the single loop authority (guard `14ad`); `LoopPolicy`/`LoopExecutionProof` must compose it, never fork a second loop runtime. Today `runDevelopmentLoop` can only emit `nature = CONTRACT_EXECUTED` with `realInferenceProven: false`; `REAL_EXTERNAL_EXECUTION` stays in the vocabulary but unreachable.

## 2. Self-diagnosis engine (§14)

Future `KelyosDiagnosticEngine` — **read-only analysis**, never mutation:
```text
analyzes: architecture · tests · logs · performance · dependencies · skills · agents · providers · configuration · security · inconsistencies · missing-capability
```
Output record:
```text
Finding { evidence, severity, impact, recommendation, proposedChange, risk, requiredApproval }
```
Guarantee: the engine reads authorities/proofs (e.g. `verifyDurableExecution`, guard suite results, `/api/hud` buckets) and emits Findings. It has **no write/decision surface** — consistent with the read-only verifier invariant. Diagnosis can be automatic; acting on a diagnosis is a *separate*, gated step.

## 3. Governed evolution loop (§15)

```text
DIAGNOSE → PROPOSE → IMPACT ANALYSIS → TEST PLAN → USER APPROVAL → IMPLEMENT → TEST → REGRESSION → PROOF → PROMOTE / ROLLBACK
```
Self-evolution must be:
- **explicitly authorized** (VALIDATION REQUIRED, never AUTO on the core),
- **versioned** (each change a tracked candidate, IR-provenanced),
- **tested** (unit + regression + the 31 guards must stay green; a new guard 32 for the Project authority must also stay green),
- **reversible** (ROLLBACK path; NON_REVERSIBLE changes raise the approval tier),
- **auditable** (full EventStore trail → ExecutionProof of the evolution itself).

The LLM participates only in DIAGNOSE/PROPOSE (guarded inference). **IMPLEMENT runs through the ToolPlaneOperator under approval**, and a self-modification of production is *always* VALIDATION REQUIRED. Promotion of a change to the production core is a human decision backed by proof, never an autonomous one.

## 4. Why this is safe against the "second authority" trap

- Diagnosis = read-only (mirrors the existing `verifyDurableExecution` discipline, guard `14ae`).
- Evolution = the *same* Operator executing a *change-proposal tool* under approval; no new execution door.
- Loops = the *single* `loop.ts` compositor with a declared `LoopPolicy`; no second loop runtime.

## 5. Readiness

| Element | Status |
|---|---|
| Loop compositor (contract) | CONTRACT-EXECUTED (`runDevelopmentLoop`) |
| Governed bridge (single consumer) | PROVEN wiring / real-world BLOCKED (F27) |
| LoopPolicy / LoopExecutionProof | NOT_IMPLEMENTED (designed) |
| DiagnosticEngine | NOT_IMPLEMENTED (designed; must be read-only) |
| Governed evolution loop | NOT_IMPLEMENTED (designed; approval-gated, reversible) |
| LLM "rewrites KelyOS" directly | FORBIDDEN BY DESIGN — never allowed |

## 6. Relationship to the first vertical slice

Self-diagnosis/evolution are **deliberately late** in the roadmap. The slice (F41) produces a governed *artifact*, not a system change. Evolution only becomes designable-after-diagnosis once there is a real vertical product to diagnose. Attempting self-evolution before a vertical exists would violate the "no product feature" priority (G1) and add risk without demonstrable value.
