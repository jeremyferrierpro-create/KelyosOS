# AIDF ↔ Spec Kit Mapping

- Generated: 2026-11-28T18:07:01.686Z
- AIDF constitution hash: `af730d529a301cc09fcf02cf17f747ae704bdc7e7486025bb3dca44c7fe323ac`

AIDF owns product-wide durable truth. Spec Kit owns feature-level change artefacts.

| AIDF | AIDF path | Spec Kit | Spec Kit path | Owner |
|---|---|---|---|---|
| constitution | `.aidf/docs/constitution.md` | constitution | `.specify/memory/constitution.md` | AIDF |
| PRD | `.aidf/docs/PRD.md` | spec / requirements | `specs/<feature>/spec.md` | shared |
| TRD | `.aidf/docs/TRD.md` | plan | `specs/<feature>/plan.md` | shared |
| APPFLOW | `.aidf/docs/APPFLOW.md` | spec scenarios | `specs/<feature>/spec.md` | shared |
| UI-UX | `.aidf/docs/UI-UX.md` | design artefacts | `specs/<feature>/design/` | shared |
| BACKEND | `.aidf/docs/BACKEND.md` | contracts / plan | `specs/<feature>/contracts/` | shared |
| PLAN | `.aidf/docs/PLAN.md` | plan + tasks | `specs/<feature>/tasks.md` | shared |
| SECURITY | `.aidf/docs/SECURITY.md` | invariants, requirements, checklists | `specs/<feature>/checklists/security.md` | AIDF |
| CONVENTIONS | `.aidf/docs/CONVENTIONS.md` | constitution / agent instructions | `.specify/memory/constitution.md` | AIDF |

## Rule

Do not copy a fact into both places. A feature spec references PRD requirement IDs; it does not restate the PRD.

