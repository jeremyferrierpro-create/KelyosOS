// FOUNDATION-06 unit — deterministic TOOL PLANE: RiskEngine (§6), discovery
// (§4), and the Operator's fail-closed gates (§5/§8/§12/§13). Pure in-memory,
// no model, no network. The Operator delegates to the ToolExecutor (single
// execution authority); these tests prove the gates, not a re-implementation.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ApprovalStore,
  DataStore,
  EventStore,
  RunRegistry,
} from "../../packages/data/dist/index.js";
import {
  classifyRisk,
  registerBuiltins,
  ToolError,
  ToolExecutor,
  ToolPlaneOperator,
  ToolRegistry,
  isVersionCompatible,
} from "../../packages/tools/dist/index.js";

const A = { tenantId: "tenant-A", traceId: "trace-A", actorId: "actor-A" };

function plane(permissionGrants) {
  const store = new DataStore();
  const runs = new RunRegistry(store);
  const events = new EventStore(store);
  const approvals = new ApprovalStore(store);
  const registry = new ToolRegistry();
  registerBuiltins(registry, {
    getRun: (ctx, runId) => store.getRun(ctx, runId),
    listRuns: (ctx) => store.listRuns(ctx),
    health: () => store.counts(),
  });
  const executor = new ToolExecutor({
    registry,
    runs,
    events,
    approvals,
    store,
    permissionsFor: () => permissionGrants ?? ["*"],
  });
  const operator = new ToolPlaneOperator({ registry, executor });
  return { store, runs, events, approvals, registry, executor, operator };
}

describe("FOUNDATION-06 RiskEngine — deterministic L0..L4 (§6)", () => {
  const base = {
    version: "1.0.0",
    description: "d",
    inputSchema: {},
    capabilities: [],
    requiresApproval: false,
    deterministic: true,
    networkAccess: false,
    filesystemAccess: false,
  };
  const mk = (over) => classifyRisk({ id: "t", ...base, ...over });

  it("READ is L0 (read/navigation)", () => assert.equal(mk({ riskLevel: "READ" }), "L0"));
  it("local WRITE is L1 (non-destructive)", () => assert.equal(mk({ riskLevel: "WRITE" }), "L1"));
  it("WRITE touching filesystem is L2 (reversible modification)", () =>
    assert.equal(mk({ riskLevel: "WRITE", filesystemAccess: true }), "L2"));
  it("SENSITIVE / approval-gated is L3", () => assert.equal(mk({ riskLevel: "SENSITIVE" }), "L3"));
  it("EXTERNAL / network is L4", () => assert.equal(mk({ riskLevel: "EXTERNAL", networkAccess: true }), "L4"));
  it("a financial capability is L4 even when declared READ", () =>
    assert.equal(mk({ riskLevel: "READ", capabilities: ["billing.void"] }), "L4"));
  it("an explicit riskClass override wins (metadata-driven)", () =>
    assert.equal(mk({ riskLevel: "READ", riskClass: "L3" }), "L3"));
  it("built-in billing.void_draft classifies as L4 (financial, approval-gated)", () => {
    const { registry } = plane();
    assert.equal(classifyRisk(registry.resolve(A, "billing.void_draft").def), "L4");
    assert.equal(classifyRisk(registry.resolve(A, "clock.now").def), "L0");
  });
});

describe("FOUNDATION-06 discovery — inspect without executing (§4)", () => {
  it("tool.get returns safe metadata + riskClass, excludes internals", () => {
    const { operator } = plane();
    const d = operator.describe(A, "math.evaluate");
    assert.equal(d.toolId, "math.evaluate");
    assert.equal(d.version, "1.0.0");
    assert.equal(d.riskClass, "L0");
    assert.equal(d.approvalRequired, false);
    // Sensitive/internals must never appear in a discovery projection.
    const json = JSON.stringify(d);
    assert.ok(!/"handler"/.test(json));
    assert.ok(!/"allowedTenants"/.test(json));
    assert.ok(!/"networkAccess"/.test(json));
    assert.ok(!/"filesystemAccess"/.test(json));
  });

  it("tool.schema returns the input schema without running the tool", () => {
    const { operator, store } = plane();
    const s = operator.schema(A, "run.get");
    assert.deepEqual(s.inputSchema.required, ["runId"]);
    // Discovery must create no run.
    assert.equal(store.counts().runs, 0);
  });

  it("discover lists only visible tools and never executes", () => {
    const { operator, store } = plane();
    const list = operator.discover(A);
    const ids = list.map((t) => t.toolId);
    for (const id of ["clock.now", "tool.get", "tool.schema", "system.echo", "system.identity", "math.evaluate"]) {
      assert.ok(ids.includes(id), `missing ${id}`);
    }
    assert.equal(store.counts().runs, 0, "discovery must not create runs");
  });

  it("describe of an unknown tool throws UNKNOWN_TOOL (fail closed)", () => {
    const { operator } = plane();
    assert.throws(() => operator.describe(A, "nope.tool"), (e) => e instanceof ToolError && e.code === "UNKNOWN_TOOL");
  });
});

describe("FOUNDATION-06 Operator — version + permission + idempotency + timeout gates", () => {
  it("executes a known tool deterministically and reports its risk band", async () => {
    const { operator } = plane();
    const out = await operator.execute(A, "clock.now", {});
    assert.equal(out.ok, true);
    assert.equal(out.riskClass, "L0");
    assert.ok(out.runId);
  });

  it("an incompatible requested version is refused (TOOL_VERSION_UNSUPPORTED)", async () => {
    const { operator } = plane();
    await assert.rejects(
      () => operator.execute(A, "clock.now", {}, { version: "2.0.0" }),
      (e) => e instanceof ToolError && e.code === "TOOL_VERSION_UNSUPPORTED",
    );
  });

  it("isVersionCompatible is deterministic and fail-closed on malformed input", () => {
    assert.equal(isVersionCompatible("1.4.0", "1.0.0"), true);
    assert.equal(isVersionCompatible("1.4.0", "2.0.0"), false);
    assert.equal(isVersionCompatible("1.4.0", "not-a-version"), false);
    assert.equal(isVersionCompatible("1.4.0", undefined), true);
  });

  it("a missing required permission denies before execution (PERMISSION_DENIED)", async () => {
    const { operator, runs } = plane([]); // grants nothing
    const out = await operator.execute(A, "billing.void_draft", { draftId: "D-1" });
    assert.equal(out.ok, false);
    assert.equal(out.error, "PERMISSION_DENIED");
    assert.equal((await runs.get(A, out.runId)).status, "FAILED", "denial still leaves a run trace");
  });

  it("an idempotency-required tool refuses a keyless call (IDEMPOTENCY_KEY_REQUIRED)", async () => {
    const { operator, registry, runs } = plane();
    registry.register(
      {
        id: "demo.mutate", version: "1.0.0", description: "mutating demo", inputSchema: {},
        riskLevel: "WRITE", capabilities: [], requiresApproval: false, deterministic: true,
        networkAccess: false, filesystemAccess: false, idempotencyPolicy: "required",
      },
      () => ({ ok: 1 }),
    );
    const denied = await operator.execute(A, "demo.mutate", {});
    assert.equal(denied.ok, false);
    assert.equal(denied.error, "IDEMPOTENCY_KEY_REQUIRED");
    const withKey = await operator.execute({ ...A, idempotencyKey: "k-1" }, "demo.mutate", {});
    assert.equal(withKey.ok, true);
    assert.equal((await runs.get(A, withKey.runId)).status, "COMPLETED");
  });

  it("a handler overrunning its timeout is failed coherently (TOOL_TIMEOUT)", async () => {
    const { operator, registry, runs, events } = plane();
    registry.register(
      {
        id: "demo.slow", version: "1.0.0", description: "slow demo", inputSchema: {},
        riskLevel: "READ", capabilities: [], requiresApproval: false, deterministic: true,
        networkAccess: false, filesystemAccess: false, timeoutMs: 15,
      },
      async () => {
        await new Promise((r) => setTimeout(r, 200));
        return "too-late";
      },
    );
    const out = await operator.execute(A, "demo.slow", {});
    assert.equal(out.ok, false);
    assert.equal(out.error, "TOOL_TIMEOUT");
    assert.equal((await runs.get(A, out.runId)).status, "FAILED");
    const types = (await events.list(A, out.runId)).map((e) => e.type);
    assert.ok(types.includes("tool.failed") && types.includes("run.failed"), "timeout leaves coherent events");
  });

  it("a non-positive timeout bound is refused, never ignored (INVALID_TIMEOUT)", async () => {
    const { operator, registry } = plane();
    registry.register(
      {
        id: "demo.badtimeout", version: "1.0.0", description: "bad bound", inputSchema: {},
        riskLevel: "READ", capabilities: [], requiresApproval: false, deterministic: true,
        networkAccess: false, filesystemAccess: false, timeoutMs: 0,
      },
      () => "never",
    );
    const out = await operator.execute(A, "demo.badtimeout", {});
    assert.equal(out.ok, false);
    assert.equal(out.error, "INVALID_TIMEOUT");
  });

  it("validate() is a pure fail-closed pre-check that performs no execution", () => {
    const { operator, store } = plane();
    const bad = operator.validate(A, "run.get", {}); // missing required runId
    assert.equal(bad.ok, false);
    assert.equal(bad.riskClass, "L0");
    assert.ok(bad.errors.some((e) => e.startsWith("INVALID_PARAMS")));
    assert.equal(store.counts().runs, 0, "validate must never create a run");
  });
});
