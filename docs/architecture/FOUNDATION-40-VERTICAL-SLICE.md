# FOUNDATION-40 · 8. VERTICAL-SLICE — breaking G1 with one real verticality

> Master scenario: **"Créer un site web e-commerce de vente de thé."** F40 must pick the *first* slice that crosses gate **G1** (no product feature) with **UNE verticalité réelle**, not **DIX nouveaux contrats**. `CODE_CHANGE = 0`.

## 1. Comparison of the five candidate slices (§19)

Scoring: ●=strong ◐=medium ○=weak. "New authorities" counts authorities beyond the single additive `PROJECT` IR payload.

| Criterion | A Doc→PDF pro | B Req→Design→Artifact | C Req→Spec→Scaffold | D Req→full small app | E RAG→context→impl |
|---|---|---|---|---|---|
| User value now | ◐ | ○ | ● | ●(eventually) | ◐ |
| Demonstrative value | ◐ | ◐ | ● | ●● | ◐ |
| Complexity | ◐ (layout/assets/generator unbuilt) | ● (high: vision+renderers unbuilt) | ◐ (medium) | ○ (very high) | ● (high: RAG unbuilt) |
| External deps | fonts/PDF engine | vision provider, Figma | file-write/PC operator | many (build+deploy+PC) | embeddings/vector store |
| New authorities needed | 1 renderer | 1-2 | 1 Project + later scaffold | several | 1 knowledge runtime |
| Risks | "professional PDF" over-claim (forbidden) | provider-less vision = mock bait | scaffold needs non-built FS control | scope explosion | un-built RAG temptation |
| # phases to first proof | 2-3 | 3-4 | **1 (spec) + deferred scaffold** | 5+ | 3-4 |
| Proof possible today | partial | weak | **strong (reuses proof spine)** | weak | weak |
| Compatibility w/ current arch | good | medium | **excellent** | low | medium |
| Opens next steps | narrow | design branch | **spec→design→eng→pricing (whole chain)** | all-at-once | knowledge branch |

## 2. Decision: **Option C — scoped to its first provable rung**

**Chosen vertical slice (F41):**
```text
Requirement → governed Project specification (validated PROJECT IR)
            → rendered Document artifact (Markdown + served HTML)
            → human VALIDATION gate → served in UI → ExecutionProof
```
**Code scaffold (the literal "→ scaffold" tail of Option C) is explicitly DEFERRED** to a later phase, because it requires the Controlled Local Computer Operator (file-write), which is NOT_IMPLEMENTED. F41 delivers the *specification* rung only — the part that is fully provable on today's proven infrastructure.

### Why C (scoped) beats the others
- **A (PDF pro):** the only real PDF code is `extractDocument` (pure *extraction*). A professional PDF *generator* with layout/assets/logos is un-built, and the mission explicitly warns never to declare professional PDF done if it isn't. High over-claim risk, narrow downstream value.
- **B (Design→Artifact):** needs a vision provider + real renderers that don't exist → would force mocks, which are forbidden.
- **D (full app):** violates "one verticality"; needs everything unbuilt at once.
- **E (RAG→impl):** knowledge/RAG runtime is NOT_IMPLEMENTED (no embeddings) — building the slice on it would either block or fake it.
- **C scoped:** turns the **most already-proven machinery** (Governor→Gateway inference qwen3:1.7b, single Operator, DataStorePort durability, EventStore/ExecutionProof, ApprovalStore, `DOCUMENT` IR contract, `validateIr`, `/api/runs` vertical path) into a **real deliverable** with **exactly one additive concept** (`PROJECT` IR payload + a Markdown/HTML render rung). It is the highest demonstrative-value-per-new-authority option and it *opens the whole downstream chain* (design, engineering, pricing all consume the PROJECT spec).

## 3. Decomposed target chain vs. F41 scope

```text
USER: "Créer un site web e-commerce de vente de thé."
  ↓  [F41] KELYOS: analyse de la demande (governed, NO-LLM-first → clarify)
  ↓  [F41] Questions / ambiguïtés (CLARIFY route)
  ↓  [F41] Cahier des charges proposé  → PROJECT IR (validateIr)   ◀── deliverable
  ↓  [F41] VALIDATION UTILISATEUR (ApprovalStore gate)             ◀── human-in-loop
  ↓  [F41] Rendered Document artifact (Markdown/HTML) + served     ◀── real output
  ↓  [F41] Proof (RunRegistry+EventStore→ExecutionProof)           ◀── evidence
  ──────────────────────────  F41 STOP-LINE  ──────────────────────────
  ↓  [F42+] Architecture fonctionnelle / technique
  ↓  [F42+] MCD / MLD ; UML / use cases / activity / sequence
  ↓  [F43+] Style direction / wireframe / design → VALIDATION
  ↓  [F44+] Planification / backlog / Gantt / Kanban
  ↓  [F45+] Generation project (scaffold) → tests → QA → deliverable
```
The master 15-step chain (§18) is preserved as the *destination*; F41 cuts it at the first rung that is **genuinely, provably real** today.

## 4. What F41 concretely touches (design-complete, so F41 needn't reinvent)

1. **New additive IR payload** `PROJECT` in `IR_TYPES` + a `project.ts` contract (payload: `goal, requirements[], personas[], scope, constraints[], ambiguities[], deliverables[], acceptanceCriteria[]`), **validated through `validateIr`** — no second root. Guard `14af` (32nd) asserts single Project authority + composition through the base validator + no new dependency edge.
2. **One Operator step** that maps a `UserIntent` → a governed clarify/draft call (existing `/api/ai/demand` deterministic first; `/api/ai/infer` governed if language value is needed) → a candidate `PROJECT` IR.
3. **Deterministic validation**: `validateIr` must pass before the spec can be rendered/persisted; fail-closed with structured issues (reuse `IrIssue` codes).
4. **Persist** the accepted spec + its provenance through `DataStorePort` (durable, tenant-gated) — reusing existing migrations/additive tables only if needed (F41 decides minimal schema; must not add SQL to routes).
5. **Render** the spec to a `DOCUMENT` artifact as **Markdown + served HTML** using the existing `document.ts`/`renderer.ts` contracts extended with a *real, deterministic, no-new-dependency* Markdown serializer (NOT a professional PDF). This crosses the "contract-only → RUNTIME-PROVEN" wall for the Document plane.
6. **Human VALIDATION gate**: presenting the spec opens a PENDING `ApprovalStore` entry; approve/deny recorded as `approval.*` events.
7. **Proof**: the whole run persists to RunRegistry+EventStore; `ExecutionProof` reconstructible read-only.
8. **Serve**: a command path (not the read-model HUD) exposes the artifact; HUD may show an honest "generated spec" bucket. No UI framework change is required for F41 (vanilla can render a link/preview; see ADR).

## 5. Acceptance gates for F41 to call the slice "real"

- `tsc -b --force` EXIT 0; **guards 32/32 green** (31 existing unchanged + 1 new).
- A test drives: intent → PROJECT IR (validateIr ok) → rendered Markdown/HTML (bytes deterministic, hashContent stable) → approval recorded → fresh read-back → ExecutionProof non-null. NO mock provider, NO fabricated PDF.
- If Ollama model / real PG are unavailable in the run env, the affected assertions stay honestly **BLOCKED** (never promoted to PASS), exactly as F30–F33 did.

## 6. What this slice is NOT

Not a full app, not code-gen, not Figma, not voice, not PDF-professional, not agents, not PC control, not self-evolution. It is the single governed vertical that proves the core can produce a real, approved, provable project deliverable — the keystone that makes every later rung (design/engineering/pricing) build on proven ground instead of contract-only claims.
