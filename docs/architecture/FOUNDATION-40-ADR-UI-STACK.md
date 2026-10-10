# FOUNDATION-40 · 9. ADR-UI-STACK — vanilla (4101) vs Vite/React/TS (4150)

> Status: **proposed / accepted-with-deferral**. F40 must **not** migrate the UI. It records the divergence and decides a governed path. `CODE_CHANGE = 0`. No migration without explicit human decision.

## Context

- **Reference roadmap §16:** target UI = **Vite / React / TypeScript** served on the frozen **WEB port 4150**, "présentation seule, jamais autorité".
- **Verified reality:** what actually shipped (F36–F38) is a **vanilla static** UI served by the API on **4101** through an exact-path allowlist (`home.html`/`index.html`/`hud.*`/`state.js`/`design-system.css`). `framework = "none (vanilla HTML/CSS/ES modules)"`. It is RUNTIME-PROVEN *as a read-model* and honest (never upgrades a proof), but it is **INCOMPATIBLE** with the documented stack (F39 gap G2).
- **Ports are frozen:** API 4101, WEB 4150, STT 4104, TTS 4102, Ollama 11434. 4150 is currently unused.

## Options considered

### OPTION A — Keep vanilla as the primary surface
- ● cheapest, already proven/served, zero migration risk, respects "UI is never an authority".
- ○ cannot express the roadmap's componentized cockpit (kanban, Gantt, approvals, agent monitor, design workflow) without growing into an ad-hoc framework.

### OPTION B — Introduce Vite/React/TS on 4150 now
- ● matches roadmap §16; ready for rich project/approval UIs.
- ○ adds a build toolchain + a second served origin now, before any vertical product actually needs it; risk of a *beautiful shell over contract-only capability*; more surface to keep green.

### OPTION C — Hybrid, temporary, trigger-gated  ✅ **RECOMMENDED**
- Keep **vanilla (4101)** as the operating surface **through F41's vertical slice** (a spec→artifact deliverable does not require React).
- Stand up **Vite/React/TS on 4150** *only when* a concrete surface genuinely needs componentization — the first such need is the **approval/action command surface + project/kanban/Gantt visualisation**, which arrives **after** the vertical slice proves the backend chain.
- The 4150 app remains **presentation-only, never an authority**, and must pass a **new UI guard** (no SQL, no provider access, no proof-upgrade; talks only to API command/read endpoints).

## Decision

**Adopt OPTION C.** Defer React; do not migrate now; do not abandon the roadmap's React destination. Bind the migration to an explicit trigger and a guard.

### Trigger for opening the 4150 React surface (all must hold)
1. At least one **RUNTIME-PROVEN** backend vertical exists (F41 slice delivered), so the React app is not a shell over mocks.
2. A concrete UI need appears that vanilla cannot cleanly express: interactive **approvals** + **project planning views** (kanban/Gantt) + **artifact preview/edition**.
3. A human explicitly authorises adding a build toolchain + a second origin (dependency justification, per F40 §29 interdictions).

### Consequences
- **F41:** no UI framework change; vanilla may render a link/preview of the served artifact via a command endpoint.
- **Later phase (proposed F44/F45 area):** introduce `@kelyos/web` Vite/React/TS @ 4150 as its own gated phase with its own guard; keep API 4101 read-model intact.
- Testability: vNext currently has **no** jsdom/Playwright harness for a React app; the React phase must add a UI test harness as part of its DoD.

## Analysis dimensions (as required)

| Dimension | A (vanilla) | B (React now) | C (hybrid, gated) |
|---|---|---|---|
| Cost now | lowest | highest | lowest now, deferred later |
| Benefit now | honest read-model | roadmap-match | no premature toolchain |
| Testability | served e2e exists | needs new harness | adds harness only when needed |
| Maintainability | simple, but grows awkward | componentized | right tool at the right time |
| Compat w/ Operator | fine | fine | fine (UI never authoritative) |
| Voice UI / project viz / kanban / Gantt / approvals / agent monitor / design workflows | weak beyond read-model | strong but premature | strong, reached on demand |

## More rules
- No UI migration without this ADR's trigger being met **and** explicit sign-off.
- UI (either stack) never becomes a state/business authority; the single read-model note `"READ MODEL ONLY"` and the command path separation stay enforced.
