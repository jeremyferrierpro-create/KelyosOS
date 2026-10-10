// @kelyos/contracts/validator — FOUNDATION-17 VALIDATOR FOUNDATION.
// The deterministic, provider-agnostic validation policy that turns a
// candidate Kelyos IR root into a decision a subsystem can act on. This file
// DEFINES the validator; it executes NOTHING: no tool, no model, no render,
// no delivery, no DB write, no file write (mission §4.4).
//
// SINGLE AUTHORITY (§4.1/§25): the structural core of an IR is validated by
// validateKelyosIr (intelligence.ts) — the ONE base authority. This foundation
// COMPOSES that base and layers the durable F17 policy on top: explicit
// instance identity, explicit schema version, declared-invariant checks,
// internal coherence, provenance-by-contract and full-IR serializability.
// It never replaces the base and must never be forked into a second authority.
//
// DETERMINISM (§4.3): same IR + same validation context => same result. No
// clock, no randomness, no environment, no network, no LLM. Check order is
// fixed and the error list is built in that order.
//
// NO SILENT REPAIR (§10): validateIr NEVER mutates its input. A repair()
// helper is deliberately NOT implemented in F17 — if one is ever needed it
// must be a separate exported function, never conflated with validation.
//
// VALIDATION ≠ AUTHORIZATION (§4.5): a green result means "this structure
// respects the contract", never "this may run". Admission stays with the
// Governor; permission stays with the ToolExecutor authorization plane.

import type { ValidationResult } from "./index.js";
import {
  IR_TYPES,
  SUPPORTED_IR_SCHEMA_VERSIONS,
  UNKNOWN,
  isSerializable,
  validateKelyosIr,
  validateProvenance,
} from "./intelligence.js";

/** Version tag of THIS foundation validator, distinct from the base
 *  intelligence validator version so a proof records which layer decided. */
export const IR_VALIDATOR_VERSION = "f17.1" as const;

/** Stable, machine-readable issue codes. Tests and future subsystems match on
 *  these codes — never on message text (§11: structured, exploitable errors).
 *  Adding a code is additive; renaming/removing one is a breaking change. */
export const IR_ERROR_CODES = [
  "IR_NOT_OBJECT",
  "IR_IDENTITY_MISSING",
  "IR_IDENTITY_INVALID",
  "IR_SCHEMA_VERSION_UNSUPPORTED",
  "IR_BASE_STRUCTURE_INVALID",
  "IR_PROVENANCE_INVALID",
  "IR_INCOHERENT_PROVIDER",
  "IR_INCOHERENT_MODEL",
  "IR_INCOHERENT_IR_VERSION",
  "IR_NOT_SERIALIZABLE",
] as const;
export type IrErrorCode = (typeof IR_ERROR_CODES)[number];

/** Stable warning codes: real observations that never void the contract. */
export const IR_WARNING_CODES = [
  "IR_PROVENANCE_UNKNOWN",
  "IR_NOT_MARKED_VALIDATED",
] as const;
export type IrWarningCode = (typeof IR_WARNING_CODES)[number];

/** One structured finding. `path` is a JSON-pointer-like location rooted at
 *  "$" so a caller can diagnose the offending field without parsing text. */
export interface IrIssue {
  code: IrErrorCode | IrWarningCode;
  path: string;
  message: string;
}

/** The foundation result EXTENDS the existing ValidationResult contract
 *  additively (§9/§23-9): ok/errors keep their F16 meaning; issues/warnings
 *  add the structured layer. */
export interface IrValidationResult extends ValidationResult {
  issues: readonly IrIssue[];
}

/** Explicit validation context. Absent options fall back to the documented
 *  defaults — never to an environment variable or a hidden global (§12). */
export interface IrValidationContext {
  /** Require a non-empty `irId` (F17 policy). Default true. Set false ONLY to
   *  audit pre-F17 roots that legitimately carry no identity yet. */
  requireIdentity?: boolean;
  /** Accepted schema versions. Defaults to SUPPORTED_IR_SCHEMA_VERSIONS. */
  supportedVersions?: readonly string[];
}

function nonEmptyStr(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

/** Deterministic structural identity check: an irId, when required, must be a
 *  non-empty trimmed string free of embedded whitespace (ids are tokens). */
function isIrIdToken(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}

/** THE Validator Foundation entry point (§9). Pure, deterministic, fail-closed.
 *  Returns a decision; never mutates, repairs, normalizes or executes `input`. */
export function validateIr(
  input: unknown,
  context: IrValidationContext = {},
): IrValidationResult {
  const requireIdentity = context.requireIdentity !== false;
  const supported = context.supportedVersions ?? SUPPORTED_IR_SCHEMA_VERSIONS;
  const issues: IrIssue[] = [];
  const warningCodes: IrWarningCode[] = [];

  // 1. obviously invalid structure ------------------------------------------
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    issues.push({
      code: "IR_NOT_OBJECT",
      path: "$",
      message: "an IR must be a non-null, non-array object",
    });
    return build(issues, warningCodes);
  }

  // 2. base structural authority (composed, never duplicated) ----------------
  const base = validateKelyosIr(input);
  for (const err of base.errors) {
    issues.push({ code: "IR_BASE_STRUCTURE_INVALID", path: "$", message: err });
  }

  const x = input as Record<string, unknown>;

  // 3. explicit instance identity (§7) ---------------------------------------
  if (requireIdentity) {
    if (x.irId === undefined || x.irId === null) {
      issues.push({
        code: "IR_IDENTITY_MISSING",
        path: "irId",
        message: "irId is required by the F17 policy (unknown identity stays unknown, never assumed)",
      });
    } else if (!isIrIdToken(x.irId)) {
      issues.push({
        code: "IR_IDENTITY_INVALID",
        path: "irId",
        message: "irId must be a non-empty token without whitespace",
      });
    }
  }

  // 4. explicit schema version (§7) ------------------------------------------
  if (nonEmptyStr(x.irVersion) && !supported.includes(x.irVersion)) {
    issues.push({
      code: "IR_SCHEMA_VERSION_UNSUPPORTED",
      path: "irVersion",
      message: `schema version "${x.irVersion}" is not in [${supported.join(", ")}]`,
    });
  }

  // 5. provenance by contract (§8): optional, but when present it must hold.
  //    An absent/UNKNOWN provenance stays UNKNOWN — never invented, never a
  //    default that pretends to know. Provenance is NOT a validation authority
  //    beyond its own contract.
  if (x.provenance !== undefined && x.provenance !== null) {
    const prov = validateProvenance(x.provenance);
    for (const err of prov.errors) {
      issues.push({ code: "IR_PROVENANCE_INVALID", path: "provenance", message: err });
    }
    if (prov.ok && x.provenance && typeof x.provenance === "object") {
      const p = x.provenance as Record<string, unknown>;
      // 6. internal coherence (deterministic cross-field invariants) ---------
      // Only checked between CONCRETE declared values: UNKNOWN never clashes.
      if (
        nonEmptyStr(x.provider) && x.provider !== UNKNOWN &&
        nonEmptyStr(p.provider) && p.provider !== UNKNOWN &&
        p.provider !== x.provider
      ) {
        issues.push({
          code: "IR_INCOHERENT_PROVIDER",
          path: "provenance.provider",
          message: `provenance declares provider "${String(p.provider)}" but the IR root declares "${String(x.provider)}"`,
        });
      }
      if (
        nonEmptyStr(x.model) && x.model !== UNKNOWN &&
        nonEmptyStr(p.model) && p.model !== UNKNOWN &&
        p.model !== x.model
      ) {
        issues.push({
          code: "IR_INCOHERENT_MODEL",
          path: "provenance.model",
          message: `provenance declares model "${String(p.model)}" but the IR root declares "${String(x.model)}"`,
        });
      }
      if (
        nonEmptyStr(x.irVersion) &&
        nonEmptyStr(p.irVersion) && p.irVersion !== UNKNOWN &&
        p.irVersion !== x.irVersion
      ) {
        issues.push({
          code: "IR_INCOHERENT_IR_VERSION",
          path: "provenance.irVersion",
          message: `provenance declares irVersion "${String(p.irVersion)}" but the IR root declares "${String(x.irVersion)}"`,
        });
      }
      const unknownDeclared = ["source", "provider", "model", "modelVersion"].some(
        (f) => p[f] === UNKNOWN,
      );
      if (unknownDeclared) warningCodes.push("IR_PROVENANCE_UNKNOWN");
    }
  }

  // 7. declared invariants consistent with the base enum ---------------------
  //    (a REJECTED/UNVALIDATED declaration is legitimate state, reported as a
  //     warning only: the validator never rewrites it — §10 no silent repair.)
  if (x.validationStatus !== undefined && x.validationStatus !== "VALIDATED") {
    warningCodes.push("IR_NOT_MARKED_VALIDATED");
  }

  // 8. whole-IR serializability (payload-level check lives in the base; here
  //    ANY field carrying a function/symbol/bigint/undefined/cycle is caught).
  if (!isSerializable(input)) {
    issues.push({
      code: "IR_NOT_SERIALIZABLE",
      path: "$",
      message: "the IR contains a value that cannot survive JSON persistence (undefined/function/symbol/bigint or a cycle)",
    });
  }

  // IR_TYPES is referenced for a future payload-concretization hook ONLY; the
  // discriminant itself is validated by the base authority. This line keeps
  // the composition explicit without re-checking (single authority).
  void IR_TYPES;

  return build(issues, warningCodes);
}

// Fixed assembly order => deterministic errors[] and warnings[] every run.
function build(
  issues: readonly IrIssue[],
  warningCodes: readonly IrWarningCode[],
): IrValidationResult {
  const blocking = issues.filter(
    (i) => !(IR_WARNING_CODES as readonly string[]).includes(i.code),
  );
  const warnings = warningCodes.map((w) => `${w}: see issues context`);
  const result: IrValidationResult = {
    ok: blocking.length === 0,
    errors: blocking.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues,
    ...(warnings.length ? { warnings } : {}),
    validatorVersion: IR_VALIDATOR_VERSION,
  };
  return Object.freeze(result);
}
