---
doc: constitution
status: DRAFT
version: 0.1.0
source: aidf-template
---

# Project Constitution — vibecoding (Jeremy Ferrier)

> Ratified by: Jeremy Ferrier (owner)
> Ratification date: 2026-10-31
> Amendment procedure: any article may be amended by a recorded decision in
> `.aidf/docs/DECISIONS.md`, confirmed by the owner (`aidf evidence add
> --human --by Jeremy`).

This workspace hosts the **AIDF framework** (AI Development Framework v0.1.0),
the owner's complete web-developer curriculum (`resources/MODULES/`, ~321
course documents indexed, index-only), curated reference repositories
(resources/spec-kit, resources/skills, resources/superpowers,
resources/agent-rules-books) and the future web/software projects governed by
AIDF (`projets/*`).

## Article I — Evidence over assertion

A claim about behaviour, quality, security or completeness must be backed by a
verifiable artefact: a command and its output, a test result, a file diff, a
review record, or a human decision. Declarations by an agent are not evidence.

- A simulated test is not a real test.
- A mock is not an integration.
- Documentation is not implementation.
- A file's presence is not proof that a mechanism is activated.

## Article II — Inspect before modifying

Before changing any file or mechanism, read what exists (code, config, docs)
and check for local intent (comments, `git status`). This workspace is not a
git repository yet; intent evidence comes from dates, notes and the AIDF
manifest.

## Article III — Ownership and non-overwrite

AIDF-owned files are tracked in `.aidf/manifest.json` with SHA-256 hashes.
Anything not recorded there (incl. the whole `MODULES/` corpus and the
`resources/` clones) is user property: never modified, never overwritten,
never moved by an agent.

## Article IV — Secrets and personal data

Material in `resources/MODULES/` includes lab files containing secrets
(`.env`, `*.pem`) and a real company project (`STAGE/`). They are excluded
from the resource registry and are never read, printed, copied or committed.
Personal-data work in future web projects follows the owner's CNIL/RGPD
training (privacy by design, data minimisation, consent, retention limits).

## Article V — Opt-in execution and network

Commands run by agents only with `--allow-exec` or
`security.allowCommandExecution=true`; network access only with explicit
human authorization. No remote push or publish of anything in this workspace
without a recorded authorization from the owner.

## Article VI — Status honesty

Documents and gates carry statuses (`DRAFT`, `VALIDATED`, `BLOCKED`,
`OUTDATED`, `NOT_APPLICABLE`; gates `PASS`, `BLOCKED`, `FAIL`, `NOT_PROVEN`,
`NOT_APPLICABLE`). Nothing is upgraded to PASS/VALIDATED without recorded,
chainable evidence. Qoder runtime activation remains NOT_PROVEN until a human
session proves it.

## Article VII — Adapt, never impose

AIDF adapts to each project; it never decides the project's stack or
architecture. Curriculum material (PHP, JS, SQL, conception, RGPD…) informs
conventions but never silently overrides a project's own decisions without a
recorded decision.
