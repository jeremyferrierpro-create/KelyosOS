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
