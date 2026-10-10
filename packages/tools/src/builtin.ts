// @kelyos/tools/builtin — deterministic FOUNDATION-02 tools. No LLM.
// clock.now, system.health, run.get, run.list, tool.list, math.evaluate
// (+ billing.void_draft as the approval-gated demo). No dynamic evaluation,
// no shell, no network, no filesystem. math.evaluate reuses a
// small token parser (same pattern as @kelyos/core calcTool, self-contained
// so this package stays dependency-free).

import type { MaybePromise } from "@kelyos/data";
import type { ToolCallContext, ToolDefinition, ToolInputSchema } from "./types.js";
import { ToolRegistry } from "./registry.js";

/** Minimal run-listing surface the host provides (implemented by the API
 *  service over @kelyos/data; structural typing keeps tools decoupled).
 *  MaybePromise lets the same tools run over the in-memory and PostgreSQL
 *  backends without a parallel implementation. */
export interface BuiltinRunSurface {
  getRun(ctx: { tenantId: string; traceId: string }, runId: string): MaybePromise<{
    runId: string;
    tenantId: string;
    status: string;
    taskClass: string;
    toolName: string | null;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
  }>;
  listRuns(ctx: {
    tenantId: string;
    traceId: string;
  }): MaybePromise<Array<{ runId: string; status: string; toolName: string | null; createdAt: string }>>;
  health(): MaybePromise<{ runs: number; events: number }>;
}

const NO_INPUT: ToolInputSchema = { required: [], properties: {} };

function def(partial: Omit<ToolDefinition, "version"> & { version?: string }): ToolDefinition {
  return { version: "1.0.0", ...partial };
}

/** Safe arithmetic (token parser — never eval). Null when not arithmetic.
 *  Fail closed: any character outside digits/operators/whitespace (notably
 *  letters) rejects the whole expression instead of being silently dropped. */
export function safeEvaluate(expression: string): number | null {
  if (typeof expression !== "string") return null;
  if (/[^0-9+\-*/().%,\s]/.test(expression)) return null;
  const cleaned = expression.replace(/,/g, ".").trim();
  if (!cleaned || !/\d/.test(cleaned) || !/^[\d+\-*/().%\s.]+$/.test(cleaned)) return null;
  try {
    const tokens = cleaned.match(/(\d+(?:\.\d+)?|[+\-*/()%])/g);
    if (!tokens) return null;
    const prec = (op: string): number => (op === "+" || op === "-" ? 1 : op === "*" || op === "/" || op === "%" ? 2 : 0);
    const out: string[] = [];
    const ops: string[] = [];
    for (const t of tokens) {
      if (/^\d/.test(t)) out.push(t);
      else if (t === "(") ops.push(t);
      else if (t === ")") {
        while (ops.length && ops[ops.length - 1] !== "(") out.push(ops.pop() as string);
        if (ops.pop() !== "(") return null;
        if (ops.length && ops[ops.length - 1] === undefined) return null;
      } else {
        while (ops.length && prec(ops[ops.length - 1] as string) >= prec(t)) out.push(ops.pop() as string);
        ops.push(t);
      }
    }
    while (ops.length) {
      const op = ops.pop() as string;
      if (op === "(") return null;
      out.push(op);
    }
    const stack: number[] = [];
    for (const t of out) {
      if (/^\d/.test(t)) stack.push(Number(t));
      else {
        const b = stack.pop();
        const a = stack.pop();
        if (a === undefined || b === undefined) return null;
        if (t === "+") stack.push(a + b);
        else if (t === "-") stack.push(a - b);
        else if (t === "*") stack.push(a * b);
        else if (t === "/") stack.push(b === 0 ? NaN : a / b);
        else if (t === "%") stack.push(a % b);
      }
    }
    if (stack.length !== 1) return null;
    const v = stack[0] as number;
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export function registerBuiltins(registry: ToolRegistry, runs: BuiltinRunSurface): void {
  registry.register(
    def({
      id: "clock.now",
      description: "Current date/time (deterministic, no LLM).",
      inputSchema: { ...NO_INPUT },
      riskLevel: "READ",
      capabilities: ["clock.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    () => {
      const now = new Date();
      return { iso: now.toISOString(), fr: now.toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) };
    },
  );

  registry.register(
    def({
      id: "system.health",
      description: "Deterministic health of the data/tool plane (no LLM).",
      inputSchema: { ...NO_INPUT },
      riskLevel: "READ",
      capabilities: ["system.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    async () => ({ ok: true, zeroModelRequired: true, ...(await runs.health()) }),
  );

  registry.register(
    def({
      id: "run.get",
      description: "Read one run of the calling tenant (tenant-enforced).",
      inputSchema: { required: ["runId"], properties: { runId: "string" } },
      riskLevel: "READ",
      capabilities: ["run.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    async (input, ctx) => runs.getRun(ctx, String(input.runId)),
  );

  registry.register(
    def({
      id: "run.list",
      description: "List runs of the calling tenant (tenant-enforced).",
      inputSchema: { ...NO_INPUT },
      riskLevel: "READ",
      capabilities: ["run.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    async (_input, ctx) => runs.listRuns(ctx),
  );

  registry.register(
    def({
      id: "tool.list",
      description: "List tool definitions visible to the calling tenant.",
      inputSchema: { ...NO_INPUT },
      riskLevel: "READ",
      capabilities: ["tool.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (_input, ctx) =>
      registry.list(ctx).map((d) => ({
        id: d.id,
        version: d.version,
        description: d.description,
        riskLevel: d.riskLevel,
        requiresApproval: d.requiresApproval,
        deterministic: d.deterministic,
      })),
  );

  registry.register(
    def({
      id: "tool.get",
      description: "Discovery: safe metadata for one visible tool (never executes).",
      inputSchema: { required: ["toolId"], properties: { toolId: "string" } },
      riskLevel: "READ",
      capabilities: ["tool.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (input, ctx) => registry.describe(ctx, String(input.toolId)),
  );

  registry.register(
    def({
      id: "tool.schema",
      description: "Discovery: input/output schema for one visible tool (never executes).",
      inputSchema: { required: ["toolId"], properties: { toolId: "string" } },
      riskLevel: "READ",
      capabilities: ["tool.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (input, ctx) => registry.schema(ctx, String(input.toolId)),
  );

  registry.register(
    def({
      id: "system.echo",
      description: "Deterministic echo of a bounded message (no LLM).",
      inputSchema: { required: ["message"], properties: { message: "string" } },
      riskLevel: "READ",
      capabilities: ["system.echo"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (input) => {
      const message = String(input.message ?? "");
      if (message.length > 2000) throw new Error("INVALID_PARAMS");
      return { message };
    },
  );

  registry.register(
    def({
      id: "system.identity",
      description: "Server-resolved identity for the calling context (tenant + trace only).",
      inputSchema: { ...NO_INPUT },
      riskLevel: "READ",
      capabilities: ["system.read"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (_input, ctx: ToolCallContext) => ({ tenantId: ctx.tenantId, traceId: ctx.traceId }),
  );

  registry.register(
    def({
      id: "math.evaluate",
      description: "Safe arithmetic evaluation (parser, never eval).",
      inputSchema: { required: ["expression"], properties: { expression: "string" } },
      riskLevel: "READ",
      capabilities: ["math.evaluate"],
      requiresApproval: false,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (input) => {
      const value = safeEvaluate(String(input.expression ?? ""));
      if (value === null) throw new Error("INVALID_EXPRESSION");
      return { expression: String(input.expression), value };
    },
  );

  registry.register(
    def({
      id: "billing.void_draft",
      description: "Approval-gated demo: void an invoice draft (requires human approval).",
      inputSchema: { required: ["draftId"], properties: { draftId: "string" } },
      riskLevel: "SENSITIVE",
      capabilities: ["billing.void"],
      requiredPermissions: ["billing.void"],
      requiresApproval: true,
      deterministic: true,
      networkAccess: false,
      filesystemAccess: false,
    }),
    (input) => ({ draftId: String(input.draftId), voided: true, mode: "approved-demo" }),
  );
}
