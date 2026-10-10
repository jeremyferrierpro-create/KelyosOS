// FOUNDATION-37 — HUD VISUAL SURFACE over REAL HTTP (F37-E01..E05).
//
// F37 is a VISUAL reconstruction; the DATA MODEL must stay exactly as F36 left
// it (§9). This boots the single existing server (pinned to a fresh in-memory
// store via deterministicEnv(), F35 isolation) and proves: the new design token
// layer is served and wired into the page, the read model is still an honest,
// secret-free projection (memory backend => persistence NOT_PROVEN, contract
// capabilities NOT shown as connected, no fake active run), and static serving
// of the new asset cannot traverse the filesystem.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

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
  const text = await res.text();
  return { status: res.status, type: res.headers.get("content-type") || "", text };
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

describe("F37 HUD visual surface (design system bridge)", () => {
  it("F37-E01 GET /hud/design-system.css serves the token layer as CSS", async () => {
    const r = await getRaw("/hud/design-system.css");
    assert.equal(r.status, 200);
    assert.match(r.type, /text\/css/);
    assert.ok(r.text.includes("--kelyos-teal:"), "token layer must be served");
    assertNoSecret(r.text, "design-system.css body");
  });

  it("F37-E02 the canonical cockpit wires the token layer BEFORE the component sheet", async () => {
    // STATE-09 consolidated the product surface: the AGENCY COCKPIT is served at
    // "/". The load-order invariant (token authority first) is UNCHANGED in substance,
    // re-pointed from the retired index.html control surface to the canonical cockpit.
    const r = await getRaw("/");
    assert.equal(r.status, 200);
    assert.match(r.type, /text\/html/);
    const ds = r.text.indexOf("/hud/design-system.css");
    const ck = r.text.indexOf("/hud/cockpit.css");
    assert.ok(ds > -1 && ck > -1, "both stylesheets must be linked");
    assert.ok(ds < ck, "design-system.css must load before cockpit.css (token authority first)");
    assert.ok(r.text.includes("KELYOS"), "brand identity present");
    assertNoSecret(r.text, "cockpit.html body");
  });

  it("F37-E03 the read model is unchanged and honest on the memory backend", async () => {
    const { status, body } = await getJson("/api/hud");
    assert.equal(status, 200);
    assert.equal(body.persistence.backend, "memory");
    assert.equal(body.persistence.state, "NOT_PROVEN"); // never fakes CONNECTED
    const cap = Object.fromEntries(body.capabilities.map((c) => [c.id, c.state]));
    assert.equal(cap.voice, "CONTRACT-ONLY");           // contract, not "ACTIVE"
    assert.equal(cap.governor, "RUNTIME-PROVEN");
    assert.equal(body.developmentLoop.activeRun, null); // no fabricated run
    assert.equal(body.developmentLoop.noActiveRun, true);
    assertNoSecret(JSON.stringify(body), "/api/hud body");
  });

  it("F37-E04 no capability is presented as more alive than the backend proves", async () => {
    const { body } = await getJson("/api/hud");
    // Nothing may report RUNNING/EXECUTING/CONNECTED while idle on memory.
    for (const c of body.capabilities) {
      assert.ok(
        !["RUNNING", "CONNECTED"].includes(c.state),
        `${c.id} must not claim ${c.state} with no real activity`,
      );
    }
    assert.ok(["IDLE", "READY"].includes(body.system.coreState), "core idle/ready only, never fake activity");
  });

  it("F37-E05 static serving of the new asset cannot traverse the filesystem", async () => {
    for (const p of [
      "/hud/../package.json",
      "/hud/design-system.css/../../schema.sql",
      "/hud/nope.css",
      "/design-system.css",
      "/.env",
    ]) {
      const r = await getRaw(p);
      assert.equal(r.status, 404, `${p} must not be served`);
    }
  });
});
