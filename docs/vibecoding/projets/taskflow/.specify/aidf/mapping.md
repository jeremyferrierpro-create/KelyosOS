# AIDF ↔ Spec Kit Mapping

- Generated: 2026-10-31T12:46:37.668Z
- AIDF constitution hash: `7e402663b3a00a92ff78e8924ca006c21b0c2a7bf9e4319474677631e3af6eb6`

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

