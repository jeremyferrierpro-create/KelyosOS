// @kelyos/governor/lifecycle — model lifecycle state machine (FOUNDATION-07 §6,
// COMPLETED in FOUNDATION-08 §4). ONE lifecycle authority (no parallel manager).
//
// F08 canonical chain:
//   UNAVAILABLE -> DISCOVERED -> AUTHORIZED -> LOADING -> LOADED -> BUSY
//     BUSY -> LOADED (end inference) ; LOADED -> RELEASING -> UNAVAILABLE
//     LOADING -> FAILED ; FAILED -> UNAVAILABLE (controlled re-arm)
//
// F07 legacy chain is PRESERVED (default initial state UNLOADED, unchanged
// edges) so the reservation ledger and F07-18 keep passing:
//   UNLOADED -> LOADING -> READY -> BUSY -> RELEASING -> UNLOADED (+ FAILED)
//
// Only declared transitions are allowed; anything else is refused fail-closed
// (e.g. UNLOADED -> BUSY, UNAVAILABLE -> LOADED, DISCOVERED -> BUSY). There is
// no implicit edge and no network IO here — this is a pure, deterministic
// bookkeeping machine. The gateway/provider own all backend IO.

export const MODEL_STATES = [
  // F07 legacy (kept): the reservation ledger's slot vocabulary.
  "UNLOADED",
  "LOADING",
  "READY",
  "BUSY",
  "RELEASING",
  "FAILED",
  // FOUNDATION-08 canonical: the controlled load/discover/authorize vocabulary.
  "UNAVAILABLE",
  "DISCOVERED",
  "AUTHORIZED",
  "LOADED",
] as const;
export type ModelState = (typeof MODEL_STATES)[number];

const ALLOWED: Record<ModelState, readonly ModelState[]> = {
  // -- legacy edges (F07) --------------------------------------------------
  UNLOADED: ["LOADING"],
  READY: ["BUSY", "RELEASING"],
  // -- shared / canonical edges (F08) --------------------------------------
  UNAVAILABLE: ["DISCOVERED"],
  DISCOVERED: ["AUTHORIZED", "UNAVAILABLE"],
  AUTHORIZED: ["LOADING", "UNAVAILABLE"],
  // LOADING may settle into either READY (legacy) or LOADED (canonical), or FAIL.
  LOADING: ["READY", "LOADED", "FAILED"],
  // BUSY drains back to READY (legacy) or LOADED (canonical); may fail/release.
  BUSY: ["READY", "LOADED", "FAILED", "RELEASING"],
  LOADED: ["BUSY", "RELEASING"],
  RELEASING: ["UNLOADED", "UNAVAILABLE", "FAILED"],
  // FAILED drains through a controlled release OR re-arms to UNAVAILABLE.
  FAILED: ["RELEASING", "UNAVAILABLE"],
};

export class LifecycleError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "LifecycleError";
    this.code = code;
  }
}

export function canTransition(from: ModelState, to: ModelState): boolean {
  return (ALLOWED[from] ?? []).includes(to);
}

/** Refuse an illegal edge (F07-18). Pure, deterministic. */
export function assertTransition(from: ModelState, to: ModelState): void {
  if (!canTransition(from, to)) {
    throw new LifecycleError("ILLEGAL_LIFECYCLE_TRANSITION", `cannot transition ${from} -> ${to}`);
  }
}

export interface LifecycleOptions {
  /** Canonical F08 flows start UNAVAILABLE; legacy flows default to UNLOADED. */
  initial?: ModelState;
}

/** A traceable single-model lifecycle. Each edge is validated; the transition
 *  history is retained so a reservation/inference can be reconstructed. */
export class ModelLifecycle {
  private state: ModelState;
  private readonly history: Array<{ from: ModelState; to: ModelState; at: string }> = [];

  constructor(private readonly modelId: string, opts: LifecycleOptions = {}) {
    const initial = opts.initial ?? "UNLOADED";
    if (!(MODEL_STATES as readonly string[]).includes(initial)) {
      throw new LifecycleError("ILLEGAL_LIFECYCLE_TRANSITION", `unknown initial state ${initial}`);
    }
    this.state = initial;
  }

  getModelId(): string {
    return this.modelId;
  }

  current(): ModelState {
    return this.state;
  }

  transitions(): ReadonlyArray<{ from: ModelState; to: ModelState; at: string }> {
    return this.history;
  }

  private to(to: ModelState): ModelState {
    assertTransition(this.state, to);
    const from = this.state;
    this.state = to;
    this.history.push({ from, to, at: new Date().toISOString() });
    return to;
  }

  // -- FOUNDATION-08 canonical discovery/authorization edges ---------------
  /** UNAVAILABLE -> DISCOVERED (the backend reports the model present). */
  discover(): ModelState {
    return this.to("DISCOVERED");
  }
  /** DISCOVERED -> AUTHORIZED (certified + policy allow). */
  authorize(): ModelState {
    return this.to("AUTHORIZED");
  }
  /** LOADING -> LOADED (canonical load success). */
  markLoaded(): ModelState {
    return this.to("LOADED");
  }
  /** BUSY -> LOADED (end of a canonical inference; slot kept, model resident). */
  completeInference(): ModelState {
    return this.to("LOADED");
  }
  /** RELEASING -> UNAVAILABLE (canonical unload completion). */
  unload(): ModelState {
    return this.to("UNAVAILABLE");
  }

  // -- shared edges (both vocabularies) ------------------------------------
  /** UNLOADED/AUTHORIZED -> LOADING. */
  beginLoad(): ModelState {
    return this.to("LOADING");
  }
  /** READY -> BUSY == a valid reservation occupation (also valid from LOADED). */
  reserve(): ModelState {
    return this.to("BUSY");
  }
  /** RELEASING begins the unload. Valid from READY/LOADED/BUSY/FAILED. */
  beginRelease(): ModelState {
    return this.to("RELEASING");
  }
  /** Any active edge into FAILED (LOADING/READY/BUSY/RELEASING). */
  fail(): ModelState {
    return this.to("FAILED");
  }

  // -- FOUNDATION-07 legacy edges (kept for the reservation ledger) --------
  /** LOADING -> READY. */
  markReady(): ModelState {
    return this.to("READY");
  }
  /** BUSY -> READY (legacy end of execution). */
  completeExecution(): ModelState {
    return this.to("READY");
  }
  /** RELEASING -> UNLOADED (legacy unload completion). */
  finishRelease(): ModelState {
    return this.to("UNLOADED");
  }
}
