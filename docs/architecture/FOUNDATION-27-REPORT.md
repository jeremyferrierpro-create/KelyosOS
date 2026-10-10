# FOUNDATION-27 — GOVERNED DEVELOPMENT LOOP RUNTIME INTEGRATION & REAL-WORLD VALIDATION

**Mode:** STRICT / FORENSIC / EVIDENCE-FIRST
**Hierarchy of truth:** real code > real tests > real guards > *measured* infrastructure > reports > hypotheses.
**Verdict:** **A** — awarded ONLY for the precise F27 claim (a single governed runtime integration bridge exists, respects the Governor/Gateway/provider boundary, is fail-closed, creates zero parallel authority, and classifies honestly, with a clean regression). **It is NOT an A for real local-model inference.**
**REAL-WORLD VALIDATION:** **BLOCKED** — the essential infrastructure (a certified, installed local model) is absent. Measured: Ollama reachable, **0 installed models**. Nothing BLOCKED was converted to a PASS.
**STOP:** `true` — **FOUNDATION-28 = NOT STARTED.**

---

## 1. Objective

Bring F16→F26 from *CONTRACT-PROVEN* to *RUNTIME-INTEGRATED* **only where real proofs allow**: build **one** controlled integration bridge between the F26 `runDevelopmentLoop` compositor and the **existing** governed runtime so real work flows:

`F26 LOOP → runControlledInference → Governor → AIGateway → existing Provider → (existing Model) → AiResult → existing IR/Validator → existing Artifact/Renderer → Observation → ExecutionProof`

…without a new runtime/Governor/Gateway/Provider/ToolExecutor/ModelRegistry/Validator/EventStore/agents/scheduler/workflow, and without falsifying which real capability actually ran.

## 2. State before F27 (baseline)

`tsc -b --force` **EXIT 0**; suite **979 tests / 429 suites / 962 pass / 0 fail / 17 skipped**; legacy `OS2/.env` SHA256 `C7EEAF…5CF5C`. `runDevelopmentLoop` had **zero** runtime consumers (F26 guard 14ac + F26-45 asserted contracts-only). `runControlledInference` (F08) existed but composed nothing with the loop. The governed path assembled its `AIRequest` **without** the F16 `.context` field, and `InferenceRequest` had **no** context field.

## 3. Forensic audit of the real architecture

All authorities F27 needs already exist and are single:
`services/api/src/inference-engine.ts` `runControlledInference` (the ONE governed inference path, `InferenceDeps = {store, runs, events, governor, ledger, gateway}`); `packages/governor` `ResourceGovernor` + `decideAdmission` (ONE admission door), `AIGateway` (SOLE frontier, the ONLY `provider.infer` consumer), `OllamaProvider` (SOLE real Ollama IO, never downloads), `ModelRegistry`/`isCertified`/`isLocalAllowed` (certification = **policy**, availability = **measured** separately), `ModelReservationLedger` (single slot); `packages/data` `DataStore`/`RunRegistry`/`EventStore`; `contracts` `ExecutionProof`, `AIRequest.context?: readonly {sourceId; summary?}[]` (F16 §15, already accepted by `validateAIRequest`). The only gaps were the **composition point** and the **snapshot→context mapping**.

## 4. Single integration point chosen

`services/api/src/development-loop.ts` → `runGovernedDevelopmentLoop(deps: InferenceDeps, req): Promise<GovernedDevelopmentLoopResult>`. It is the **only** file that gains a runtime consumer of the loop, and it reaches the model **only** by calling the existing `runControlledInference`. It never `fetch`es, never constructs a Governor/Gateway/Provider, never calls `provider.infer` directly.

## 5. The bridge (what it does, in order)

1. Fail-closed edge gate: correlation tokens + cross-tenant context check (`BRIDGE_REQUEST_INVALID` / `BRIDGE_TENANT_MISMATCH`) — refuses **before** touching any authority.
2. **§7 context mapping** `snapshotToAiContext`: build the snapshot THROUGH the single F18 `buildContextSnapshot`, map its items to `AIRequest.context` as **references only** (`{sourceId}`), never raw content.
3. Drive **the existing** governed runtime: `runControlledInference(deps, { …inference…, context })`.
4. **Classify honestly** from what actually happened (`aiPlane = RUNTIME-OBSERVED / BLOCKED / DENIED / DEFERRED`).
5. Only when inference is `OK` (a test-seam or a genuinely installed model), project the `InferenceResult` onto the single F16 `AiResult` (clock-free provenance → `createdAt: UNKNOWN`) and feed `runDevelopmentLoop`, which composes IR→ARTIFACT→RENDERED→OBSERVATION→PROOF. Otherwise AI_RESULT stays honestly `NOT_PROVIDED`.
6. Return the reused `InferenceResult` (with its reused `ExecutionProof`) + the loop result + the classification.

## 6. No parallel authority

The bridge declares **no** second `Governor/Gateway/Provider/ModelRegistry/Validator/EventStore/RunRegistry/DataStore/orchestration`, **no** `RuntimeAIRequest/DevelopmentLoopRequest/VoiceAIRequest/BusinessAIRequest`, **no** `RuntimeObservation/LoopObservation/AIObservation/RuntimeExecutionProof/LoopExecutionProof`, and **re-declares no** `KelyosIr/AiResult/Provenance/AIRequest/InferenceRequest/InferenceResult/ExecutionProof`. It never calls `provider.infer` / `decideAdmission` / `.decide` itself. **New npm dependencies: 0. Models downloaded: 0.**

## 7. ContextSnapshot → AIRequest.context (additive)

`InferenceRequest` gained an **optional, additive** `context?: readonly {sourceId: string; summary?: string}[]`. `runControlledInference` threads it onto the existing `AIRequest.context` seam and keeps it **transient** (like the prompt): excluded from `inferHash`, never journalled. `validateInferenceRequest` gained only a fail-closed structural check (each entry must carry a non-empty `sourceId`). Snapshot **hash, tenant and immutability are preserved**; nothing sensitive is newly persisted; every pre-F27 request keeps its exact verdict (F27-36).

## 8. AIRequest reused, not duplicated

Only the contracts `AIRequest`/`InferenceRequest` are used. The bridge sets the context on the **existing** F16 seam via the existing engine (asserted by guard 14ad + F27-31).

## 9. Governor is the mandatory admission path

Admission is **100 % delegated** to `runControlledInference` gates: certification → durable idempotence → provider availability (through the gateway) → reservation → `gateway.request` → release. Verified: **exactly one** governed `gateway.request` per OK pass (`gateway.calls === 1`, F27-34); the single Governor slot is never left occupied (`activeCount === 0`); release is guaranteed on failure (F27-15).

## 10. Real infrastructure — RE-MEASURED (not assumed)

Read-only probes: `/api/tags` → **HTTP 200 `{ models: [] }`**; `/api/ps` → **HTTP 200 `{ models: [] }`**. The **real** `OllamaProvider` behind the **real** `AIGateway` was then driven by the integration test (no stub). Consequence: **REAL LOCAL MODEL INFERENCE = BLOCKED (MODEL_NOT_INSTALLED)**. A registry name / `moondream:1.8b` / fixture / mock / config was **never** treated as proof a model is installed; no model was auto-downloaded; no dependency installed for an artificial PASS.

## 11. Real inference

**Not performed.** No certified, installed local model exists in the measured environment. `realInferenceProven` and `realLocalModelInference` remain literal `false` everywhere. This is the honest BLOCKED state, not an architectural failure.

## 12. Absent-model case (MANDATORY)

Proven by F27-11 and F27-INT-02 and re-confirmed by a live real-frontier probe: an absent certified model ⇒ Governor/gateway **BLOCK**, `provider.infer` **NOT CALLED** (`inferCalls 0`), **load NOT CALLED**, no slot occupied (`activeCount 0`), `InferenceResult.status = BLOCKED`, `aiGateway = NOT_CALLED`, error `MODEL_NOT_INSTALLED`; the loop's `AI_RESULT` stage is honestly `NOT_PROVIDED`.

## 13. Fail-closed matrix (A–H)

- **A** provider unavailable ⇒ BLOCKED (OLLAMA_UNAVAILABLE) before infer — F27-12.
- **B** model absent ⇒ BLOCKED (MODEL_NOT_INSTALLED), infer NOT CALLED — F27-11.
- **C** model unknown ⇒ DENIED (MODEL_NOT_CERTIFIED), gateway NOT_CALLED — F27-13.
- **D** governor-deny path ⇒ no bypass (gateway.calls only increments on the ALLOW path) — F27-34.
- **E** inference failure ⇒ BLOCKED with guaranteed release (slot freed) — F27-15.
- **F** invalid IR ⇒ loop refuses (LOOP_IR_INVALID), artifact null, rendered null — F27-14.
- **G** invalid artifact/destination ⇒ chain halts before RENDERED — F27-14 / loop semantics.
- **H** renderer invalid ⇒ RENDERED REFUSED (LOOP_RENDERED_INVALID), rendered null, no external target — F27-16.

## 14. STOP ≠ CANCEL

STOP is the normal bounded termination (PROOF EXECUTED) — F27-17. CANCEL aborts loop composition (artifact null, downstream SKIPPED, distinct loopId) and is never silently converted into inference success — F27-18. A bad control is refused (LOOP_CONTROL_INVALID), never defaulted to success — F27-19.

## 15. Proof honesty (CONTRACT vs RUNTIME)

The AI segment is classified with a closed vocabulary that describes only what the governed path did. A run through an injected test-seam is `RUNTIME-OBSERVED` for the **path**, and is **never** labelled a real-model proof. `realLocalModelInference` and `realInferenceProven` are compile-time literal `false`; `nature` stays `CONTRACT_EXECUTED`; no simulated run is ever called `RUNTIME_EXECUTED`; `UNKNOWN` is never invented.

## 16. Observation reused

Observations are journalled on the ONE `EventStore` by `runControlledInference` (`ai.inference.*`) and folded into the reused `ExecutionProof`; the loop's OBSERVATION/PROOF stages use the existing F26 envelope. No `RuntimeObservation/LoopObservation/AIObservation` — F27-24.

## 17. No external delivery

No Figma / Mermaid / SVG / HTML / CSS / FigJam / filesystem export implemented. The rendered stage remains a reference representation, never bytes.

## 18. No heavy-domain runtime

No Vision / Voice / CRM / ERP / Production runtime implemented. No plane token leaked into `development-loop.ts`; voice/business stay contract feeders only.

## 19. Tests

`tests/unit/foundation-27.test.mjs` — **F27-01..F27-36**, 38 tests / 38 pass / 0 fail. `tests/integration/foundation-27-runtime.test.mjs` — 5 tests / 5 pass / 0 fail; genuinely exercises the **real** OllamaProvider frontier (no stub) and asserts the honest BLOCKED / never-promoted outcome, stable whether the backend is reachable-with-models, reachable-empty or down. Harness = an injected deterministic provider **seam** (records the full `AIRequest` so the context mapping is observable) + the **real** Governor/Gateway/Ledger/DataStore/RunRegistry/EventStore. No artificial tests were added to inflate counts.

## 20. Architecture guards

**Added 14ad** (F27 bridge purity + single-authority): no network/fs/env/clock/random/code-exec, no Ollama reference, no `new ResourceGovernor/AIGateway/ModelRegistry/ModelReservationLedger/EventStore/RunRegistry/DataStore/OllamaProvider`, no `.infer(/decideAdmission(/.decide(`, MUST reuse `runControlledInference` (./inference-engine.js) and `runDevelopmentLoop` (@kelyos/contracts) **and actually call both**, no re-declared authority contract, must assert `realInferenceProven:false` **and** `realLocalModelInference:false`, must reuse `buildContextSnapshot` + expose `snapshotToAiContext`.

**Scoped, never weakened** the pre-existing zero-consumer scans: 14ac context-plane scan, 14ac loop scan, F18-17 and F26-45 now assert the consumers are **exactly** `[services/api/src/development-loop.ts]`. A **second** consumer, a Governor/Gateway/provider path, or a scattered call site would re-add to the offending set and fail. Architecture suite 29 → 30.

## 21. Non-regression

`tsc -b --force` **EXIT 0**. Final suite **1023 tests / 468 suites / 1006 pass / 0 fail / 17 skipped**. Delta vs F26: **+44 tests** (38 F27 unit + 5 F27 integration + 1 guard 14ad), +39 suites, +44 pass, fail unchanged at 0, skipped unchanged at 17. **No test removed, disabled or weakened.** One transient failure (the loop/context zero-consumer scans rejecting the new sanctioned consumer) was resolved by **documenting** the single F27 bridge in each guard — never by loosening a guard.

## 22. Security (priority order)

`SECURITY > INTEGRITY > ARCHITECTURE > DETERMINISM > OBSERVABILITY > TESTABILITY > FUNCTIONALITY > PERFORMANCE > UX`. No `DATABASE_URL`/token/secret is read or logged; the raw prompt is never newly persisted (F27-32 proves event rows omit it); the Governor/Gateway/provider boundary is never bypassed; no direct Ollama; **no silent cloud fallback** (the bridge sets no `allowCloudFallback` and projects `mode: "LOCAL"` only).

## 23. Evidence classification

- **RUNTIME-PROVEN** — the governed inference **path** traversed live through the single injected authorities (Governor→Gateway→frontier→release→reused ExecutionProof); fail-closed behavior observed at runtime (provider.infer NOT CALLED, resource released); the ContextSnapshot→AIRequest.context mapping observed reaching the frontier.
- **CONTRACT-PROVEN** — F26 loop composition driven through the bridge; the additive `InferenceRequest.context` field + its fail-closed validator check.
- **MEASURED** — Ollama reachable, 0 installed models; the real-frontier bridge pass = BLOCKED / MODEL_NOT_INSTALLED / gateway NOT_CALLED / activeCount 0; baseline→final counts; tsc EXIT 0; architecture 29→30; legacy `.env` hash unchanged.
- **BLOCKED** — real local-model inference (essential infra absent); nothing converted to PASS.
- **NOT_PROVEN** — a real certified model producing a real AiResult end-to-end; real Figma/renderer bytes; real STT/TTS; real Vision; real business persistence.
- **UNKNOWN** — modelVersion/createdAt/confidence of any projected AiResult/IR (never invented).

## 24. Legacy integrity

`OS2/OS2` untouched. Legacy `OS2/.env` SHA256 re-measured AFTER all F27 edits = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C` (identical to the pre-F27 baseline; only the already-known hash is published).

## 25. Files

**Created:** `services/api/src/development-loop.ts`, `tests/unit/foundation-27.test.mjs`, `tests/integration/foundation-27-runtime.test.mjs`, this report, `kelyos_vnext_foundation_27.json`.
**Modified:** `packages/contracts/src/index.ts` (additive `InferenceRequest.context` + validator check), `services/api/src/inference-engine.ts` (thread context onto the existing AIRequest seam), `tests/unit/architecture.test.mjs` (scope 14ac, add 14ad), `tests/unit/foundation-18.test.mjs` (scope F18-17), `tests/unit/foundation-26.test.mjs` (scope F26-45).
**Untouched:** all governor modules, runtime/routing/tools/core/data/security packages, the other contracts modules and `loop.ts`, and every `package.json` dependency set (0 installs).

## 26. Dependencies

**Zero** new npm dependency and **zero** model installs. The bridge imports only `@kelyos/contracts` and the sibling `./inference-engine.js`.

## 27. Limitations

The bridge proves the governed **wiring** and its fail-closed behavior; it cannot and does not prove a real local model ran (none is installed). A seam OK is `RUNTIME-OBSERVED` for the path only, never a real-model proof. The additive context carries references only; `summary` is optional and unvalidated beyond presence of a `sourceId`.

## 28. Residual risks

A future phase with an installed certified model could produce a real OK — the bridge still never promotes `realLocalModelInference`. The sanctioned-consumer allow-lists grew to exactly **one** documented member. The integration test asserts the *invariant* (never promoted) rather than a fixed status, to stay stable across backend states.

## 29. Exit criteria

Audit done; single integration point chosen; no parallel authority; Governor/Gateway/provider boundary respected; admission delegated to the single Governor; context mapped references-only; AIRequest reused; Observation+Proof reused; real infra re-measured; absent-model case mandatorily tested; fail-closed A–H; STOP≠CANCEL; nature CONTRACT_EXECUTED; realInferenceProven + realLocalModelInference false; no network/clock/random/code-exec/direct-infer in the bridge; no unproven capability declared real; BLOCKED not converted to PASS; guard 14ad added; guards scoped not weakened; F27 unit + integration green; historical tests green; tsc EXIT 0; regression FAIL 0; no unnecessary dependency; no model downloaded; OS2/OS2 intact; OS2 `.env` hash unchanged; reports delivered; real-world validation declared BLOCKED. **STOP.**

## 30. Discipline note

The phase was neither widened nor narrowed: an essential-infra absence was **documented and classified (BLOCKED)** rather than faked, and every reused authority remained single. Figma/Mermaid/Vision/Voice/CRM/ERP/Production remain **FUTURE/BACKLOG**, not implemented.

## 31. Forensic final report — F26 CONTRACT level vs F27 RUNTIME level

| Concern | F26 (before) | F27 (after) |
|---|---|---|
| Loop consumers in runtime | **0** (contracts-only compositor) | **exactly 1** sanctioned bridge |
| Governor/Gateway traversal | never reached (pure compositor) | reached live via the one `runControlledInference` |
| Provider frontier | none | existing `OllamaProvider` (real path), `provider.infer` only via gateway |
| ContextSnapshot → AIRequest.context | **absent** | implemented (additive, references-only) |
| ExecutionProof / Observation | loop-local envelope only | the **reused** runtime `ExecutionProof` + EventStore observations |
| Real local-model inference | BLOCKED (out of scope) | **BLOCKED (measured: 0 installed models)** |
| Proof nature | `CONTRACT_EXECUTED` | loop `CONTRACT_EXECUTED`; AI path `RUNTIME-OBSERVED` |

**What actually works in the runtime after F27:** a single governed bridge that drives the existing Governor→Gateway→frontier inference path, maps a context snapshot onto the existing AIRequest.context seam, composes the F26 loop on the resulting AiResult, reuses the ExecutionProof, and fail-closes correctly at every gate. **What remains only contractual / blocked / unproven:** the loop composition stays contract-level; real local-model inference stays **BLOCKED** (no installed model); real Figma/renderer bytes, STT/TTS, Vision and business persistence remain **NOT_PROVEN**.

## 32. Honest summary

F27 delivers **runtime integration** honestly and **real-world validation** as **BLOCKED**. This is not marketing: nothing here is "production-ready" or "fully operational." The system can now *route* a development-loop request through its single governed inference authority and *correctly refuse* when the required model is not installed — and it never pretends a refusal or a test-seam is a real inference.

## 33. Verdict

**A** for the precise F27 claim (single governed runtime integration; no parallel authority; Governor/Gateway/provider boundary respected; fail-closed; clean regression; nothing unproven declared real). **REAL-WORLD VALIDATION = BLOCKED** and clearly separated from the A.

## 34. STOP

`stop = true`. **FOUNDATION-28 = NOT STARTED.** A future phase may pursue real local-model inference only by *measuring* an actually installed certified model and only then promoting the honesty flags — never inverting this BLOCKED state by assumption.
