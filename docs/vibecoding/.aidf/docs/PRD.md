---
doc: PRD
status: DRAFT
version: 0.1.0
source: aidf-template
---

# PRD — vibecoding workspace (AIDF 0.1.0)

## 1. Problem statement

Jeremy Ferrier (web developer, complete 2026 curriculum incl. CNIL/RGPD
certification) needs a governed environment where AI-assisted development is
evidence-based by default: projects must be started, built and released under
AIDF with provable gates, without the framework imposing architecture or
touching user files.

## 2. Goals

- G1: One command installs governance into any project (measured: 135 files,
  `created=135 ... conflicts=0`, idempotent re-run `created=0`).
- G2: The owner's curriculum is a first-class knowledge corpus, indexed
  selectively and legally safe (MODULES → 321 course docs, secrets excluded).
- G3: Qoder IDE is the primary interface (rules + 13 skills + orchestrator
  agent installed; runtime activation is a documented manual step).
- G4: Future web projects (PHP/JS/SQL stacks) start under gates, with PRD
  fed by the « cahier des charges » method taught in the curriculum.

## 3. Non-goals

- No deployment/hosting service, no publication pipeline, no UI dashboard.
- No reading of secret material — ever (policy, not feature).
- No mass-copying of the MODULES corpus into projects (index-only).

## 4. Requirements

| ID | Requirement | Status today |
|---|---|---|
| FR-1 | `aidf install/init/update/uninstall` with manifest, hashes, backups, conflicts | DELIVERED (43/43 tests → 44/44 avec regression `frozen`) |
| FR-2 | 16 gates / 8 phases, exit contract 0/1/2 | DELIVERED |
| FR-3 | Hash-chained evidence + human approvals `--by` | DELIVERED |
| FR-4 | Context selection (always-on + phase + keywords) | DELIVERED |
| FR-5 | Spec Kit integration without duplication (init/sync/mapping) | DELIVERED |
| FR-6 | Resource registry with licence gating; MODULES corpus index-only | DELIVERED (lock 2026-10-31) |
| FR-7 | Qoder adapter: rules/skills/agent/hooks; runtime checks NOT_PROVEN until human proof | DELIVERED (contract) / NOT_PROVEN (runtime) |
| FR-8 | Curriculum-derived knowledge baseline feeding future projects | DELIVERED (`web-dev-baseline.md`, activation rules RGPD/SEO/Merise) |
| FR-9 | User documents are never rewritten by update (frozen) | DELIVERED (regression test + restoration) |

## 5. Personas

- **Jeremy Ferrier (owner/sole developer)**: student-level-to-junior courses
  complete; develops on Windows 11; controls by command (`aidf … --json`).
- **Future project chartered members**: none yet; AIDF will govern their work.

## 6. Success metrics (grounded)

- 44/44 automated tests pass; demo E2E conflict/dry-run/uninstall behaviours
  verified (see `aidf/docs/aidf/VALIDATION.md`).
- Host doctor: all checks PASS except runtime NOT_PROVEN (by design).
