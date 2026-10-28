/**
 * KelyOS kernel — timeout / cancellation (Phase 1).
 *
 * A single helper that bounds any async operation by a deadline and honors the
 * caller's abort signal. On expiry it raises a `timeout` (504) and ABORTS the
 * underlying work; a timeout is a failure, never a partial success. Node 18+ /
 * modern browsers expose AbortSignal.any.
 */
import { KernelError } from "./errors";
import { runtimeTimeoutMs } from "./config";
import type { DispatchOutcome } from "./state-machine";

export interface WithTimeoutOpts {
  ms?: number;
  signal?: AbortSignal;
}

/** Runs `fn(receivedSignal)` bounded by a deadline; aborts on timeout/cancel. */
export async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: WithTimeoutOpts = {},
): Promise<T> {
  const ms = opts.ms ?? runtimeTimeoutMs();
  const ctrl = new AbortController();
  const external = opts.signal;

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort(KernelError.timeout());
  }, ms);

  const onExternalAbort = () => ctrl.abort(new KernelError("canceled", "Opération annulée."));
  if (external) {
    if (external.aborted) onExternalAbort();
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    return await fn(ctrl.signal);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw timedOut ? KernelError.timeout() : new KernelError("canceled", "Opération annulée.");
    }
    // Propagate an abort reason carried on the controller signal.
    const reason = ctrl.signal.reason;
    if (reason instanceof KernelError && ctrl.signal.aborted) throw reason;
    throw err;
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener("abort", onExternalAbort);
  }
}

export interface WithTimeoutTrackedOpts extends WithTimeoutOpts {
  /**
   * LOT 17 : durée maximale (ms) d'attente APRÈS un abort/timeout pour observer
   * si l'outil coopère (se termine sur le signal). Au-delà, l'issue est déclarée
   * INCERTAINE faute de preuve d'arrêt. Défaut 50 ms.
   */
  graceMs?: number;
}

/**
 * LOT 17 (§2, D3, SM8) — Variante de `withTimeout` qui OBSERVE la coopérativité
 * et distingue un échec/annulation DÉMONTRÉS d'une ISSUE INCONNUE.
 *
 * - L'outil rend/échoue de sa propre erreur avant tout abort → `done` / erreur remontée.
 * - Abort (cancel externe ou deadline) puis l'outil REJETE dans la grâce →
 *   `cancelled-confirmed` / `timeout-confirmed` (arrêt DÉMONTRÉ : aucun résultat produit).
 * - Abort puis l'outil SE RÉSOUT quand même (ignore le signal), ou ne rend pas dans
 *   la grâce → `uncertain` : le `lateResult` n'est JAMAIS revendiqué comme succès.
 *
 * `withTimeout` (existant) reste INTACT : aucun appelant LOT 1–16 n'est cassé.
 */
export async function withTimeoutTracked<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  opts: WithTimeoutTrackedOpts = {},
): Promise<DispatchOutcome> {
  const ms = opts.ms ?? runtimeTimeoutMs();
  const graceMs = opts.graceMs ?? 50;
  const ctrl = new AbortController();
  const external = opts.signal;

  // L'opération n'est JAMAIS laissée « unhandled » : on capture sa settling.
  type Settled = { status: "resolved"; value: T } | { status: "rejected"; error: unknown };
  const op: Promise<Settled> = (async () => {
    try {
      return { status: "resolved" as const, value: await fn(ctrl.signal) };
    } catch (error) {
      return { status: "rejected" as const, error };
    }
  })();

  // Drapeaux d'abort posés SYNCHRONONEMENT avant ctrl.abort() pour que la
  // classification soit indépendante de l'ordre de settling (race op vs abort).
  let deadlineHit = false;
  let cancelHit = false;

  // Différé résolu dès qu'un abort (deadline ou cancel externe) se produit.
  let markAborted: ((kind: "timeout" | "cancel") => void) | null = null;
  const abortPromise = new Promise<"timeout" | "cancel">((res) => { markAborted = res; });

  const timer = setTimeout(() => {
    deadlineHit = true;
    ctrl.abort(KernelError.timeout());
    markAborted?.("timeout");
  }, ms);

  const onExternalAbort = () => {
    cancelHit = true;
    ctrl.abort(new KernelError("canceled", "Opération annulée."));
    markAborted?.("cancel");
  };
  if (external) {
    if (external.aborted) onExternalAbort();
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }

  const first = await Promise.race([
    op.then((r) => ({ type: "op" as const, r })),
    abortPromise.then((kind) => ({ type: "abort" as const, kind })),
  ]);

  clearTimeout(timer);
  if (external) external.removeEventListener("abort", onExternalAbort);

  // AUCUN abort impliqué : comportement standard (succès ou erreur propre).
  if (first.type === "op" && !deadlineHit && !cancelHit) {
    if (first.r.status === "resolved") return { kind: "done", value: first.r.value };
    throw first.r.error; // erreur propre à l'outil → FAILED (géré par l'appelant)
  }

  // Un abort est en jeu. On détermine sa nature via les drapeaux (pas la race).
  const kind: "timeout" | "cancel" = deadlineHit ? "timeout" : "cancel";
  const reason = kind === "timeout" ? "ignored-timeout" : "ignored-abort";

  // Récupère la settling de l'outil : déjà observée si `op` a gagné la race,
  // sinon on l'observe pendant une grâce bornée pour démontrer la coopérativité.
  let settled: Settled | "noSettle";
  if (first.type === "op") {
    settled = first.r;
  } else {
    const grace = new Promise<"noSettle">((res) => setTimeout(() => res("noSettle"), graceMs));
    settled = await Promise.race([op, grace]);
  }

  if (settled === "noSettle") {
    // L'arrêt effectif n'est PAS démontré → issue prudente, jamais relancée.
    return { kind: "uncertain", reason };
  }
  if (settled.status === "rejected") {
    // L'outil a REJETÉ après l'abort : son arrêt est DÉMONTRÉ (il n'a produit
    // AUCUN résultat au-delà de la deadline/de l'annulation). Le motif (timeout
    // vs cancel) est connu de NOTRE abort, indépendamment de la valeur rejetée —
    // un outil coopératif peut rejeter avec n'importe quelle erreur.
    return kind === "timeout" ? { kind: "timeout-confirmed" } : { kind: "cancelled-confirmed" };
  }
  // L'outil s'est RÉSOLU malgré l'abort : il a ignoré le signal. Le lateResult
  // n'est JAMAIS persisté comme succès (§3 LOT 17).
  return { kind: "uncertain", reason, lateResult: settled.value };
}
