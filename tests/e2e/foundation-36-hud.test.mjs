// FOUNDATION-36 — HUD READ MODEL + STATIC SURFACE over REAL HTTP (F36-E01..E08).
// Boots the SINGLE existing server (startService(0) = same code as the
// autonomous entrypoint, no simulation) pinned to a fresh in-memory store via
// deterministicEnv() (F35 isolation) so the HUD proof is infrastructure-agnostic
// and never touches a shared live DB. It asserts the HUD is a secret-free READ
// MODEL projected from real authorities, and that static serving cannot be used
// to traverse the filesystem or leak a connection string.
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

const CAPABILITY_STATES = [
  "PROVEN", "RUNTIME-PROVEN", "CONNECTED", "READY", "RUNNING", "BLOCKED",
  "NOT_PROVEN", "CONTRACT-ONLY", "CONTRACT-PROVEN", "UNKNOWN", "ERROR", "NOT_IMPLEMENTED",
];
const CORE_STATES = ["IDLE", "READY", "PROCESSING", "EXECUTING", "BLOCKED", "DEGRADED", "ERROR", "UNKNOWN"];
// Generic connection-string leak markers (scheme + config keywords). Deliberately
// NOT the instance-identifying fragments of any real credential (a host/user
// prefix is never written into a file). The honest disclaimer words ("no secrets
// rendered") the HUD legitimately shows are not matched here.
const FORBIDDEN = ["postgresql://", "postgres://", "DATABASE_URL", "sslmode=", "channel_binding"];

function assertNoSecret(text, where) {
  const lower = text.toLowerCase();
  for (const f of FORBIDDEN) {
    assert.ok(!lower.includes(f.toLowerCase()), `${where} must not contain "${f}"`);
  }
}

describe("F36 HUD read model + static surface", () => {
  it("F36-E01 GET /api/hud returns the honest read-model shape", async () => {
    const { status, body } = await getJson("/api/hud");
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.schemaVersion, "f36.1");
    assert.equal(body.service, "kelyos-hud");
    assert.equal(typeof body.authorityNote, "string");
    assert.ok(body.authorityNote.toLowerCase().includes("read model"));
    assert.ok(Array.isArray(body.generatedFrom) && body.generatedFrom.length > 0);
    // Every capability state stays inside the closed taxonomy (§8) — the server
    // never invents a state.
    assert.ok(Array.isArray(body.capabilities) && body.capabilities.length >= 6);
    for (const c of body.capabilities) {
      assert.ok(CAPABILITY_STATES.includes(c.state), `capability ${c.id} state ${c.state} in taxonomy`);
      assert.equal(typeof c.source, "string");
    }
    assert.ok(CORE_STATES.includes(body.system.coreState));
  });

  it("F36-E02 memory backend => persistence is NOT_PROVEN (durability not claimed)", async () => {
    const { body } = await getJson("/api/hud");
    assert.equal(body.system.backend, "memory");
    assert.equal(body.persistence.state, "NOT_PROVEN");
    assert.equal(body.persistence.durableProven, false);
    const data = body.capabilities.find((c) => c.id === "data");
    assert.equal(data.state, "NOT_PROVEN");
  });

  it("F36-E03 AI core reflects registry certification but never a fake RUNNING state", async () => {
    const { body } = await getJson("/api/hud");
    assert.equal(body.ai.certified, true); // qwen3:1.7b is F28-certified (registry fact)
    // With no live Ollama in this isolated run, installed/resident are false and
    // the honest state is UNKNOWN (never READY/RUNNING without a real signal).
    assert.ok(body.ai.residentModel === null || body.ai.residentModel === undefined);
    assert.ok(["UNKNOWN", "READY"].includes(body.ai.state), `ai.state honest: ${body.ai.state}`);
    const ai = body.capabilities.find((c) => c.id === "ai-core");
    assert.ok(["UNKNOWN", "READY"].includes(ai.state));
  });

  it("F36-E04 contract-only capabilities are not presented as runtime", async () => {
    const { body } = await getJson("/api/hud");
    const byId = Object.fromEntries(body.capabilities.map((c) => [c.id, c]));
    for (const id of ["voice", "vision", "development"]) {
      assert.equal(byId[id].state, "CONTRACT-ONLY", `${id} is CONTRACT-ONLY`);
    }
    // STATE-07 implemented a real CRM pipeline vertical, so the HUD honestly
    // upgrades `crm` to RUNTIME-PROVEN (backed by crm-vertical + integration
    // tests + ExecutionProof on the memory runtime). ERP/Production remains the
    // honest NOT_IMPLEMENTED — the projection never fakes the unimplemented part.
    assert.equal(byId.crm.state, "RUNTIME-PROVEN", "crm now runtime-proven (STATE-07)");
    assert.equal(byId.erp.state, "NOT_IMPLEMENTED", "erp still not implemented");
    // governor is the other runtime-proven door here
    assert.equal(byId.governor.state, "RUNTIME-PROVEN");
  });

  it("F36-E05 development loop reports NO ACTIVE RUN (no fabricated pipeline)", async () => {
    const { body } = await getJson("/api/hud");
    assert.equal(body.developmentLoop.activeRun, null);
    assert.equal(body.developmentLoop.noActiveRun, true);
    assert.ok(body.developmentLoop.stages.includes("INPUT"));
    assert.ok(body.developmentLoop.stages.includes("PROOF"));
  });

  it("F36-E06 the read-model response leaks no secret material", async () => {
    const { text } = await getRaw("/api/hud");
    assertNoSecret(text, "GET /api/hud");
  });

  it("F36-E07 the canonical entry route / serves the cockpit from the allowlist", async () => {
    // STATE-09 consolidated the product surface: the AGENCY COCKPIT is the single
    // canonical interface served at "/". The former /hud/ control surface (index.html)
    // is retired; the /api/hud read model (asserted above) survives unchanged.
    const root = await getRaw("/");
    assert.equal(root.status, 200);
    assert.ok(root.type.includes("text/html"));
    assert.ok(root.text.includes("KELYOS"));
    assert.ok(root.text.includes("/hud/cockpit.js"), "canonical entry wires the cockpit controller");
    assertNoSecret(root.text, "GET / (cockpit.html)");

    const css = await getRaw("/hud/cockpit.css");
    assert.equal(css.status, 200);
    assert.ok(css.type.includes("text/css"));

    const js = await getRaw("/hud/cockpit.js");
    assert.equal(js.status, 200);
    assert.ok(js.type.includes("javascript"));

    const vm = await getRaw("/hud/cockpit-view-model.js");
    assert.equal(vm.status, 200);
    assert.ok(vm.type.includes("javascript"));
  });

  it("F36-E08 non-allowlisted / traversal paths are refused (no file read)", async () => {
    // Paths are matched by EXACT allowlist; anything else 404s. The URL parser
    // normalises "../" so a traversal attempt lands on a non-allowlisted path.
    for (const p of ["/hud/nope.css", "/hud/../package.json", "/api/hud/../../schema.sql", "/.env", "/public/state.js"]) {
      const { status, text } = await getRaw(p);
      assert.equal(status, 404, `${p} -> 404`);
      assertNoSecret(text, `GET ${p}`);
    }
  });
});
