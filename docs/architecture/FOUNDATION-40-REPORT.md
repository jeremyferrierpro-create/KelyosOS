# FOUNDATION-40 — KelyOS AI Developer / Web Agency Operator (Target Architecture & First Vertical Slice)

> **Phase:** FOUNDATION-40 · **Nature:** TARGET ARCHITECTURE + PRODUCT RECONCILIATION + VERTICAL SLICE DESIGN
> **Mode:** EVIDENCE-FIRST / READ-MOSTLY · **CODE_CHANGE = 0** · **Date:** 2026-10-04
> **Truth order enforced:** CODE > TESTS/EXECUTION > FOUNDATION REPORTS > DOCUMENTATION > MASTER CONTEXT > HYPOTHESIS.
> **STOP:** mandatory before any non-explicitly-authorized implementation. No capability is promoted to "functional / runtime-proven / AGI / autonomous / PC-control / voice-ready / Figma-ready / production-ready" without matching proof.
> **Security:** no secret, no `DATABASE_URL`, no token, no credential appears in this document or its JSON companion. Legacy `OS2/OS2` was inspected read-only only; not modified, copied, migrated or used as a runtime dependency.

---

## 0. What this phase produced (and did not)

F40 answers one question: **what architecture must now be built to turn the KelyOS core into an AI Developer / Web Agency Operator that can drive a complete web project from idea to deliverable, under human validation — and what is the FIRST vertical slice that breaks the "contract-only" wall (G1) without breaking a single existing invariant?**

Delivered: 11 architecture artefacts + a machine-readable summary + this verdict report.
**Not** delivered (correctly): no code, no IR payload, no route, no UI migration, no agent, no provider. `CODE_CHANGE = 0`.

Artefact index (all under `docs/architecture/`):

| # | File | Purpose |
|---|---|---|
| 1 | `FOUNDATION-40-PROJECT-VISION.md` | Product vision reconciled with real code |
| 2 | `FOUNDATION-40-TARGET-ARCHITECTURE.md` | Complete target architecture (13 planes) + authority check |
| 3 | `FOUNDATION-40-OPERATOR-ARCHITECTURE.md` | AI Developer / Operator pipeline |
| 4 | `FOUNDATION-40-AGENT-SYSTEM.md` | Agents + Skill Registry/Selector architecture |
| 5 | `FOUNDATION-40-APPROVAL-MODEL.md` | Human-in-the-loop + permission/decision policy |
| 6 | `FOUNDATION-40-PC-OPERATOR-ARCHITECTURE.md` | Controlled Local Computer Operator |
| 7 | `FOUNDATION-40-SELF-EVOLUTION.md` | Diagnosis + governed evolution loop |
| 8 | `FOUNDATION-40-VERTICAL-SLICE.md` | Chosen slice: "thé e-commerce" spec→artifact |
| 9 | `FOUNDATION-40-ADR-UI-STACK.md` | vanilla vs React decision |
| 10 | `FOUNDATION-40-ROADMAP.md` | Forward phase plan (F41+) |
| 11 | `kelyos_vnext_foundation_40.json` | Machine-readable summary |

---

## 1. Verified real state (evidence, not report-trust)

Re-derived from code, not only from F39:

- **Monorepo** `packages/{contracts,core,data,governor,routing,runtime,security,tools}`; single service `services/api` (`server.ts`, raw `node:http`, port **4101**, `zeroModelAtBoot`). vNext root is **not** a git repo → `GIT_STATUS = NOT_APPLICABLE`.
- **Guards:** `tests/unit/architecture.test.mjs` contains exactly **31** `it("14…")` guards (`14a`→`14ae`) — verified by count.
- **IR authority (verified):** `intelligence.ts` `KelyosIr` root carries `irType ∈ IR_TYPES = [TEXT,EMBEDDING,STRUCTURED,TOOL_CALL,OTHER,DOCUMENT,DESIGN,GRAPH]`. New planes add an `irType` discriminant and validate **through** `validateIr` (`validator.ts` composes `validateKelyosIr`; it never forks it). ⇒ A Project plane must be an **additive `PROJECT` irType payload**, not a second root.
- **Loop spine (verified):** `loop.ts` `LOOP_STAGES = [INPUT,CONTEXT,AI_REQUEST,AI_RESULT,IR,ARTIFACT,RENDERED,OBSERVATION,PROOF]`, `LOOP_CONTROL_ACTIONS=[STOP,CANCEL]` (STOP≠CANCEL), `LOOP_EXECUTION_NATURES=[CONTRACT_EXECUTED,REAL_EXTERNAL_EXECUTION]` (F26/F27 can only ever emit `CONTRACT_EXECUTED`).
- **Tool plane seams (verified):** `tools/types.ts` `RiskLevel = READ|WRITE|SENSITIVE|DESTRUCTIVE|EXTERNAL`; `classifyRisk` precedence (financial capability ⇒ L4); `ToolDefinition` carries `requiredPermissions[]`, `approvalRequired`, `capabilities[]`, `deterministic`. `operator.ts` is the sole door and delegates policy/permission/approval/idempotency/run-lifecycle to `executor.ts`.
- **Approval + proof (verified):** `data/approvals.ts` `ApprovalStore` (TTL→DENY), events `approval.requested`/`approval.resolved`; `ExecutionProof` (`contracts/index.ts:235`) is derived **only** from persisted run+event rows, `null` if unreadable.
- **Business (verified):** `business.ts` has `Party/Item/CommercialDocument(QUOTE|ORDER|INVOICE)/ProductionOrder/WorkItem` — but **no** `QuoteLine/RateCard/PricingRules/PricingPolicy`. §17 pricing primitives are net-new additive contracts.
- **HTTP surface (verified):** `GET /api/hud`, `GET /api/tools`, `POST /api/runs` (deterministic `goal→intent→tool→run→events` NO-LLM vertical slice, F03), `POST /api/application/execute`, `POST /api/ai/demand`, `GET /api/ai/state`, `POST /api/ai/infer`, `GET /api/ai/models`. There is a `services/api/src/vertical-slice.ts` (67 lines, NO-LLM).
- **Proven runtime (F39, corroborated by code):** governed local inference **qwen3:1.7b** on Quadro P2000; durable PostgreSQL write→commit→fresh read-back→ExecutionProof→tenant-gate→idempotency→fail-closed. Domain planes (Document/Design/Graph/Artifact/Renderer/Voice/Business/Loop) are **CONTRACT-PROVEN, un-wired by guards**.

Baseline re-observed in F39 (this phase ran nothing that mutates it): `tests 1157 / pass 1112 / fail 0 / skipped 45`; guards `31/31/0`; `tsc -b --force` EXIT 0.

---

## 2. The critical gap F40 must address

**G1 (CRITICAL, inherited from F39):** KelyOS has an excellent governed core but **no product-level vertical feature** — nothing a user can actually *do* end-to-end beyond an honest status HUD. F40's job is to design the target and pick the *one* narrow vertical that turns the most already-proven infrastructure into a *real, validated, proven deliverable* with the *least* new authority.

---

## 3. Key architectural decisions made in F40 (decision-complete)

1. **Single command authority.** All modalities (text/voice/UI/API) converge to one `UserIntent` → one Operator → one Governor. No parallel "Voice/Chat/Agent/PC KelyOS".
2. **Project plane = additive IR payload, not a new root.** `PROJECT` joins `IR_TYPES`; validated through `validateIr`; persisted through `DataStorePort`. This is the *only* new domain concept the first slice needs.
3. **Human-in-the-loop is a deterministic policy layer**, independent of the LLM, expressed on the existing `RiskLevel`/`approvalRequired`/`ApprovalStore` seams — categories AUTO / PROPOSITION / VALIDATION / DENY map onto L0–L4 + `approvalRequired`.
4. **Vertical slice = Option C (scoped).** Requirement → governed Project specification (validated `PROJECT` IR) → rendered **Document** artifact (Markdown/HTML) → served + ExecutionProof, with a VALIDATION gate. Code scaffold, DB migrations, Figma, professional PDF, agents, voice, PC-control are **deferred**. Rationale + full comparison in `FOUNDATION-40-VERTICAL-SLICE.md`.
5. **UI = ADR-Option C (hybrid, vanilla-first).** Keep the served vanilla read-model as the operating surface through the first slice; stand up Vite/React/TS @ 4150 only when a surface genuinely needs componentization (approvals/kanban/project view), under a new guard. No immediate migration.
6. **AGI is a product-vision word, never a technical proof.** F40 proves nothing about general intelligence; it proves a *governed AI-Developer path is designable without new authority*.

---

## 4. Invariants F40 explicitly protects (unchanged)

Governor = sole AI door · Gateway = sole network frontier · Reservation Ledger single · ToolPlaneOperator sole execution door · DataStorePort single · EventStore single · RunRegistry single · ExecutionProof single · IR root single · `validateIr` single · `hashContent` single · Provenance single · STOP ≠ CANCEL · fail-closed · idempotency · tenant isolation · no SQL in routes · no provider bypass · no second orchestrator · no second gateway · no agent→provider direct · no LLM→system direct. **The 31 guards must stay green; F41 must add a 32nd guard (single Project authority) rather than weaken any existing one.** No proposed architecture requires breaking an invariant ⇒ **no F40-STOP triggered on invariants.**

---

## 5. Reality test (§27) — answered without marketing

1. **What can KelyOS really do today?** Accept a governed request, decide admission, run a real local inference (qwen3:1.7b) or a deterministic NO-LLM run through the sole Operator, persist durably to PostgreSQL, and reconstruct a verifiable ExecutionProof; serve an honest HUD/Home read-model.
2. **What can it do after the next vertical slice?** Turn a text intent ("site e-commerce de thé") into a *validated PROJECT IR → a real rendered specification artifact → served in the UI → with a recorded ExecutionProof*, gated by a human approval.
3. **Which capabilities stay purely contractual?** Document/Design/Graph/Artifact/Renderer/Voice/Business/Loop runtimes; external provider; RAG/knowledge; CRM/ERP/Production.
4. **Which need external infrastructure?** Real durable PG (authorized env), Ollama model presence, any vision/STT/TTS/Figma/cloud provider.
5. **Which need human validation?** Everything in PROPOSITION and VALIDATION categories: project creation, code scaffold, file writes, deploy, email/publish, financial/quote emission, self-modification.
6. **Which are deterministic?** Routing, admission, risk classification, pricing calculation, orchestration (NO-LLM), validation, hashing, proof reconstruction.
7. **Which need an LLM?** Requirement understanding/clarification drafting, spec content, design direction proposal, code-content generation.
8. **Which need an agent?** Multi-step specialised roles (PO/UX/Architect/QA/…) — NOT in the first slice.
9. **Which need PC access?** File write, terminal, IDE, browser, local apps — DEFERRED (Controlled Local Computer Operator, not built).
10. **Which need Internet?** External providers, real email/social — DEFERRED.
11. **Which need external accounts?** Email/WhatsApp/social/Figma — DEFERRED, adapters only later.
12. **Which are risky?** DESTRUCTIVE/EXTERNAL/SENSITIVE ops; self-evolution; LLM-authored execution.
13. **Which are reversible?** Auto/L0–L1 draft+temp-file generation; NOT durable DB writes without approval; NOT production self-modification.
14. **Where is the Governor?** `packages/governor/src/governor.ts` (`decide`→`decideAdmission`) — sole AI door.
15. **Where is the permission?** `packages/tools/src/{types.ts,executor.ts}` (`requiredPermissions`, `classifyRisk`, `approvalRequired`).
16. **Where is the approval?** `packages/data/src/approvals.ts` (`ApprovalStore`, TTL→DENY) + `approval.requested/resolved` events.
17. **Where is the proof?** `packages/contracts/src/index.ts` `ExecutionProof`, reconstructed read-only via `execution-persistence.ts::verifyDurableExecution`.
18. **Where is STOP?** Run/loop control semantics (`LOOP_CONTROL_ACTIONS`, run states); STOP ≠ CANCEL; STOP is not yet HTTP-triggerable (known gap).
19. **First genuinely impressive demo?** The vertical slice: type an idea → see a governed clarification → approve → get a real, hashed, proof-backed specification artifact rendered and served, live, without any mock.
20. **First feature that saves the user real time / produces a deliverable?** The same one: an approved, provable **cahier des charges / project specification** artifact from a single sentence.

---

## 6. Verdict

```text
CURRENTLY REAL            governed core spine + durable PG + served read-model UI
CURRENTLY PROVEN          31 guards; single authorities; NO-LLM vertical /api/runs; IR root+validateIr; ApprovalStore; ExecutionProof
CURRENTLY RUNTIME-PROVEN  qwen3:1.7b governed inference; durable write→read-back→proof→idempotency→tenant-gate; UI served
CURRENTLY CONTRACTUAL     Document/Design/Graph/Artifact/Renderer/Voice/Business/Loop; external provider; RAG; CRM/ERP; pricing primitives
CURRENTLY BLOCKED         reproducible-on-demand PG in every env; real-world loop; STOP-via-HTTP
CURRENTLY NOT_IMPLEMENTED Project plane; agents; skills registry/router; voice/STT/TTS runtime; Figma; PC control; PDF-professional; self-diagnosis/evolution
TARGET ARCHITECTURE       13 planes converging on one Operator/Governor; Project = additive PROJECT IR (see TARGET-ARCHITECTURE.md)
NEXT IMPLEMENTATION       F41 = first vertical slice (Requirement→validated PROJECT IR→rendered Document artifact→served+proof+approval)
```

```text
FOUNDATION-40 = COMPLETE
CODE_CHANGE   = 0
VERTICAL_SLICE = OPTION-C (scoped: Requirement → Project specification → Document artifact; scaffold deferred)
UI_DECISION   = ADR OPTION-C (hybrid, vanilla-first, React@4150 deferred behind a concrete trigger)
INVARIANTS    = all 31 guards preserved; F41 adds guard 32 (single Project authority), weakens none
NEXT_PHASE    = FOUNDATION-41 (NOT_STARTED by this phase)
STOP          = TRUE
```

One phase. One target architecture. One chosen vertical slice. Then STOP. No FOUNDATION-41 implementation begun.
