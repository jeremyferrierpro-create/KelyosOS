---
doc: PLAN
status: VALIDATED
version: 0.2.0
source: kelyos-repo-audit
updated: 2026-11-13
validated_by: jerem
---

# Delivery Plan

> **Status: DRAFT → pending VALIDATED.** Phases derive from `specs/REGISTRE.md`,
> `specs/CHANTIERS.md` and AIDF workflow state — no fabricated dates.

## 1. Current phase

- AIDF workflow phase: `intake` (per `aidf workflow status`, 2026-11-13).
- Milestone: post-cleanup stabilization + governance baseline (AIDF install,
  docs validation).
- Target date: none committed — owner-driven cadence.

## 2. Phases and milestones

| Phase | Objective | Entry criteria | Exit criteria | Status | Evidence |
|---|---|---|---|---|---|
| P-001 | Voice/chatbot legacy removal | owner order | tsc+tests green, no external refs | done | specs/REGISTRE.md, cleanup commits |
| P-002 | MCP connectors phases 2-3 | spec 059 | probes + custom config live | done | spec 028/059, mcp-probe tests |
| P-003 | AIDF installation + docs baseline | owner order | doctor PASS-ish, docs VALIDATED | active | .aidf/docs status |
| P-004 | Dedicated voice/conversation engine | new Spec Kit spec | spec approved then implemented | planned | deferred by owner |
| P-005 | Remaining 100% engines/apps implementation | inventory audit | all catalogue entries honest | planned | catalogue/engines.ts |

## 3. Work breakdown

| ID | Task | Phase | Depends on | Owner | Estimate | Status | Acceptance |
|---|---|---|---|---|---|---|---|
| T-001 | Fill + validate AIDF docs | P-003 | AIDF installed | agent | done | done | docs VALIDATED |
| T-002 | Spec Kit spec for voice engine | P-004 | owner strategy session | agent+owner | — | todo | spec registered |
| T-003 | Implement remaining engines/apps | P-005 | per-domain specs | agent | — | todo | honest catalogue states |

## 4. Dependencies and critical path

- Voice engine (P-004) depends on owner strategic decision — explicitly
  deferred; do not start implementation without spec.
- Everything else gated by Spec Kit admission (FR-004) and AIDF phase gates.

## 5. Risks and mitigations

| ID | Risk | Impact | Mitigation | Owner | Status |
|---|---|---|---|---|---|
| P-R1 | Scope creep / half-finished chantiers | high | Spec Kit + REGISTRE discipline, honest NOT_PROVEN | agent | open |
| P-R2 | Neon remote dependency blocks offline dev | med | accepted; document | owner | accepted |
| P-R3 | Regressions without CI | med | tsc+vitest gate per deliverable | agent | open |

## 6. Spec Kit linkage

| AIDF item | Spec Kit artefact | Path | Status |
|---|---|---|---|
| Connectors feature | spec/plan/tasks | `specs/059-connecteurs-applications-mcp/` (+028 lineage) | implemented phases 1-3 |
| Registry index | — | `specs/REGISTRE.md` | canonical |
| Voice engine | future spec | `specs/<NNN>-voix-*/` | not started (deferred) |

## 7. Change log

| Date | Change | Reason | Decision |
|---|---|---|---|
| 2026-11-13 | AIDF installed, PRD/TRD/SECURITY validated | owner instruction | accepted |
