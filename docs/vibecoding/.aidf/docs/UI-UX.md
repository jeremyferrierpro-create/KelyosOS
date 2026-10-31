---
doc: UI-UX
status: DRAFT
version: 0.1.0
source: aidf-template
---

# UI-UX — vibecoding workspace

## Scope decision

This workspace's product surface is a **CLI** (~16 verbs) plus IDE artifacts
(rules/skills/agent). There is no graphical UI to design in 0.1.0.

- UX is specified as command-line ergonomics: `--json` everywhere, actionable
  error messages (e.g. `speckit init` BLOCKED message names the exact
  `--specify-force` remedy), 0/1/2 exit contract, no architecture-imposed UI.
- When a *web project* is created in this workspace, its UI-UX work is governed
  by that project's own `.aidf/docs/UI-UX.md`, seeded by the curriculum's
  UX/mockup method (`resources/MODULES/CONCEPTION/`: maquettage, graphisme,
  SEO).

## Status

`UI-UX` is `NOT_APPLICABLE` for AIDF 0.1.0 as a whole. The status is set by
the owner with the reason recorded (`aidf docs status UI-UX NOT_APPLICABLE
--note "CLI-only product surface"`).
