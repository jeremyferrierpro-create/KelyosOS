// @kelyos/data/context — tenant identity, mandatory on every business op.
// Fail closed: tenantId absent => throw. traceId absent => throw.
// actorId required only where explicitly requested (writes/approvals).

export interface TenantContext {
  tenantId: string;
  traceId: string;
  actorId?: string;
}

export class DataError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "DataError";
    this.code = code;
  }
}

function nonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

export function assertTenantContext(ctx: unknown, opts: { requireActor?: boolean } = {}): asserts ctx is TenantContext {
  const c = ctx as Partial<TenantContext> | null | undefined;
  if (!c || !nonEmpty(c.tenantId)) throw new DataError("TENANT_MISSING", "tenantId is required");
  if (!nonEmpty(c.traceId)) throw new DataError("TRACE_MISSING", "traceId is required");
  if (opts.requireActor && !nonEmpty(c.actorId)) throw new DataError("ACTOR_MISSING", "actorId is required");
}

export function validateTenantContext(ctx: unknown): { ok: boolean; errors: string[] } {
  try {
    assertTenantContext(ctx);
    return { ok: true, errors: [] };
  } catch (e) {
    return { ok: false, errors: [e instanceof DataError ? e.code : "INVALID_CONTEXT"] };
  }
}
