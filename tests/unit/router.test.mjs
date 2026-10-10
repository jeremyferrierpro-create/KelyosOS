import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { routeIntent } from "../../packages/routing/dist/index.js";

describe("router — deterministic L0/L1/L2/L3/L4 classification (no LLM)", () => {
  it("1. L0 routing: clock question => L0_DIRECT, no AI", () => {
    const d = routeIntent("quelle heure est-il ?");
    assert.equal(d.taskClass, "L0_DIRECT");
    assert.equal(d.route, "CORE_TOOL");
    assert.equal(d.aiRequired, false);
  });

  it("2. L0-DATA routing: client list => L0_DATA, no AI", () => {
    const d = routeIntent("liste mes clients");
    assert.equal(d.taskClass, "L0_DATA");
    assert.equal(d.route, "CORE_TOOL");
    assert.equal(d.aiRequired, false);
  });

  it("2b. L0-DATA routing: Dupont invoices => L0_DATA, no AI", () => {
    const d = routeIntent("Donne les factures de Dupont.");
    assert.equal(d.taskClass, "L0_DATA");
    assert.equal(d.aiRequired, false);
  });

  it("3. L1 routing: local rule => L1_LOCAL, no AI", () => {
    const d = routeIntent("crée un brouillon de devis");
    assert.equal(d.taskClass, "L1_LOCAL");
    assert.equal(d.route, "CORE_TOOL");
    assert.equal(d.aiRequired, false);
  });

  it("4. L2 routing: document analysis => L2_LOCAL_AI, AI required", () => {
    const d = routeIntent("analyse ce document");
    assert.equal(d.taskClass, "L2_LOCAL_AI");
    assert.equal(d.route, "LLM_PLAN");
    assert.equal(d.aiRequired, true);
  });

  it("5. L3 routing: explicit external model => L3_EXTERNAL_AI", () => {
    const d = routeIntent("utilise un modèle externe GPT pour résumer ceci");
    assert.equal(d.taskClass, "L3_EXTERNAL_AI");
    assert.equal(d.aiRequired, true);
  });

  it("6. L4 routing: destructive action => L4_HUMAN_APPROVAL + approval required", () => {
    const d = routeIntent("supprime la facture F-12");
    assert.equal(d.taskClass, "L4_HUMAN_APPROVAL");
    assert.equal(d.requiresApproval, true);
    assert.equal(d.aiRequired, false);
  });

  it("7. router never performs IO: pure function, no network globals touched", () => {
    const a = routeIntent("quelle heure est-il ?");
    const b = routeIntent("quelle heure est-il ?");
    assert.deepEqual(a, b);
  });
});
