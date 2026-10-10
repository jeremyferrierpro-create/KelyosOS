# FOUNDATION-38 — KELYOS MAIN EXPERIENCE / HOME SURFACE

**Phase:** FOUNDATION-38
**Status:** COMPLETE
**Verdict:** A-COMPLETE / HOME RUNTIME-PROVEN / VISUAL VALIDATED (real screenshots captured + inspected)
**Stop:** TRUE — FOUNDATION-39 NOT STARTED

---

## 0. Protocol

`AUDIT → COMPRÉHENSION → SPÉCIFICATION → DESIGN IR → IMPLÉMENTATION MINIMALE → TESTS → VALIDATION VISUELLE → RAPPORT → STOP`

Nothing was implemented before F36/F37 and the historical sources were re-audited (§1–§2).

---

## 1. Mission (and the F36/F37 problem this fixes)

F36 built a functional HUD; F37 re-skinned it with the historical Design System tokens. Human
validation found the result still read as **"une interface de configuration / contrôle du système
IA"**, not the product's main experience.

FOUNDATION-38 delivers the **KelyOS HOME EXPERIENCE**: an immersive, full-screen, glassmorphism
landing surface **centred on the orb + clock + voice presence**, where the HUD/controls are
secondary. It must stay connected to the **real backend states** and the **historical Design
System**, without inventing runtime, secrets, or an OS2 dependency.

---

## 2. Audit before modify

### 2.1 What F36/F37 already had (kept)
- Read model `GET /api/hud` (secret-free projection of real authorities).
- `state.js` pure helpers (`visualState`, `buildViewModel`) — 7 visual buckets, non-upgrading.
- `design-system.css` — the single token authority extracted from the legacy `kelyos.css`.
- Static serving from an **exact-path allowlist** (no filesystem walk).

The F37 tokens were **audited and confirmed correct** (§12) → **kept unchanged**; only *hero-orb
sizing/glow tokens* were added (no new identity colour).

### 2.2 Historical reference (read-only, `OS2/OS2/`)
- `.kelyos-orb` signature (`kelyos.css` 909–1006): specular highlight (35%/35%), teal→indigo body,
  conic "thinking" spin, expanding ring. Formalised into hero tokens, **not copied**.
- The historical centre "hero" orb is a WebGL visualizer (legacy `thinking-orbs`). Importing it would
  add a runtime dependency and violate §18 → its **look is recreated in pure CSS/SVG**.
- 6 user-provided reference mockups (SYNERGY/AURORA/GENESIS/SIRIUS) calibrated the target: giant
  plasma orb + big clock + near-invisible 3-slot chrome + glass subtitle bar + circular mic.

---

## 3. What was built (the Home)

New vanilla files under `services/api/public/` (no framework, no bundler, no 3D runtime — §13/§18):

| Region | Spec | Implementation |
|---|---|---|
| Full-screen stage, no main scroll | §4 | `body{position:fixed;inset:0;overflow:hidden}`, ambient depth |
| Top-left AI badge (`model` + `● READY`) | §5 | driven **only** by real `/api/hud` `ai.state`; never a fabricated READY |
| Top-centre DATE + HEURE (real) | §5 | `home.js` renders real local time, ticks every second |
| Top-right Settings + Menu icons | §5 | two floating glass icon buttons (gear + hamburger) |
| **Hero orb** (dominant) | §6 | `--kelyos-hero-size` 46vmin; layered glass + specular + conic filaments + bright rim + halo + orbiting rings + particles |
| Orb visual states | §7/§15 | `homeVisualState()` → IDLE / THINKING (real run only); TIME = real clock; LISTENING/SPEAKING never auto |
| Audio-reactivity | §8 | **CONTRACT-ONLY** — waveform is `display:none` unless a real audio state exists (none) |
| Transcription zone | §9 | transparent glass, `hidden` when empty, honest text only |
| Microphone | §10 | single circular glass action; press reveals an honest "Voice is CONTRACT-ONLY" notice; never fakes listening (`aria-pressed` stays false) |
| Settings / Menu | §11 | full-screen glass overlays (dialog, focus-trap, Esc); **no CRM/ERP implemented** |

**Routing** (`server.ts`): `/` and `/home` → Home; the F36/F37 control surface is relocated to
`/hud/` and `/control` as a **secondary** surface, reachable from the Home Menu. The change is a
2-line-style allowlist extension — **no new backend authority**.

---

## 4. Architecture (unchanged discipline)

```
BACKEND STATE  →  VISUAL STATE  →  RENDERING
 (authorities)     (state.js,        (home.js +
  /api/hud)         pure, total,      home.css)
                   non-upgrading)
```

- The Home is a **read model only**; it never invents a business state (§14/§15).
- THINKING requires a real `developmentLoop.activeRun`; with none, the orb stays IDLE.
- The single-loop-consumer guard (only `development-loop.ts` may touch loop contract tokens) is
  preserved — `server.ts` only edited its static allowlist.

---

## 5. Honesty guarantees (verified)

| Capability | Home presentation | Real backend state | Honest? |
|---|---|---|---|
| AI core | `qwen3:1.7b · READY` (dot) | READY **only** because local Ollama actually reports it | ✅ |
| Persistence | (not shown on Home) | memory → `NOT_PROVEN` | ✅ never claims durable |
| Voice | `CONTRACT ONLY` tile; mic → honest notice | `CONTRACT-ONLY` | ✅ |
| Vision / Development | `CONTRACT ONLY` tiles | `CONTRACT-ONLY` | ✅ |
| CRM / ERP / Production | `NOT IMPLEMENTED` tiles | `NOT_IMPLEMENTED` | ✅ |
| Governor | (control surface) | `RUNTIME-PROVEN` | ✅ |
| Audio reactivity | waveform hidden | no audio pipeline | ✅ CONTRACT-ONLY |

The Browser validation confirmed: **no fake READY, no fake listening, no fake visualiser,
`aria-pressed` never lies, inert `<div>` tiles for unimplemented surfaces.**

---

## 6. Tests (added; none weakened)

**Unit — `tests/unit/foundation-38-home.test.mjs` (F38-U01..U09):** token-driven Home sheet;
load order; `homeVisualState` honesty (THINKING only from a real run; never LISTENING/SPEAKING);
`buildHomeViewModel` never upgrades + audio CONTRACT-ONLY; no OS2 / no 3D runtime / no remote
asset; no secret; waveform gated + reduced-motion; mic honest; `HOME_VISUAL_STATES` = §15.

**E2E — `tests/e2e/foundation-38-home.test.mjs` (F38-E01..E07):** `/` serves the Home; Home assets
served; control surface still reachable at `/hud/` + `/control`; the Home consumes the SAME honest
read model (memory → NOT_PROVEN, voice CONTRACT-ONLY, no active run); static markup makes no fake
runtime claim; traversal refused; no OS2/remote reference.

**Route relocation (substance preserved):** F36-E07 and F37-E02 previously asserted `GET /` was the
control surface. Because `/` is now the Home, those two assertions were re-pointed to `/hud/` — the
exact same checks (status, content-type, `KELYOS`, `/hud/hud.js`, load-order, secret scan). No
assertion was removed, disabled, or loosened.

---

## 7. Regression

| Run | Tests | Suites | Pass | Fail | Skipped |
|---|---|---|---|---|---|
| Baseline after F37 | 1141 | 511 | 1096 | 0 | 45 |
| **After F38 (default mode)** | **1157** | **513** | **1112** | **0** | **45** |

Exactly **+16** new tests (9 unit + 7 e2e), **0 new failures**. `tsc -b --force` EXIT 0. Architecture
guards (14ac / F26 / F27) and F36/F37 remain green.

---

## 8. Visual validation (§19 — this phase fixes the F36/F37 L1 gap)

A real server was started (`PORT=4113`, memory backend, `zeroModelAtBoot`) and the Home was opened
and **actually rendered + screenshotted + inspected** (not DOM-only):

- Composition confirmed: dominant centre-locked orb (46% of viewport height), large mono HH:MM clock
  inside it, near-invisible chrome, single circular MICRO, config demoted behind icons.
- Real computed styles verified (teal/indigo bloom, conic filaments, glass blur, mono labels).
- Interactions verified: Menu/Settings full-screen glass overlays open + Esc closes with focus
  restore; MICRO reveals an honest CONTRACT-ONLY notice without faking listening.
- Clock verified ticking second-by-second against system time.
- **Zero console errors.**
- Responsive @420px: no horizontal scroll; orb + mic stay centred.
- Reduced motion: `html[data-motion="off"]` + `prefers-reduced-motion` collapse all orb animation.

**Defects found and fixed during validation** (locked by re-measurement to 0 px delta):
1. Orbital rings were not concentric with the orb (a static 0×0 `.hero-rings` mis-placed the
   absolute rings) → fixed with `.hero-rings{position:absolute;inset:0}` + `.ring{inset:0}`.
2. The big clock sat ~52 px below the orb centre (extra in-flow grid row) → fixed as a side effect
   of (1); clock is now concentric (Δ 0.5 px).
3. Settings glyph was a sun, not a gear → replaced with a cog path.
4. Orb read as a flat pastel balloon → added a counter-rotating filament layer + a bright specular
   rim, raised saturation/contrast, and lifted ambient presence.
5. The `motion` toggle leaked into the hero column → relocated to the bottom-right corner.
6. Added a `datetime` attribute to the top-centre time.

**VISUAL_CAPTURE = PROVEN** (screenshots were captured and inspected).

---

## 9. Classification (§22)

| Item | Classification |
|---|---|
| Home UI (rendered at runtime) | **RUNTIME-PROVEN** |
| Historical Design System tokens | **PROVEN** (extracted from source; kept from F37) |
| Home honesty (no fake state) | **PROVEN** (unit + e2e + visual) |
| Audio reactivity | **CONTRACT-ONLY** (no audio pipeline exists) |
| Voice runtime | **CONTRACT-ONLY** |
| Vision runtime | **CONTRACT-ONLY** |
| Development loop | **CONTRACT-ONLY** (no active run) |
| CRM / ERP / Production | **NOT_IMPLEMENTED** |
| Persistence on this run | **NOT_PROVEN** (memory backend) |
| Exact "fireball" plasma fidelity | **MEASURED / acceptable, still soft-pastel** (polish limitation) |

---

## 10. Security / OS2 safety (§21/§24)

- `OS2/.env` SHA256 **BEFORE == AFTER** = `C7EEAF90063A98AF00E1820D6DAAC43947E6B3A7BB8D3E08C3B62BB92585CF5C`.
- `OS2_MODIFIED = NO`; `OS2_SECRETS_USED = NO`; OS2 used read-only for visual reference only.
- Secret / instance-identifying scan of all new + modified files: **clean**. The only `DATABASE_URL`
  matches are pre-existing F03 prose comments in `server.ts`; the `postgresql://`-style matches in the
  two test files are the generic FORBIDDEN keyword lists themselves. No credential, host, database,
  token, or connection string appears in any Home asset.
- No new runtime dependency; no remote asset load; no OS2 path reference in the shipped Home.
- vNext root is not a git repository ⇒ GIT_STATUS = NOT_APPLICABLE.

---

## 11. What exists / is proven / is contractual / is blocked / remains

- **CE QUI EXISTE:** the immersive Home (orb + real clock + glass chrome + mic + overlays), the
  token layer, the honest read model, the relocated secondary control surface.
- **CE QUI EST PROUVÉ:** Home RUNTIME-PROVEN; honesty PROVEN; visual render PROVEN (screenshots);
  zero regression; OS2 untouched.
- **CE QUI EST CONTRACTUEL:** Voice, Vision, Development, audio-reactivity (CONTRACT-ONLY).
- **CE QUI EST BLOQUÉ:** nothing blocked this phase (the F36/F37 screenshot limitation is resolved).
- **CE QUI RESTE À DÉVELOPPER:** real audio pipeline → LISTENING/SPEAKING orb states + waveform +
  transcription; the future full-screen CRUD/CRM/ERP surfaces behind the Menu; optional web-font
  rendering; hotter plasma fidelity.

---

## 12. Mandatory questions (§29 spirit)

- **Q1 — Recognisable as the KelyOS main experience, not a config page?** YES — validated on a real
  render: dominant orb + clock + voice presence; configuration is quarantined behind an icon.
- **Q2 — Backend states still real & honest?** YES — same `/api/hud`; READY only from real Ollama;
  Voice/Vision/Development CONTRACT-ONLY; CRM/ERP/Production NOT_IMPLEMENTED; no active run → IDLE.
- **Q3 — Any new authority / fake runtime / secret / OS2 dependency?** NO to all four.
- **Q4 — F36/F37 preserved?** YES — control surface intact at `/hud/`+`/control`; +16 tests; 0 fail.

---

## 13. STOP

```
FOUNDATION-38 / STATUS = COMPLETE
VERDICT = A-COMPLETE / HOME RUNTIME-PROVEN / VISUAL VALIDATED
STOP = TRUE
FOUNDATION-39 = NOT STARTED
```

Une seule phase. Une seule transformation. Une seule preuve. Puis STOP.
