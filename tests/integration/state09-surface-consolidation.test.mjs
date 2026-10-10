// STATE-09 — PRODUCT SURFACE CONSOLIDATION & LEGACY PURGE (integration, over REAL HTTP).
//
// Boots the SINGLE existing server (isolated memory backend via deterministicEnv, F35)
// and proves the forensic consolidation:
//   * the canonical entry route "/" serves the AGENCY COCKPIT (the one real product
//     surface), and every surviving cockpit asset resolves;
//   * the competing entry routes (/, kept; /home, /operator, /control, /hud, /hud/) are
//     GONE — they 404, because the exact-path allowlist no longer maps them;
//   * the retired legacy assets 404 (they were physically deleted, not relocated);
//   * /api/hud is still the honest, secret-free read model (the absorbed home/control
//     status role now lives in the cockpit Dashboard/Settings, same endpoint);
//   * an ANTI-DUPLICATION control scans services/api/public/ so NO surviving file
//     references a deleted asset (dead-reference check) and the ONLY served HTML entry
//     is the cockpit (no second interface kept "just in case").
// Nothing is mocked; nothing is weakened to force green.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { startService } from "../../services/api/dist/server.js";
import { deterministicEnv } from "../helpers/e2e-env.mjs";

let svc;
before(async () => {
  svc = await startService(0, { env: deterministicEnv() });
});
after(() => {
  svc.data.shutdown();
  svc.server.close();
});
const base = () => `http://127.0.0.1:${svc.port}`;

async function getRaw(path) {
  const res = await fetch(base() + path);
  return { status: res.status, type: res.headers.get("content-type") || "", text: await res.text() };
}
async function getJson(path) {
  const res = await fetch(base() + path);
  return { status: res.status, body: await res.json() };
}

const FORBIDDEN = ["postgresql://", "postgres://", "DATABASE_URL", "sslmode=", "channel_binding", "npg_"];
function assertNoSecret(text, where) {
  const lower = text.toLowerCase();
  for (const f of FORBIDDEN) assert.ok(!lower.includes(f.toLowerCase()), `${where} must not contain "${f}"`);
}

const PUB_DIR = fileURLToPath(new URL("../../services/api/public/", import.meta.url));

// The eleven legacy/duplicate surfaces physically removed by STATE-09.
const DELETED_ASSETS = [
  "home.html", "home.css", "home.js",
  "index.html", "hud.css", "hud.js", "state.js",
  "operator.html", "operator.css", "operator.js", "project-operator.js",
];
// The canonical cockpit surface that must survive.
const ACTIVE_ASSETS = [
  "cockpit.html", "cockpit.css", "cockpit.js", "cockpit-view-model.js", "design-system.css",
];

describe("STATE-09 canonical entry route serves the cockpit", () => {
  it("GET / serves the AGENCY COCKPIT (text/html) and wires the cockpit controller", async () => {
    const r = await getRaw("/");
    assert.equal(r.status, 200);
    assert.match(r.type, /text\/html/);
    assert.ok(r.text.includes("Agency Cockpit"), "the cockpit shell is the canonical entry");
    assert.ok(r.text.includes("/hud/cockpit.js"), "the cockpit controller is wired");
    assert.ok(r.text.includes('data-view="projects"'), "the absorbed PROJECT drive is reachable from the shell");
    assert.ok(r.text.includes('data-view="settings"'), "the absorbed System/Settings panel is reachable");
    assertNoSecret(r.text, "GET / (cockpit.html)");
  });

  it("every surviving cockpit asset resolves with the correct MIME", async () => {
    const checks = [
      ["/hud/cockpit.html", /text\/html/],
      ["/hud/cockpit.css", /text\/css/],
      ["/hud/cockpit.js", /javascript/],
      ["/hud/cockpit-view-model.js", /javascript/],
      ["/hud/design-system.css", /text\/css/],
    ];
    for (const [path, typeRe] of checks) {
      const r = await getRaw(path);
      assert.equal(r.status, 200, `${path} served`);
      assert.match(r.type, typeRe, `${path} content-type`);
    }
    // /cockpit remains a continuity ALIAS to the same file (STATE-08 test C0).
    const alias = await getRaw("/cockpit");
    assert.equal(alias.status, 200);
    assert.ok(alias.text.includes("Agency Cockpit"), "/cockpit is the same cockpit, not a second surface");
  });
});

describe("STATE-09 competing entry routes and legacy assets are gone", () => {
  it("the retired primary routes 404 (no competing entry, no redirect machinery)", async () => {
    for (const p of ["/home", "/home/", "/operator", "/operator/", "/control", "/control/", "/hud", "/hud/"]) {
      const r = await getRaw(p);
      assert.equal(r.status, 404, `${p} must no longer resolve`);
    }
  });

  it("the retired legacy assets 404 (physically removed, not relocated)", async () => {
    for (const asset of DELETED_ASSETS) {
      const r = await getRaw(`/hud/${asset}`);
      assert.equal(r.status, 404, `/hud/${asset} must 404`);
    }
  });

  it("static serving cannot traverse the filesystem (allowlist unchanged)", async () => {
    for (const p of [
      "/hud/nope.css", "/hud/../package.json", "/api/hud/../../schema.sql", "/.env",
      "/public/state.js", "/home/../schema.sql", "/operator/../package.json", "/design-system.css",
    ]) {
      const r = await getRaw(p);
      assert.equal(r.status, 404, `${p} must not be served`);
      assertNoSecret(r.text, `GET ${p}`);
    }
  });
});

describe("STATE-09 /api/hud remains the honest read model (home/control status absorbed)", () => {
  it("memory runtime + governed verticals reported honestly, no fabricated run", async () => {
    const { status, body } = await getJson("/api/hud");
    assert.equal(status, 200);
    assert.equal(body.persistence.state, "NOT_PROVEN");
    assert.equal(body.persistence.durableProven, false);
    const cap = Object.fromEntries(body.capabilities.map((c) => [c.id, c.state]));
    assert.equal(cap.governor, "RUNTIME-PROVEN");
    assert.equal(cap.crm, "RUNTIME-PROVEN");
    assert.equal(cap.project, "RUNTIME-PROVEN");
    assert.equal(cap.document, "RUNTIME-PROVEN");
    assert.equal(cap.voice, "CONTRACT-ONLY");
    assert.equal(cap.postgres, "BLOCKED");
    assert.equal(cap.agents, "NOT_IMPLEMENTED");
    assert.equal(cap.erp, "NOT_IMPLEMENTED");
    assert.equal(body.developmentLoop.activeRun, null);
    assert.equal(body.developmentLoop.noActiveRun, true);
    // No capability claims RUNNING/CONNECTED while idle on memory.
    for (const c of body.capabilities) {
      assert.ok(!["RUNNING", "CONNECTED"].includes(c.state), `${c.id} must not claim ${c.state} with no real activity`);
    }
    assertNoSecret(JSON.stringify(body), "/api/hud body");
  });
});

describe("STATE-09 ANTI-DUPLICATION control (§19)", () => {
  it("the legacy files are physically gone and only the canonical cockpit remains", () => {
    const present = readdirSync(PUB_DIR).filter((f) => !f.startsWith("."));
    for (const gone of DELETED_ASSETS) {
      assert.ok(!present.includes(gone), `${gone} must be physically deleted (not relocated)`);
      assert.ok(!existsSync(PUB_DIR + gone), `${gone} must not exist on disk`);
    }
    for (const keep of ACTIVE_ASSETS) {
      assert.ok(present.includes(keep), `${keep} must remain (canonical/support asset)`);
    }
    // Only ONE HTML entry file survives in the served surface (the cockpit).
    const htmlFiles = present.filter((f) => f.endsWith(".html"));
    assert.deepEqual(htmlFiles, ["cockpit.html"], "the cockpit is the ONLY HTML surface (no competing entry)");
  });

  it("no surviving file references a deleted asset (dead-reference / no-hidden-import check)", () => {
    const files = readdirSync(PUB_DIR).filter((f) => !f.startsWith("."));
    // A deleted asset referenced as a LOAD PATH/IMPORT (not a bare filename in prose).
    const deletedRefs = DELETED_ASSETS.flatMap((a) => [`/hud/${a}`, `./${a}`, `"/${a}"`]);
    for (const file of files) {
      const text = readFileSync(PUB_DIR + file, "utf8");
      for (const ref of deletedRefs) {
        assert.ok(!text.includes(ref), `${file} must not dead-reference deleted asset "${ref}"`);
      }
    }
  });

  it("the cockpit shell wires only surviving assets (no framework, no remote, no OS2)", () => {
    const html = readFileSync(PUB_DIR + "cockpit.html", "utf8");
    for (const bad of ["OS2/", "unpkg", "jsdelivr", "fonts.googleapis"]) {
      assert.ok(!html.includes(bad), `cockpit.html must not reference "${bad}"`);
    }
    assert.ok(!/(src|href)\s*=\s*["']https?:/i.test(html), "no remote asset load");
    assert.ok(!/<script[^>]+src="https?:/.test(html), "no third-party script (no framework)");
    // Every stylesheet it links must be a surviving asset.
    for (const m of html.matchAll(/href="(\/hud\/[^"]+\.css)"/g)) {
      const asset = m[1].replace("/hud/", "");
      assert.ok(ACTIVE_ASSETS.includes(asset), `linked sheet ${m[1]} must be a surviving asset`);
    }
  });
});
