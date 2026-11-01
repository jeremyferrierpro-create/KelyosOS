/**
 * KelyOS kernel — unified error contract (Phase 1).
 *
 * Every governed operation fails with a typed KernelError carrying a stable
 * machine code + HTTP status. Security refusals FAIL CLOSED: an unknown/absent
 * identity, missing scope, or absent prerequisite is a denial (401/403/503),
 * never a silent success. `publicMessage` is safe to return to a client; it must
 * never contain secrets, tokens, or internal stack detail.
 */

export type KernelErrorCode =
  | "unauthorized" // 401 — no valid identity/session
  | "forbidden" // 403 — identity valid but scope/tenant denied
  | "invalid_input" // 400 — malformed / failed validation
  | "unprocessable" // 422 — syntactically valid, semantically refused (named refusal, e.g. workspace provisioning)
  | "not_found" // 404
  | "conflict" // 409 — illegal state transition / duplicate
  | "rate_limited" // 429 — too many login attempts (temporary, progressive)
  | "timeout" // 504 — operation exceeded its deadline
  | "canceled" // 499 — client aborted
  | "unavailable" // 503 — prerequisite (DB/secret/provider) not configured
  | "internal"; // 500 — unexpected

const STATUS: Record<KernelErrorCode, number> = {
  unauthorized: 401,
  forbidden: 403,
  invalid_input: 400,
  unprocessable: 422,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  timeout: 504,
  canceled: 499,
  unavailable: 503,
  internal: 500,
};

export class KernelError extends Error {
  readonly code: KernelErrorCode;
  readonly status: number;
  readonly publicMessage: string;
  /** Optional non-sensitive structured detail safe to show a client. */
  readonly details?: Record<string, unknown>;

  constructor(code: KernelErrorCode, publicMessage: string, details?: Record<string, unknown>) {
    super(publicMessage);
    this.name = "KernelError";
    this.code = code;
    this.status = STATUS[code];
    this.publicMessage = publicMessage;
    this.details = details;
  }

  static unauthorized(msg = "Authentification requise.") {
    return new KernelError("unauthorized", msg);
  }
  static forbidden(msg = "Action non autorisée pour ce principal.") {
    return new KernelError("forbidden", msg);
  }
  static invalidInput(msg = "Requête invalide.", details?: Record<string, unknown>) {
    return new KernelError("invalid_input", msg, details);
  }
  /** Feature 039 (C-118) — refus sémantique NOMMÉ (provisionnement d'atelier) : 422 + code machine. */
  static unprocessable(msg = "Opération refusée.", details?: Record<string, unknown>) {
    return new KernelError("unprocessable", msg, details);
  }
  static notFound(msg = "Ressource introuvable.", details?: Record<string, unknown>) {
    return new KernelError("not_found", msg, details);
  }
  static conflict(msg = "Transition ou état incompatible.", details?: Record<string, unknown>) {
    return new KernelError("conflict", msg, details);
  }
  static rateLimited(msg = "Trop de tentatives. Réessayez plus tard.", retryAfterMs?: number) {
    return new KernelError("rate_limited", msg, retryAfterMs != null ? { retryAfterMs } : undefined);
  }
  static unavailable(msg = "Service temporairement indisponible.", details?: Record<string, unknown>) {
    return new KernelError("unavailable", msg, details);
  }
  static timeout(msg = "L'opération a dépassé son délai maximal.") {
    return new KernelError("timeout", msg);
  }
}
