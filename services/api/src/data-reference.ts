// services/api/data-reference — FOUNDATION-10 DETERMINISTIC DATA-REFERENCE
// RESOLVER. Resolves `$steps.<stepId>.output.<field...>` references against the
// persisted outputs of COMPLETED producer steps, distinguishing DATA-dependency
// (this module) from EXECUTION-dependency (handled by the step selector).
//
// The resolver is PURE (no IO, no tool import, no model) and FAIL-CLOSED: an
// unknown source step, a source that never reached COMPLETED, a missing field,
// a wrong array index, or a malformed reference each yield a STRUCTURED
// OrchestrationErrorCode. It NEVER invents a value, NEVER defaults, NEVER falls
// back to a guess (mission F10 §data-reference).

import { parseStepDataReference, type OrchestrationErrorCode, type PlanStep } from "@kelyos/contracts";

/** The resolved-output view of the plan so far, keyed by stepId. A step is
 *  eligible as a data source only when `completed` is true. */
export type StepOutputs = ReadonlyMap<string, { completed: boolean; output: unknown }>;

export interface ResolvedValue {
  ok: boolean;
  value?: unknown;
  error?: OrchestrationErrorCode;
  detail?: string;
}

/** Per-reference resolution record (for structured observations). */
export interface RefResolution {
  param: string;
  ref: string;
  ok: boolean;
  error?: OrchestrationErrorCode;
}

export interface ResolvedStepInput {
  ok: boolean;
  /** concrete input for the consumer step (template with resolved params). */
  input?: Record<string, unknown>;
  error?: OrchestrationErrorCode;
  detail?: string;
  resolutions: RefResolution[];
}

/** Walk a dotted path over nested objects/arrays. Numeric segments index
 *  arrays; any missing segment, type mismatch, out-of-range index, or an
 *  ultimately-undefined value is FAIL-CLOSED (not found). */
function walkPath(root: unknown, path: readonly string[]): { found: boolean; value?: unknown } {
  let cur: unknown = root;
  for (const seg of path) {
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) return { found: false };
      const idx = Number(seg);
      if (idx < 0 || idx >= cur.length) return { found: false };
      cur = cur[idx];
    } else if (cur !== null && typeof cur === "object") {
      const rec = cur as Record<string, unknown>;
      if (!(seg in rec)) return { found: false };
      cur = rec[seg];
    } else {
      return { found: false };
    }
  }
  if (cur === undefined) return { found: false };
  return { found: true, value: cur };
}

/** Resolve ONE reference against the outputs map. Fail-closed with a typed
 *  code for every malformed / missing / not-completed case. */
export function resolveReference(ref: string, outputs: StepOutputs): ResolvedValue {
  const parsed = parseStepDataReference(ref);
  if (!parsed.ok) return { ok: false, error: parsed.error, detail: ref };
  const src = outputs.get(parsed.parsed.stepId);
  if (!src) return { ok: false, error: "DATA_REF_SOURCE_NOT_FOUND", detail: ref };
  if (!src.completed) return { ok: false, error: "DATA_REF_SOURCE_NOT_COMPLETED", detail: ref };
  const walk = walkPath(src.output, parsed.parsed.path);
  if (!walk.found) return { ok: false, error: "DATA_REF_UNRESOLVED", detail: ref };
  return { ok: true, value: walk.value };
}

/** Produce the concrete input for a step by applying its dataRefs over the
 *  static template. Any unresolvable reference aborts the whole step (the
 *  first failing ref is reported); resolved params overwrite template ones. */
export function resolveStepInput(step: PlanStep, outputs: StepOutputs): ResolvedStepInput {
  const base: Record<string, unknown> = { ...step.input };
  const resolutions: RefResolution[] = [];
  for (const r of step.dataRefs) {
    const value = resolveReference(r.ref, outputs);
    if (!value.ok) {
      resolutions.push({ param: r.param, ref: r.ref, ok: false, error: value.error });
      return {
        ok: false,
        error: value.error,
        detail: value.detail,
        resolutions,
      };
    }
    base[r.param] = value.value;
    resolutions.push({ param: r.param, ref: r.ref, ok: true });
  }
  return { ok: true, input: base, resolutions };
}
