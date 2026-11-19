---
name: aidf
description: Use AIDF (AI Development Framework) governance for Kelyos development — context selection, phase workflow, evidence, document statuses. Invoke at session start for any development task, and before/after implementing changes.
---

# AIDF — AI Development Framework (Kelyos)

AIDF is installed at `.aidf/` and governs HOW work is done. Spec Kit (`specs/`,
`.specify/`) remains the canonical source of truth for WHAT is built.

## Always-on rules

1. At session start for dev work: run
   `node .aidf/bin/aidf.mjs context --task "<user request>"` and read the
   documents/skills it selects, in the order given.
2. Read `.aidf/AIDF.md` and `.aidf/docs/constitution.md` before modifying code.
3. Never print secrets; never claim PASS without evidence
   (`node .aidf/bin/aidf.mjs evidence add/capture`).
4. Documents in `.aidf/docs/` carry statuses — respect BLOCKED/OUTDATED.
5. Security policy: no command execution / network beyond what the task needs;
   human approval required for security and release decisions.

## Commands

```powershell
node .aidf/bin/aidf.mjs doctor                     # health check
node .aidf/bin/aidf.mjs context --task "..."       # select docs+skills for a task
node .aidf/bin/aidf.mjs workflow status            # current phase + gates
node .aidf/bin/aidf.mjs workflow enter <phase>     # intake|discovery|specification|planning|implementation|testing|security|release
node .aidf/bin/aidf.mjs validate --phase <p> --kind exit --allow-exec
node .aidf/bin/aidf.mjs evidence list|capture|add|verify
node .aidf/bin/aidf.mjs docs list|show|status <DOC> <STATUS> --by <name>
node .aidf/bin/aidf.mjs skills list|validate|show <id>
node .aidf/bin/aidf.mjs speckit status|init|sync
```

## Skill files

Selected skills live in `.qoder/skills/<name>/SKILL.md` (storage adapter is
"qoder"; Devin consumes them via `aidf context` output — read the SKILL.md it
points to and follow it). Framework sources: `.aidf/framework/assets/skills/`.

## Exit codes

0 success · 1 failure/refusal · 2 conflict/contradiction.
