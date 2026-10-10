# FOUNDATION-40 · 10. ROADMAP — realistic forward plan (F41 →)

> Derived from **real dependencies**, not artificial phase-filling. Each phase keeps guards green, adds at most one authority, and upgrades at most one plane from `CONTRACT-ONLY → RUNTIME-PROVEN`. None is started by F40.

## 1. Dependency-ordered spine

```text
FOUNDATION (F01–F39 done: governed spine + durable PG + honest UI + IR contracts)
    ↓
OPERATOR   (F40 done: target architecture + chosen slice + ADR; no code)
    ↓
PROJECT    (F41: additive PROJECT IR + Operator spec step + Document render/serve)   ◀── FIRST VERTICAL
    ↓
FIRST VERTICAL PROVEN  (spec→artifact→approval→proof, end-to-end, no mocks)
    ↓
DESIGN     (F42: architecture/MCD/MLD/UML via GRAPH IR + a real deterministic renderer)
    ↓
ENGINEERING(F43+: requirement→scaffold, needs Controlled FS tool = gated PC-operator)
    ↓
KNOWLEDGE  (F4x: RAG runtime on a certified embedding model, behind Gateway)
    ↓
VOICE      (F4x: STT/TTS runtime on frozen 4104/4102, feeding the SAME UserIntent pipeline)
    ↓
AGENTS     (F4x: agent bundles orchestrated by the single Operator + Skill Registry/Selector)
    ↓
PC OPERATOR(F4x: OS adapters as gated tools behind ToolPlaneOperator)
    ↓
BUSINESS   (F4x: CRM/ERP + deterministic Pricing/Quote engine on the PROJECT spec)
    ↓
COMMUNICATION (F4x: Email/Social/Messaging adapters, EXTERNAL ⇒ always VALIDATION)
    ↓
DIAGNOSIS  (F4x: read-only KelyosDiagnosticEngine over a product that now exists)
    ↓
GOVERNED EVOLUTION (F4x: LoopPolicy + approval-gated, reversible self-improvement)
```

The order is justified: you cannot diagnose/evolve what does not yet exist (needs a vertical); you cannot scaffold (Engineering) before file control is gated (PC Operator) — so Engineering's *code* tail comes after minimal PC-operator groundwork; Design precedes Engineering because the spec→design→code chain consumes artifacts in that order; Knowledge/Voice are enablers placed after the first proven vertical so they enhance a real product rather than stand alone.

## 2. Phase cards (proposed, NOT started)

| Phase | Objective | New authority | Plane upgraded | Guard | Gate/DoD |
|---|---|---|---|---|---|
| **F41** | First vertical slice (Requirement→PROJECT spec→Markdown/HTML artifact→approval→proof→served) | `PROJECT` IR payload (additive) | DOCUMENT (+PROJECT) → RUNTIME-PROVEN | +`14af` (single Project authority) | end-to-end test non-null ExecutionProof; no mock; guards 32/32 |
| **F42** | Architecture & models: functional/technical architecture, MCD/MLD, UML/use-case/activity/sequence | none (GRAPH IR + deterministic Mermaid/text renderer) | GRAPH → RUNTIME-PROVEN | render-through-validateIr guard | diagrams produced as validated artifacts + proof |
| **F43** | Deterministic Pricing/Quote engine on the spec | additive pricing contracts (under business) | BUSINESS(partial: pricing) → PROVEN (deterministic) | calc stays LLM-free; financial⇒VALIDATION | deterministic Quote from RateCard/PricingRules; approval-gated emit |
| **F44** | Planning surface + **UI decision trigger**: kanban/Gantt/backlog views + interactive approvals | possibly none (backend) | Project planning → served | UI guard if 4150 opened | React @4150 opened **only** if ADR trigger met |
| **F45** | Minimal Controlled FS tool (write into a project workspace, sandboxed) as a gated tool | none (ToolRegistry) | PC-Operator(first rung) | no-direct-LLM-to-FS guard | scaffold of the spec into files under approval + proof |
| **F46** | Engineering code-gen behind the Operator (frontend/backend/DB/migrations/tests) | none (tools+skills) | Engineering → partial | operator-sole-door | generated project passes its own tests, proven |
| **F47** | Knowledge/RAG runtime on certified embedding model behind Gateway | none | KNOWLEDGE → RUNTIME-PROVEN | single frontier guard holds | retrieval improves spec; fail-closed on empty |
| **F48** | Voice STT/TTS on frozen 4104/4102 feeding the same UserIntent | none | VOICE → RUNTIME-PROVEN | voice-uses-same-authorities | a voice intent reaches the same approval/proof trail |
| **F49** | Agent bundles + Skill Registry/Selector (deterministic selection) | registry/selector (non-executing) | AGENTS/SKILLS → PROVEN | agent-never-direct-provider | narrow skill set selected for a task; agents via Operator |
| **F50** | Communication adapters (Email/Social/Messaging) — always EXTERNAL/VALIDATION | none | COMMUNICATION → (real only w/ authorized accounts) | external-send⇒approval | documented provider/ToS/quota/cost; no silent send |
| **F51** | Self-diagnosis engine (read-only) | none | DIAGNOSIS → PROVEN | read-only invariant | Findings with evidence, no write surface |
| **F52** | Governed evolution loop (approval-gated, reversible) | none | EVOLUTION → PROVEN | LLM-never-self-promotes | propose→approve→implement→regression→promote/rollback, all proven |

## 3. Cross-cutting prerequisites (do not skip)

- **Reproducible authorized PG + a resident model in CI** so the 45 permanent `DATABASE-REAL`/F29-RT/F30-RT skips can turn green *without* being weakened — this is an infrastructure gate F41 benefits from but must not block on (F41 stays honest-BLOCKED if infra absent).
- **STOP-via-HTTP** gap to close in a governance hardening phase before PC-control/deploy slices (so long-running local ops are interruptible).
- **Permission resolver injection** (make fail-closed strict) before any WRITE/VALIDATION-tier real action.

## 4. Anti-drift rules for every future phase

- One phase, one authority max, one plane upgraded.
- Never implement the 430 skills, all agents, Figma, STT/TTS, WhatsApp, full CRM/ERP, full PC control, or self-evolution *at once*.
- Never add mocks disguised as runtime; never promote a contract to "feature"; never modify OS2 legacy; never use secrets; never add an external dependency without justification.
- 31→N guards only ever **grow**; a phase that would require weakening a guard must **STOP** and document why.
