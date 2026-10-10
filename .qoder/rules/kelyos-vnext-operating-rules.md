# KelyOS vNext — Agent Operating Contract (Always Apply)

> Qoder project rule (`.qoder/rules`) — the durable KelyOS vNext equivalent of `CLAUDE.md`/`AGENTS.md`.
> Natural language only. Rules here take precedence over `AGENTS.md` on conflict.
> These are **operative rules for the coding agent**, not project documentation.

## 1. Two trees — never confuse them (architectural invariant)

- **KelyOS vNext** = workspace root: `packages/*`, `services/api`, `database/migrations`,
  `docs/architecture`, `tests`. npm-workspaces TypeScript ESM monorepo (Node ≥22), single
  `node:http` server on port **4101**. A **governed runtime foundation**.
- **Legacy OS2** = `OS2/OS2/` — original vanilla-JS agency cockpit (`index.html`, `server.js`,
  Neon `schema*.sql`, `js/30-engine.js`, `SPEC_AUTOCODE.md`). A **separate git repo**.
- vNext is a **rebuild, not a migration**. Never apply legacy paths/registries (`MODULES`,
  `TOOL_EXECUTORS`) or module assumptions to vNext. Legacy `.agent/skills` and `OS2/OS2/**` are
  **READ-ONLY** unless a task explicitly targets them.

## 2. Inspect before modify

- Read the real code, tests, config, and git state first. Establish the current authority for the
  concern you are touching before changing it.
- Never infer behavior from a file name, a report, or memory. Verify against the source.

## 3. Evidence-first truth order

- Truth order: **CODE / TREE / CONFIG / TESTS / GIT → FOUNDATION reports → design docs → comments**.
- A report saying `STATUS=COMPLETE` does **not** prove the capability still exists; re-check the code.
- If something cannot be proven, say **UNKNOWN**. Never upgrade a hypothesis to `PROVEN`.

## 4. Classification vocabulary (use exactly these)

`IMPLEMENTED · PROVEN · CONTRACT-PROVEN · TESTED · BLOCKED · UNKNOWN · NOT IN SCOPE`

- `test-passed ≠ production`, `contract ≠ runtime`, `runtime ≠ durable`.
- **No fake state, no fake persistence, no fake AI, no simulated proof.**
- PostgreSQL durability is architecture-ready but **durable-on-demand = BLOCKED** (environmental);
  never relabel `BLOCKED` as `IMPLEMENTED`.

## 5. One authority per concern; no duplicate authority

- Do not add a duplicate or shadow authority. Explicitly forbidden second instances: a second
  **Governor**, **ApprovalStore**, **Artifact** builder, **Renderer**, **ExecutionProof**
  deriver, **DataStore**, or **IR root/validator**.
- The governed spine authorities are: IR root (`KelyosIr`), `validateIr`, `hashContent`,
  `ResourceGovernor` admission, `AIGateway` (single frontier), `ModelReservationLedger`,
  `ApprovalStore`, `ToolPlaneOperator`/`ToolExecutor`, `buildArtifact` (F22), `renderArtifact` (F23),
  `deriveExecutionProof` (`execution-spine.ts`), `DataStorePort`, `postgres/pool.ts` (only DB seam),
  single `createServer` (`server.ts`).
- Fail-closed. No placeholder "success".

## 6. Deterministic logic is authoritative over probabilistic LLM output

- The LLM is **never** an authority. Tenant/decision/identity are runtime-owned; forbidden fields
  fail closed. Deterministic governance/validation/proof derivation outranks any model suggestion.

## 7. Preserve contracts and proven vertical slices

- Keep existing contracts (IR planes) and the **proven vertical slices PROJECT and DOCUMENT**
  intact unless a task explicitly and justifiably evolves them.
- Additive evolution over rewrite; re-scope zero-consumer/authority scans when a sanctioned
  runtime consumer is added.

## 8. No architectural expansion without evidence and justification

- No new framework/abstraction without demonstrated need (the two-consumer rule).
- Do not create a KelyOS **runtime** skill/agent framework (no `SkillFramework`, `AgentFramework`,
  `CapabilityEngine`, `UniversalSkillManager`). Agent skills belong to the Qoder engineering
  environment, never to the KelyOS runtime.

## 9. FOUNDATION workflow and mandatory stop

- Per task: **INSPECT → PLAN → IMPLEMENT → TEST → VERIFY → REPORT → STOP**.
- A FOUNDATION phase has one precise objective, does not bleed into the next, must produce a written
  report + explicit verdict, and **must stop after its report and verdict**. Prefer precision over a
  fabricated "A".
- Non-regression: after any change under the vNext tree, `tsc -b` + architecture guards + tests must
  stay green (currently 34 guards, `14a`–`14ah`). Agent-environment work (Qoder rules/plugins/skills)
  must not touch `packages/*`, `services/api/*`, `database/*`, `public/*`, or business tests.
