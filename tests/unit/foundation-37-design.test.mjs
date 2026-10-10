// FOUNDATION-37 — DESIGN SYSTEM BRIDGE static audit (F37-U01..U06). Retargeted by STATE-09.
//
// These tests are PURE STATIC ANALYSIS of the single surviving token authority
// (design-system.css) plus the canonical cockpit surface (the retired index.html /
// hud.css / state.js HUD-orb surface was consolidated into the cockpit in STATE-09).
// They prove:
//   * the design token layer exists and its values come from the REAL audited
//     historical source (not invented) — §4/§6;
//   * the cockpit component sheet is token-driven (single visual authority, no
//     competing hard-coded palette) — §5;
//   * the reduced-motion affordance still lives in the token layer — §8;
//   * NO OS2 runtime dependency and NO secret in any served frontend file — §3/§15/§24.
// The honest no-upgrade state semantics that used to live in state.js now live in the
// /api/hud read model (covered by tests/e2e/foundation-36/37) and the cockpit
// buildDashboardViewModel (covered by tests/unit/state08-cockpit-view-model.test.mjs).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PUB = (f) =>
  readFileSync(fileURLToPath(new URL(`../../services/api/public/${f}`, import.meta.url)), "utf8");

const TOKENS = PUB("design-system.css");
const COCKPIT_CSS = PUB("cockpit.css");
const COCKPIT_HTML = PUB("cockpit.html");
const COCKPIT_JS = PUB("cockpit.js");
const COCKPIT_VM = PUB("cockpit-view-model.js");

// Generic connection-string leak markers only (never instance-identifying).
const FORBIDDEN = ["postgresql://", "postgres://", "DATABASE_URL", "sslmode=", "channel_binding", "npg_"];
// Identity hexes must live ONLY in the token layer, never re-hardcoded in the sheet.
const IDENTITY_HEX = ["#0a0a13", "#010208", "#4fd6be", "#8b93f8", "#e8a33d", "#f0797d", "#eef0f6", "#7df0d8", "#e879c9"];

describe("F37 design system bridge (canonical cockpit surface)", () => {
  it("F37-U01 token layer defines the required KelyOS design tokens", () => {
    for (const t of [
      "--kelyos-bg-0", "--kelyos-bg-1", "--kelyos-surface", "--kelyos-text",
      "--kelyos-text-muted", "--kelyos-teal", "--kelyos-indigo", "--kelyos-amber",
      "--kelyos-red", "--kelyos-cyan", "--kelyos-r-lg", "--kelyos-r-pill",
      "--kelyos-font-display", "--kelyos-font-mono", "--kelyos-glow-teal",
      "--kelyos-orb-body", "--kelyos-blur",
    ]) {
      assert.ok(TOKENS.includes(`${t}:`), `design-system.css must define ${t}`);
    }
  });

  it("F37-U02 token VALUES are extracted from the audited historical source, not invented", () => {
    // Spot-check against OS2/OS2/css/kelyos.css :root (read-only historical source).
    assert.match(TOKENS, /--kelyos-bg-1:\s*#0a0a13/);      // legacy --bg
    assert.match(TOKENS, /--kelyos-teal:\s*#4fd6be/);       // legacy --teal
    assert.match(TOKENS, /--kelyos-indigo:\s*#8b93f8/);     // legacy --indigo
    assert.match(TOKENS, /--kelyos-amber:\s*#e8a33d/);      // legacy --amber
    assert.match(TOKENS, /--kelyos-red:\s*#f0797d/);        // legacy --red
    assert.match(TOKENS, /--kelyos-text:\s*#eef0f6/);       // legacy --text
    assert.match(TOKENS, /--kelyos-r-lg:\s*24px/);          // legacy --r-lg
    assert.match(TOKENS, /--kelyos-blur:\s*22px/);          // legacy card backdrop-filter
  });

  it("F37-U03 the cockpit component sheet is token-driven and defines no competing palette", () => {
    assert.ok((COCKPIT_CSS.match(/var\(--kelyos-/g) || []).length > 20, "cockpit.css must consume the token layer");
    for (const hex of IDENTITY_HEX) {
      assert.ok(!COCKPIT_CSS.toLowerCase().includes(hex), `cockpit.css must not hard-code ${hex} (token authority)`);
    }
    // The component sheet must not re-declare a competing :root colour palette.
    assert.ok(!/:root\s*\{[^}]*--c-/.test(COCKPIT_CSS), "cockpit.css must not define a competing --c- palette");
  });

  it("F37-U04 no OS2 runtime dependency, no external asset, no network fetch in the served surface", () => {
    const all = [TOKENS, COCKPIT_CSS, COCKPIT_HTML, COCKPIT_JS, COCKPIT_VM].join("\n");
    for (const bad of ["OS2/", "../OS2", "unpkg", "jsdelivr", "fonts.googleapis", "three.module"]) {
      assert.ok(!all.includes(bad), `vNext frontend must not reference "${bad}" (independent of OS2)`);
    }
    assert.ok(!/url\(\s*['"]?https?:/.test(all), "no external url() asset load");
    assert.ok(!/(src|href)\s*=\s*["']https?:/i.test(COCKPIT_HTML), "cockpit.html must not load a remote asset");
    assert.ok(!/from\s+["']https?:/i.test(all), "no remote ES module import");
    assert.ok(!/fetch\(\s*["']https?:/i.test(COCKPIT_JS), "cockpit.js must not fetch an absolute URL");
    // The historical orb signature is recreated in the token CSS, not imported.
    assert.ok(/kelyos-breathe|kelyos-ring|kelyos-spin/.test(TOKENS), "orb signature must be recreated in CSS");
  });

  it("F37-U05 no connection-string secret in any served frontend file", () => {
    for (const [name, body] of Object.entries({ TOKENS, COCKPIT_CSS, COCKPIT_HTML, COCKPIT_JS, COCKPIT_VM })) {
      const lower = body.toLowerCase();
      for (const f of FORBIDDEN) assert.ok(!lower.includes(f.toLowerCase()), `${name} must not contain "${f}"`);
    }
  });

  it("F37-U06 reduced motion is honoured in the token layer; the cockpit wires tokens before its sheet", () => {
    assert.match(TOKENS, /@media \(prefers-reduced-motion: reduce\)/);
    assert.match(TOKENS, /html\[data-motion="off"\]/);
    // The canonical cockpit must link the token authority before the component sheet.
    const ds = COCKPIT_HTML.indexOf("/hud/design-system.css");
    const ck = COCKPIT_HTML.indexOf("/hud/cockpit.css");
    assert.ok(ds > -1 && ck > -1 && ds < ck, "design-system.css must load before cockpit.css");
  });
});
