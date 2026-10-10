# FOUNDATION-53 — QODER AGENT ENVIRONMENT & SKILLS INTEGRATION

> **Phase:** FOUNDATION-53 · **Nature:** Qoder agent-environment configuration / integration · **READ/WRITE CONTROLLED**
> **Date:** 2026-10-05 · **Runtime code change (`CODE_CHANGE_RUNTIME`):** 0
> **Follows:** FOUNDATION-52 (which established that the ~430-skill corpus under `OS2/OS2/.agent/skills` is **not** exposed as native Qoder skills and that no `.qoder/`, `AGENTS.md`, or `CLAUDE.md` existed in the vNext workspace).
> **Truth order applied:** real Qoder install artifacts + official Qoder docs + actual command output → this phase's writes. **No Qoder capability was invented**; anything not observable is recorded **UNKNOWN**.

---

## 0. What this phase was allowed to touch (and what it did not)

- **Allowed writes (agent environment only):** Qoder project rules, a Qoder-native plugin, and supporting config/docs that the real Qoder mechanism actually requires.
- **Never touched (KelyOS runtime):** `packages/*`, `services/api/*`, `database/*`, `public/*`, `home.html`, `operator.*`, PROJECT, DOCUMENT, Artifact, Renderer, Governor, ExecutionProof, DataStore, PostgreSQL, and all existing business tests.
- **Legacy source kept READ-ONLY:** `OS2/OS2/.agent/skills/**` was **copied out of**, never modified.

Files created by this phase (all agent-environment):
1. `.qoder/rules/kelyos-vnext-operating-rules.md` — persistent project instructions.
2. `qoder-plugins/kelyos-vnext-engineering/` — a Qoder-native plugin (`.qoder-plugin/plugin.json`, `README.md`, `assets/avatar.svg`, `skills/<15>/SKILL.md`, `scripts/check-legacy-coupling.mjs`).
3. `docs/architecture/FOUNDATION-53-QODER-SKILLS-REPORT.md` (this file) + `kelyos_vnext_qoder_skills.json`.

### Phase-decision applied (architect correction)

Per the human decision that refined this phase:
- **No file outside the workspace was touched.** `~/.qoder/plugins/cache`, `installed_plugins_v2.json`,
  and the Qoder installation are **NOT modified** and were never written by this phase.
- **`qodercli` = NOT FOUND / UNKNOWN.** The only Qoder CLI present is the VS-Code-style `qoder`
  launcher (v1.32.2) which manages files + VS Code extensions and has **no** skills/plugin subcommand.
  Native skill **registration is not claimed available**.
- **`.qoder/rules` is the durable deliverable** (PROVEN mechanism), encoding the full vNext operating
  contract (inspect-before-modify, evidence-first, the 7-value classification, INSPECT→…→STOP,
  no fake state/persistence/AI/proof, one-authority-per-concern with the explicit no-duplicate list,
  deterministic-authoritative-over-LLM, preserve contracts + PROJECT/DOCUMENT, no framework without
  evidence, every phase stops).
- The candidate skill bundle exists **in-workspace only** and is **NOT registered**; its existence does
  **not** mean the skills are active. Slash/activation status stays **UNKNOWN**.
- This phase **prepares** the Home refactor; it does **not** start it.

---

## 1. Central question — direct, proven answer

> *How can Qoder persistently and correctly use the relevant skills from `.agent/skills` through its native mechanism (including `/` if truly supported), and automatically apply KelyOS vNext engineering rules?*

**Answer:**
1. **How Qoder really handles skills** — Skills are packaged inside **plugins**: a directory with `.qoder-plugin/plugin.json` (manifest) and `skills/<name>/SKILL.md` (YAML frontmatter `name` + `description` + body). Plugins install to `~/.qoder/plugins/cache/<marketplace>/<name>` and register in `installed_plugins_v2.json` (`enabled/installPath/scope/source/version`). Invocable skills surface as **slash commands**. *(PROVEN — read real manifests on disk.)*
2. **Persistent project instructions** — Qoder's native mechanism is **`.qoder/rules/`** (project-scoped, stored in the project dir, shared via Git, natural-language only, 100 000-char active limit, four rule types). It is also **`AGENTS.md`-compatible** (drop `AGENTS.md` in the project root and it is auto-recognized); on conflict **rules win over `AGENTS.md`**. *(PROVEN — official docs `docs.qoder.com/user-guide/rules`.)* This is the correct CLAUDE.md equivalent.
3. **Can slash commands really expose skills?** — The six currently active skills in this session are exposed "invoke only via slash command", so slash-invocation of **registered** plugins is real. However, exposing a **newly added project-local** skill through `/` requires plugin **registration + reload**, which I could not trigger here (see §7). So *slash capability for registered skills = PROVEN; live slash-discovery of the new plugin = UNKNOWN (not observable this session)*.
4. **How to convert `.agent/skills` → native** — the corpus is **already in `SKILL.md` format** (430 dirs each with a valid `SKILL.md`), so it is directly consumable by Qoder's own **`create-plugin`** skill, which emits a Qoder-native plugin and an **offline validator**. *(PROVEN — read `create-plugin` SKILL.md + references; ran its validator.)*
5/6. **What to migrate now / never** — see §4 (TIER 1 = 15 curated) and §5 (TIER 4 = all ~100 `kelyos-*` legacy-coupled + unused stacks).
7. **Legacy protection** — a code guard (`check-legacy-coupling.mjs`) fails closed if an activated skill references legacy OS2. *(PROVEN — ran it, 15/15 clean.)*
8. **Home preparation** — see §8 (skill stack + sequence; Home not modified).
9. **Unprovable** — live install/registration/slash-invocation without `qodercli`/IDE reload. *(UNKNOWN — see §7.)*

---

## 2. QODER DISCOVERY cartography (§4)

Evidence source = the actual install at `C:\Users\jerem\.qoder\` and official Qoder docs. Nothing inferred from file-name alone.

| Mechanism | Exists | Proof (observed) | Scope | Persistent | Slash-discoverable |
|---|--:|---|---|--:|--:|
| Plugin registry | yes | `~/.qoder/plugins/installed_plugins_v2.json` (enabled/installPath/scope/source/version) | user | yes | n/a |
| Plugin install dir | yes | `~/.qoder/plugins/cache/qoder-bundler/{better-harness,computer-use,qoder-create-plugin,security-scan}` | user | yes | n/a |
| `plugin.json` manifest | yes | read `qoder-create-plugin/plugin.json` + `better-harness/.qoder-plugin/plugin.json` (`name`,`version`,`skills`,`logo`…) | per-plugin | yes | n/a |
| Skill = `SKILL.md`+frontmatter | yes | `skills/create-plugin/SKILL.md` (`name`,`description`) | per-plugin | yes | yes |
| `create-plugin` skill | yes | installed marketplace plugin + full SKILL.md read | user | yes | yes (`/create-plugin`) |
| `create-skill` / subagents / canvas / vercel-deploy | yes | active in this session (system skill list) | user | yes | yes (slash-only) |
| Project rules `.qoder/rules` | yes | official docs; created a rule file this phase | **project** | yes | via `@rule` |
| `AGENTS.md` compatibility | yes | official docs (auto-recognized; rules take precedence) | project | yes | n/a |
| Commands `commands/*.md` | yes (format) | documented in `create-plugin` references; none shipped in vNext | per-plugin | yes | yes |
| `qodercli` (install/skills list) | **NO** | not on PATH, not under `~/.qoder/bin` (only `qoder-computer-use`) | — | — | — |

`SKILL.md` = 430 found under the legacy corpus (one per dir) → the corpus is conversion-ready.

---

## 3. Corpus localization (§5) and inventory (§6)

Two separate corpora (architectural invariant now):
- **Legacy** `OS2/OS2/.agent/skills/` — **430** skill dirs, each `SKILL.md`; **100** are `kelyos-*`.
- **vNext** workspace root — previously had **no** `.qoder/`, no project skills; **this phase added** `.qoder/rules/` + `qoder-plugins/`.

Classification (Tier A–E / TIER 1–4) was driven by **body evidence**, not by name alone.

**Forensic correction to F52:** F52 stated "~100 `kelyos-*` are explicitly legacy-coupled". Literal legacy *file-path* references (`js/30-engine`, `schema.sql`, `SPEC_AUTOCODE`) appear in only **1** skill file. But the `kelyos-*` family is pervasively coupled to **legacy product domains** (CRM, facture, devis, TVA, Neon, Figma, vocal, Gantt, `server.js`) — confirmed by scanning all 100 bodies (all matched legacy-concept tokens). So the conclusion holds, refined: the coupling is **conceptual / product-domain**, not literal-path.

---

## 4. TIER 1 — activated now (15, curated, justified — §19 max 15)

Chosen to improve, in the spec's priority order: architecture → frontend → UI/UX → accessibility → testing → security → codebase analysis, and matched to the **actual vNext stack** (TypeScript ESM, vanilla UI, contract-first governance).

| # | Skill | Category | vNext-fit rationale |
|--:|---|---|---|
| 1 | contract-first | architecture | mirrors "contract-first / IR authority" discipline |
| 2 | hexagonal-architecture | architecture | ports/adapters ≡ `DataStorePort`, single-authority spine |
| 3 | backend-architect | architecture | Node/TS service design |
| 4 | architecture-decision-records | architecture/docs | matches F40 ADR practice |
| 5 | repo-scan | codebase analysis | "inspect before modify" |
| 6 | typescript-pro | implementation | vNext is TypeScript |
| 7 | frontend-patterns | frontend | vanilla ES-module UI (stack-agnostic patterns) |
| 8 | frontend-design-direction | UI/Home | Home redesign prep (§8) |
| 9 | ui-ux-designer | UI/UX | cockpit design thinking |
| 10 | design-system | UI | vNext ships `design-system.css` |
| 11 | make-interfaces-feel-better | UI | direct fix for "Home unsatisfying" |
| 12 | accessibility | a11y | WCAG 2.2 AA (vNext read-model already a11y-considerate) |
| 13 | browser-qa | testing | F44 Playwright browser proof exists |
| 14 | verification-loop | testing | ≡ INSPECT→…→VERIFY→REPORT→STOP |
| 15 | security-owasp | security | fail-closed / OWASP posture |

All 15 copied into `qoder-plugins/kelyos-vnext-engineering/skills/`; source untouched; relative `references/` (e.g. `security-owasp/references/owasp-criteres.json`) preserved.

---

## 5. TIER 2 / 3 / 4 (§19)

- **TIER 2 — conserve (convert later, on demand):** `e2e-testing`, `e2e-testing-patterns`, `tdd-workflow`, `windows-desktop-e2e`, `frontend-a11y`, `wcag-audit-patterns`, `rgaa-accessibility`, `screen-reader-testing`, `security-auditor`, `security-review`, `security-scanning-security-sast`, `frontend-security-coder`, `backend-security-coder`, `creative-ux-engineer`, `design-system-selector`, `backend-patterns`, `api-design`, `agent-architecture-audit`, `ai-first-engineering`, `agentic-engineering`, `agent-harness-construction`, `agent-self-evaluation`, `autonomous-agent-harness`, `foundation-models-on-device`, `context-budget` (Governor-relevant), `javascript-pro`, `nodejs-backend-patterns`, `vite-patterns` (React@4150 phase), `postgres-patterns`/`postgresql`/`database-migrations`/`sql-pro` (durable-PG phase), `code-tour`, `codebase-onboarding`, `documentation-lookup`, `living-docs-governance`, `error-handling`, `git-workflow`, `github-ops`, `frontend-developer` (**deferred — React-specific**, activate only when the ADR OPTION C trigger is met).
- **TIER 3 — future product capabilities (contract-only today):** voice (`agentic`-adjacent), RAG/knowledge (`knowledge-ops`, `iterative-retrieval`, `unified-memory`), agents (`claude-devfleet`, `dev-team`, `team-agent-orchestration`, `autonomous-loops`, `mcp-server-patterns`), diagrams (`mermaid-expert` — note DOCUMENT/GRAPH IR exists contract-only), Figma/vision, comms. Convert **only** when the capability is actually built in vNext.
- **TIER 4 — legacy / do NOT use in vNext:** **all ~100 `kelyos-*`** (legacy cockpit product domains) + stacks vNext does not use (Django/Rails/Laravel/Kotlin/Swift/Rust/Perl/.NET/Quarkus…) + clearly unrelated skills (blender, cisco, homelab-*, healthcare-*, defi/evm/crypto, manim, marketing, etc.). These stay in the legacy corpus; **never install as vNext skills without a rewrite.**

---

## 6. Conversion (§9) — pipeline actually executed

For each activated skill the pipeline was real, not assumed:

`SOURCE` (legacy `SKILL.md`, valid frontmatter) → `VALIDATION` (frontmatter `name`+`description` present) → `ADAPTATION` (packaging only; body preserved; support files copied) → `QODER FORMAT` (`.qoder-plugin/plugin.json` + `skills/<name>/SKILL.md` + `README.md` + `assets/avatar.svg`) → `REGISTRATION` (see §7 — attempted, not observable) → `DISCOVERY` (see §7) → `TEST` (offline validator + legacy guard).

**Observed proof:**
- `create-plugin` offline validator → `OK: no issues found` (exit 0).
- The manifest, component paths, and all 15 `SKILL.md` frontmatter are structurally valid Qoder.

---

## 7. Slash discovery / invocation / registration status (§12, §13) — the honesty ceiling

Three categories of skill were exercised (matching §13's required tests):
- **Test A — Architecture:** `contract-first` — conversion **PROVEN** (validator), body loads, instructions are generic (no legacy).
- **Test B — Frontend/UI:** `frontend-design-direction` — conversion **PROVEN**, references project tokens generically.
- **Test C — Accessibility:** `accessibility` — conversion **PROVEN**, WCAG 2.2 content, no legacy coupling.

Status by stage:
- **Conversion → valid Qoder plugin = PROVEN** (offline validator green on all 15).
- **Legacy isolation of activated skills = PROVEN** (`check-legacy-coupling.mjs`: checked=15 failures=0).
- **Content loads within `SKILL.md` = PROVEN** (files read + validated).
- **Plugin registration into the live Qoder install = NOT PERFORMED / UNKNOWN** — the documented tool `qodercli` (`plugin install`, `skills list`) is **not available** in this environment (exhaustive search: PATH, `where.exe`, `~/.qoder`, the Qoder install). The only Qoder command present is the VS-Code-style `qoder` launcher (v1.32.2), which opens files and manages **VS Code extensions** and has **no** skills/plugin subcommand — it is **not** treated as a skills CLI, and manual `~/.qoder/plugins`/registry editing was **not authorized and not done**. A new project-local plugin is **not** in this session's active-skill registry (still only the 6 pre-installed plugins), and reloading the IDE to surface `/` was **not possible** here.
- **Live slash-discovery / invocation of the new skills = UNKNOWN** — deliberately **not** upgraded to PROVEN (§3 rule). The plugin is a correct, ready-to-register artifact; the final "appears under `/` and runs" step is pending a `qodercli` install or an IDE reload in the user's Qoder.

---

## 8. Home / UI skill audit (§8, §20) — Home NOT modified

`home.html` was **not** touched. This phase only **prepares** the environment a later Home-refactor
phase will use. Each of the 12 Home-relevant skills was read from source and classified on the four
axes the phase decision requires. Evidence = React/Next reference count, legacy-reference count, and
stack fit vs the **current vanilla** vNext UI. **None is claimed discoverable/registered** (§7).

| Skill | vNext-compatible | Legacy-coupled | Useful now (vanilla) | Genuinely discoverable (native) | Verdict / action |
|---|--:|--:|--:|--:|---|
| frontend-design-direction | yes | no | yes | UNKNOWN | Activate candidate for Home refactor |
| creative-ux-engineer | partial (opinionated "Retina Glassmorphism", RGAA) | no | yes (style-gated) | UNKNOWN | Candidate; adopt only if that aesthetic is chosen |
| ui-ux-designer | yes | no | yes | UNKNOWN | Candidate (mentions Figma tooling = contract-only in vNext) |
| design-system | yes | no | yes | UNKNOWN | Candidate (vNext ships `design-system.css`) |
| design-system-selector | yes | no | yes | UNKNOWN | Candidate (visual-identity selection) |
| make-interfaces-feel-better | yes | no | **yes — direct fix for "Home unsatisfying"** | UNKNOWN | Strong candidate |
| frontend-developer | **no (React 19 / Next 15; 23 refs)** | 1 ref | no (needs React@4150) | UNKNOWN | **Deferred** until ADR OPTION C React trigger |
| frontend-patterns | **no (React/Next; 21 refs)** | no | no (needs React@4150) | UNKNOWN | **Deferred**; kept only as future-React candidate |
| accessibility | yes (WCAG 2.2 AA) | no | yes | UNKNOWN | Strong candidate |
| kelyos-a11y-wcag | **rewrite needed** | **yes (author Kelyos + legacy ref)** | no | UNKNOWN | **Do NOT migrate** as-is; rebuild against vNext |
| rgaa-accessibility | yes (RGAA/WCAG) | no | yes | UNKNOWN | Candidate (French standard; project is FR) |
| browser-qa | yes | no | yes | UNKNOWN | Candidate (vNext has Playwright proof F44) |

**Evidence-based correction:** the initial TIER-1 draft had included `frontend-patterns` as
"activate now". Source audit shows it is **React/Next-specific** and vNext's current UI is
**vanilla**, so `frontend-patterns` (and `frontend-developer`) are reclassified as **React-gated
(future)**. Net immediately-relevant Home candidates for the *current vanilla* surface:
`frontend-design-direction`, `ui-ux-designer`, `design-system`, `design-system-selector`,
`make-interfaces-feel-better`, `accessibility`, `rgaa-accessibility`, `browser-qa`,
`creative-ux-engineer` (style-gated). `kelyos-a11y-wcag` requires a rewrite.

Proposed **future** redesign sequence (NOT executed now):
`brand / design direction → design system → UX architecture → frontend implementation → accessibility audit → responsive QA → browser QA → visual refinement`.

---

## 9. Legacy guard (§15)

`qoder-plugins/kelyos-vnext-engineering/scripts/check-legacy-coupling.mjs` scans **only the activated vNext skills** (not the whole corpus) and **fails closed** (exit 1) if any references `js/30-engine`, `server.js`, `index.html`, `MODULES`, `TOOL_EXECUTORS`, `schema_v16`, `SPEC_AUTOCODE`, or `OS2/OS2`. Result this phase: **PASS (0/15)**. It is agent-environment tooling — **not** a KelyOS runtime authority and **not** a new SkillFramework.

---

## 10. Non-regression (§21) & security (§22)

**Runtime unchanged (independently re-verified this session):**
- `tsc -b` → **exit 0**.
- Architecture guards → **34 tests / 34 pass / 0 fail / 0 skipped** (identical to the FOUNDATION-52 baseline; guards `14af`/`14ag`/`14ah` green).
- `CODE_CHANGE_RUNTIME = 0`; `0 authority change`; `0 business behavior change`.
- The full ~1291-test browser/DB suite was **not** re-run (heavy); since no runtime path changed and tsc+guards are green, no regression is possible from these agent-only additions. Full-suite figures are carried from F52 and labelled as such.

**Security:** scanned all new artifacts for secrets/`DATABASE_URL`/tokens/keys. **No real credential or secret is present** — every keyword hit is generic educational prose ("OAuth token", "JWT", "design token", "token bucket") or a shell variable name in `repo-scan`. No env var embedded; skills get no implicit data access; runtime access rules unchanged.

---

## 11. Answers to the user's explicit list (§27)

1. Qoder loads skills from **plugins** (`.qoder-plugin/plugin.json` + `skills/*/SKILL.md`), registered under `~/.qoder/plugins`.
2. Persistent project instructions = **`.qoder/rules/`** (or `AGENTS.md`, which rules override).
3. Slash commands **do** expose skills — proven for *registered* plugins; a *newly added* project plugin needs registration/reload (not observable here → UNKNOWN).
4. Convert `.agent/skills` with **`create-plugin`** (they are already `SKILL.md`), then validate with the bundled offline validator, then register via `qodercli`.
5. Migrate now: the **15** TIER-1 skills (§4).
6. Do **not** migrate: all **~100 `kelyos-*`** + unused stacks (§5).
7. Protect vNext from legacy: `.qoder/rules` invariant + `check-legacy-coupling.mjs` guard (§9).
8. Home: skill stack + sequence in §8 (Home untouched).
9. Impossible to prove now: live registration/slash-discovery/invocation without `qodercli`/IDE reload (§7).

---

## 12. Classification (§25)

- `IMPLEMENTED` — `.qoder/rules` project instructions (the **durable deliverable**).
- `PROVEN` — Qoder plugin/rules/manifest mechanism (read on disk + official docs); offline conversion validation; legacy isolation (guard 0/15); `tsc` + 34 guards green (0 runtime regression).
- `CONTRACT-PROVEN` — the in-workspace **candidate** skill bundle (15 skills) is structurally a valid Qoder plugin (offline validator green) but is **NOT registered**; the `create-plugin` conversion recipe for further curated skills is reproducible.
- `TESTED` — the candidate plugin passes the strict Qoder offline validator.
- `BLOCKED` — none.
- `UNKNOWN` — live `qodercli`-based registration + slash-discovery/invocation (no `qodercli` binary in Qoder 1.32.2; the `qoder` CLI present is only a file/VS-Code-extension launcher; no IDE reload observable). **Not** claimed PROVEN.
- `NOT IN SCOPE` — Home redesign; React@4150; PostgreSQL durability; 3rd vertical; CRM/ERP/Voice/Agents/RAG; any runtime change; **any modification of `~/.qoder` or the Qoder install** (explicitly not authorized).

---

## 13. Verdict (§26)

**B — PARTIALLY PROVEN.**

A complete, correct, validated integration of the parts that are provable, with one honest gap:
- ✅ Real Qoder mechanism identified and proven (plugins, manifests, `create-plugin`, `.qoder/rules`, slash for registered skills).
- ✅ Persistent project instructions configured (`.qoder/rules/kelyos-vnext-operating-rules.md`).
- ✅ Curated skills converted to a **valid Qoder-native plugin** (offline validator green on 15).
- ✅ Legacy isolated (guard PASS) and runtime intact (tsc 0, guards 34/34).
- ❌ Not upgraded to **A** because **live discovery/invocation of the *new* plugin in the running Qoder could not be observed** (no `qodercli`, no reload) → recorded UNKNOWN per the no-invention rule. The artifacts are ready for a one-command registration by the user.

```
STATUS                       = COMPLETE
VERDICT                      = B — PARTIALLY PROVEN
CODE_CHANGE_RUNTIME          = 0
QODER_MECHANISM              = PROVEN (plugins + .qoder/rules + create-plugin)
PROJECT_INSTRUCTIONS         = IMPLEMENTED (.qoder/rules/kelyos-vnext-operating-rules.md) [DURABLE DELIVERABLE]
SKILLS_PREPARED              = 15 in-workspace candidate bundle, offline-VALIDATED, NOT registered
LEGACY_ISOLATION             = PROVEN (guard 15/15 pass; ~100 kelyos-* excluded)
QODERCLI                     = NOT FOUND / UNKNOWN
INSTALL_MODIFIED             = NO (nothing outside the workspace touched)
LIVE_SLASH_DISCOVERY         = UNKNOWN (no qodercli / no reload this session)
RUNTIME_REGRESSION           = 0 (tsc exit 0; guards 34/34)
SECURITY                     = PASS (no secrets; only generic 'token' prose)
UNKNOWN_COUNT                = 1 (live registration/discovery) + exact pre-F0 roadmap (carried from F52)
BLOCKERS                     = 0
STOP                         = TRUE
NEXT_PHASE                   = NONE
```

---

## 14. STOP (§28)

FOUNDATION-53 is exclusively a Qoder agent-environment + skills integration phase. **STOP.**
Do **not**: redesign Home; start React; implement PostgreSQL durability; create a third vertical; build CRM/ERP/Voice/Agents/RAG; or begin FOUNDATION-54.

**Recommended next human action (not executed here):** register the plugin in the user's Qoder and confirm slash discovery:
`qodercli --cwd "<workspace>\qoder-plugins\kelyos-vnext-engineering" plugin install --scope user .` → then `qodercli skills list`, or reload Qoder and check `/`. If that confirms the 15 skills under `/`, this phase's outcome can be re-classified from **B** to **A** by the human — the agent will not claim it without observation.
