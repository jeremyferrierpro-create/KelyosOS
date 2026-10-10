# FOUNDATION-40 · 1. PROJECT-VISION — product vision reconciled with real code

> Evidence-first. A contract is never promoted to a runtime proof. `CODE_CHANGE = 0`.

## 1. The target product

KelyOS is being built to operate as an **AI Developer / Web Agency Operator**: given one instruction such as *"Crée un site e-commerce de vente de thé"*, it drives — **under governance and human validation** — the chain idea → analysis → specification → architecture → models (UML/MCD/MLD) → planning → design → code → tests → QA → documentation → quote → deliverable, keeping a proof of every decision, execution and approval.

The 48-item capability list in the F40 mission is a **destination**, not a claim. This document sorts it against what the code actually is.

## 2. Three classes of claim (never conflated)

| Class | Meaning | F40 stance |
|---|---|---|
| **A. Demonstrable capability** | governed AI-Developer: LLM-assisted reasoning, planning, orchestration, tools, memory/context, artifact generation, human validation, controlled execution, proof | Real design target; core spine already RUNTIME-PROVEN for governed inference + durability + proof |
| **B. Extension architecture** | multi-domain, multi-agent, loops, skills, memory, self-diagnosis, supervised improvement | Designable on the existing single authorities; NOT_IMPLEMENTED |
| **C. General AGI** | human-level general intelligence | **NOT PROVEN. The word "AGI" is a product-vision label only. It is never used as technical evidence.** |

## 3. Single command authority (the anti-fragmentation rule)

There must **never** be a separate "Voice KelyOS", "Chat KelyOS", "Agent KelyOS" or "PC KelyOS". Every modality — text, voice, GUI, external API — normalises into the same `UserIntent` and flows into the **same** Operator → Governor → ToolPlaneOperator → DataStorePort → EventStore → ExecutionProof pipeline. Modality is a *front door*, not a *second brain*.

```text
TEXT  ┐
VOICE ┤→ UserIntent → Operator → Governor/Gate → Tools/Run → EventStore → ExecutionProof → HUD
UI    ┘                    ↑
                     Approval (human) ── STOP ≠ CANCEL
```

## 4. Vision ↔ roadmap ↔ code reconciliation (per ambition)

| Ambition (vision) | Roadmap layer | Real code today | Classification |
|---|---|---|---|
| Understand an idea / extract requirements | L1–L2 | `routing` (pure intent) + governed inference exists; **no `UserIntent`→requirements engine** | PARTIALLY PROVEN (inference) / NOT_IMPLEMENTED (requirements plane) |
| Generate a cahier des charges | L3 Project | no Project plane; `DOCUMENT` IR contract only | CONTRACT-ONLY |
| Personas / scope / features | L3 Project | none | NOT_IMPLEMENTED |
| Technical architecture / UML / MCD / MLD | L3/L7 | `GRAPH` IR normalizer (contract), no renderer | CONTRACT-ONLY / PARTIAL |
| Backlog / Gantt / Kanban / planning | L4 Planning | `orchestration.ts` deterministic steps (NO-LLM) exists; no project-plan model | PARTIALLY PROVEN (orchestration) / NOT_IMPLEMENTED (planning artifacts) |
| Design direction / style tile / wireframe / mockup | L5 Vision/Design | `DESIGN` IR normalizer (contract), no vision provider | CONTRACT-ONLY |
| Figma | L5 | discriminant only (`ARTIFACT_TYPES`) | NOT_IMPLEMENTED |
| Generate frontend/backend/DB/migrations/tests | L7 Engineering | builtin tools exist (READ/…); code-gen & file-write not built | NOT_IMPLEMENTED |
| QA / accessibility / security / responsive checks | L7 | `security` pkg; a11y proven *for the HUD only* | PARTIALLY PROVEN (HUD a11y) / NOT_IMPLEMENTED (project QA) |
| Documentation / professional PDF | L6 Documents | `core/document.ts::extractDocument` = pure PDF **extraction**, not generation | PARTIALLY PROVEN (extract) / NOT_IMPLEMENTED (generate) |
| Quotes / deterministic pricing | L8 Business | `business.ts` has CommercialDocument(QUOTE) but no pricing engine | CONTRACT-ONLY |
| Email / social / WhatsApp / messaging | L9 Comms | none | NOT_IMPLEMENTED |
| Local PC control | L10 Computer Operator | ToolPlaneOperator sole door + risk levels exist; no OS adapter | PARTIALLY PROVEN (tool gates) / NOT_IMPLEMENTED (OS control) |
| Dynamic skills (430 library) | L11 Skills | 430 skill dirs observed (legacy-coupled), no registry/router | NOT_IMPLEMENTED |
| Controlled loops | L12 Loop | `loop.ts` compositor (CONTRACT_EXECUTED) + F27 bridge | CONTRACT-EXECUTED (real-world BLOCKED) |
| Self-diagnosis | L13 | none | NOT_IMPLEMENTED |
| Governed self-evolution | L13 | none | NOT_IMPLEMENTED |
| Pilotable by text/voice/UI | L0/L18 | text+UI (vanilla) served; voice contract only | PROVEN (text/UI served) / CONTRACT-ONLY (voice) |

## 5. What "success" means for the vision

Not "KelyOS does all 48 things". Success = **one real vertical** where a user types an idea, gets a governed clarification, approves, and receives a **validated, rendered, served, proof-backed** project specification — and can point to the ExecutionProof showing what ran, where the human approved, and that STOP/CANCEL semantics held. That single loop is what converts the vision from documentation into a product. It is the subject of `FOUNDATION-40-VERTICAL-SLICE.md`.

## 6. Guardrails carried into every later phase

- No capability word without its evidence token (`PROVEN / RUNTIME-PROVEN / CONTRACT-PROVEN / CONTRACT-ONLY / PARTIALLY PROVEN / BLOCKED / NOT_PROVEN / NOT_IMPLEMENTED / INCOMPATIBLE / FUTURE`).
- Hardware ceilings stay honest: **Quadro P2000 5 GB, MAX_PARALLEL=1, MAX_LOADED_MODELS=1, on-demand load, NO-LLM-FIRST, fail-closed**; external fallback only by governance.
- Legacy `OS2/OS2` remains read-only lineage, never a runtime dependency; the `kelyos-*` legacy skills describe old paths (`js/30-engine.js`) and must be rewritten before any real use.
