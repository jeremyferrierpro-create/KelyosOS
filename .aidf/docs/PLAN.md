---
doc: PLAN
status: VALIDATED
version: 0.3.0
source: kelyos-repo-audit + audit-remediation-2026-11-29
updated: 2026-11-29
validated_by: jerem
---

# Delivery Plan

> **Status: DRAFT — refreshed 2026-11-29, pending human re-validation.**
> Two planning horizons coexist by design: **Spec Kit** (`specs/REGISTRE.md`,
> `specs/CHANTIERS.md`) is canonical for WHAT is built; this plan tracks the
> **AIDF governance/audit remediation** track and references active chantiers.
> No fabricated dates — owner-driven cadence.

## 1. Current phase

- AIDF workflow phase: `implementation` (`aidf workflow status`, 2026-11-29).
- Active track: **audit remediation** (deep audit 2026-11-29 → phases A–E).
- Milestone: governance baseline secured (git committed, secrets removed,
  evidence chain verified, ops pipeline live, 16/16 release gates PASS).

## 2. Audit remediation phases

| Phase | Objective | Status | Evidence |
|---|---|---|---|
| A — Stabilisation | git baseline commits, secrets untracked, `.gitignore`, config sync, doctor PASS | **done 2026-11-29** | commits `3cf1980`→`7b160e5`, evidence `audit-ffc2bef6` |
| B — Preuves | vitest complet, npm audit, securityAudit config, build, gates testing/security/release | **done 2026-11-29** | 4056 tests/0 fail, next 16.4.6, 16/16 gates PASS (`gate-run-56c4c228`) |
| C — Durcissement | node:crypto client fix, DOMPurify mail, approvals, ops pipeline | **done 2026-11-29** | commits `7d9dc9f`+chore, pipeline ops 4/4 PASS, evidence `verification-96a761e0` |
| D — Documentation | PRD/TRD/PLAN/SECURITY/CHANGELOG/DECISIONS refresh, USECASES/WIREFRAMES/VERSIONS disposition, docs index | **in progress** | this file set |
| E — Moteurs profonds (optionnel) | `aidf requirements`/`security`/`tests` adoption, adapter Devin upstream | proposed — owner decision | audit §9 Phase E |

## 3. Active Spec Kit chantiers (canonical: specs/REGISTRE.md + CHANTIERS.md)

| Chantier | Spec | Status |
|---|---|---|
| Bureau projet / mémoire AIDF / autonomie agent | 063–066 | per REGISTRE |
| Voix : clones VoiceStudio + pipeline vocal (briefing, intentions, dock) | 067, 070–072 | in progress |
| Atelier projet web — livraison pro (brief→CDC→code→docs→PDF→ZIP) | 069, 073 | sc-001..006 proven |
| Dette E2E | 074 | per REGISTRE |

## 4. Work breakdown (audit track)

| ID | Task | Phase | Status | Acceptance |
|---|---|---|---|---|
| T-001 | Commit baseline + hygiene git | A | done | working tree clean, secrets untracked |
| T-002 | Test/build/audit gates PASS | B | done | 16/16 workflow gates |
| T-003 | Security hardening C1–C4 | C | done | pipeline ops PASS, eslint 0 errors |
| T-004 | Docs refresh + re-validation | D | in progress | docs re-VALIDATED by jerem |
| T-005 | Deep engines adoption decision | E | todo | ADR + owner decision |

## 5. Dependencies and critical path

- Docs re-validation (T-004) requires jerem: `aidf docs status <DOC> VALIDATED --by jerem`.
- Phase E depends on owner decision (proportionality vs governance depth).
- Spec Kit chantiers proceed independently under FR-004 admission.

## 6. Risks and mitigations

| ID | Risk | Impact | Mitigation | Owner | Status |
|---|---|---|---|---|---|
| P-R1 | Scope creep / half-finished chantiers | high | Spec Kit + REGISTRE discipline, honest NOT_PROVEN | agent | open |
| P-R2 | Neon remote dependency blocks offline dev | med | accepted; documented (RR-002) | owner | accepted |
| P-R3 | Regressions without hosted CI | med | vitest+tsc+eslint+ops pipeline gate per deliverable | agent | mitigated |
| P-R4 | Secrets remain in git history | high | **closed 2026-11-29** — 770 sessions révoquées (Neon), token supprimé, pas de purge (dépôt local, décision owner) | owner | closed |
| P-R5 | AIDF declared approvals not authenticated (framework limit) | med | documented; upstream feature requested | owner + upstream | open |

## 7. Spec Kit linkage

| AIDF item | Spec Kit artefact | Path | Status |
|---|---|---|---|
| Feature specs (WHAT) | spec/plan/tasks | `specs/<NNN>-*/` (63 features) | canonical |
| Registry index | — | `specs/REGISTRE.md` + `CHANTIERS.md` | canonical |
| Voice rebuild | specs 067, 070–072 | `specs/067-*`, `070-*`… | in progress |
| Web atelier delivery | specs 069, 073 | `specs/069-*`, `073-*` | proven sc-001..006 |

## 8. Change log

| Date | Change | Reason | Decision |
|---|---|---|---|
| 2026-11-13 | AIDF installed, PRD/TRD/SECURITY validated | owner instruction | accepted |
| 2026-11-28/29 | framework-aidf 0.1→0.4.2 committed; audit + remediation A–D | owner instruction « audit poussé » | accepted |
