/**
 * Feature 025 (P061) — client PUR des connecteurs (T010).
 *
 * Fail-fermé : un corps inattendu n'est JAMAIS un succès. Le client lit les formes brutes du
 * contrat (§ 1 et § 2.1 à la racine ; refus 401/403/400 sous l'enveloppe du noyau verbatim) et
 * ne devine pas un état que le serveur n'a pas dit — « pas de liste » n'est pas « liste vide »,
 * « pas de status » n'est pas « ok ». Aucune valeur de clé ne transite jamais par ici (le
 * serveur ne la rend pas).
 */

/** Les trois états serveur du contrat § 1 — le client ne calcule JAMAIS l'état (FR-016). */
export type ClientConnectorState = "configured" | "blocked" | "reserved";

export interface ClientConnector {
  id: string;
  kind: "operator" | "product";
  label: string;
  state: ClientConnectorState;
  missing: string[];
  ops: string[];
}

export interface ClientConnectorList {
  connectors: ClientConnector[];
  generatedAt: string;
}

export type ClientRunResult =
  | { kind: "ok"; id: string; op: string; data: unknown; trace: { durationMs: number; bytes: number; correlationId?: string } }
  | { kind: "blocked"; id: string; missing: string[]; message: string }
  | { kind: "refused"; code: string; reason?: string; message: string }
  | { kind: "invalid"; message: string; keys?: string[] }
  | { kind: "upstream_error"; code: "upstream_timeout" | "upstream_too_large" | "upstream_error" | "upstream_unreachable"; message: string; upstreamStatus?: number; timeoutMs?: number; maxBytes?: number }
  | { kind: "unparseable"; reason: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Parse la réponse GET — forme du contrat § 1 **à la racine** (`{connectors, generatedAt}`).
 * Strict : un `connectors` qui n'est pas un tableau d'objets `{id, kind, label, state, ops}`
 * rend `null` — jamais une liste vidée. Une enveloppe noyau (`ok:false`, refus 401/403) n'est
 * pas une liste : `null`, fail-fermé.
 */
export function parseConnectorList(body: unknown): ClientConnectorList | null {
  if (!isRecord(body) || body.ok !== undefined) return null;
  const data = body as { connectors?: unknown; generatedAt?: unknown };
  if (!Array.isArray(data.connectors) || typeof data.generatedAt !== "string") return null;
  const connectors: ClientConnector[] = [];
  for (const item of data.connectors) {
    if (!isRecord(item)) return null;
    const { id, kind, label, state, ops, missing } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof label !== "string") return null;
    if (kind !== "operator" && kind !== "product") return null;
    if (state !== "configured" && state !== "blocked" && state !== "reserved") return null;
    if (!Array.isArray(ops) || !ops.every((o) => typeof o === "string")) return null;
    if (missing !== undefined && (!Array.isArray(missing) || !missing.every((m) => typeof m === "string"))) return null;
    connectors.push({ id, kind, label, state, missing: (missing as string[] | undefined) ?? [], ops: ops as string[] });
  }
  return { connectors, generatedAt: data.generatedAt };
}

/**
 * Parse la réponse POST. Les cinq formes du contrat (§ 2.1–2.5 + enveloppe noyau 401/403/400)
 * sont distinctes et NEVER confondues : un `403` du noyau est `refused`, un 503 `blocked` est
 * `blocked`, une réponse qui ne ressemble à rien est `unparseable` — jamais un succès deviné.
 */
export function parseConnectorResult(res: { status: number; body: unknown }): ClientRunResult {
  const { status, body } = res;

  // Enveloppe du noyau (401/403/400 verbatim) : `{ok:false, error:{code,message,details}}`.
  if (isRecord(body) && body.ok === false && isRecord(body.error)) {
    const error = body.error as { code?: unknown; message?: unknown; details?: unknown };
    const message = typeof error.message === "string" ? error.message : "Refusé par le noyau.";
    const code = typeof error.code === "string" ? error.code : "unknown";
    const details = isRecord(error.details) ? (error.details as Record<string, unknown>) : {};
    if (status === 403) {
      const reason = typeof details.reason === "string" ? details.reason : undefined;
      return { kind: "refused", code, ...(reason !== undefined ? { reason } : {}), message };
    }
    if (status === 400) {
      const keys = Array.isArray(details.keys) ? (details.keys as unknown[]).filter((k) => typeof k === "string") as string[] : undefined;
      return { kind: "invalid", message, ...(keys !== undefined ? { keys } : {}) };
    }
    if (status === 401) return { kind: "refused", code, message };
    return { kind: "unparseable", reason: `corps noyau inattendu (status ${status}, code ${code})` };
  }

  if (isRecord(body)) {
    if (body.status === "ok" && typeof body.id === "string" && isRecord(body.trace)) {
      const trace = body.trace as { durationMs?: unknown; bytes?: unknown; correlationId?: unknown };
      if (typeof trace.durationMs !== "number" || typeof trace.bytes !== "number") {
        return { kind: "unparseable", reason: "trace incomplète" };
      }
      return {
        kind: "ok",
        id: body.id,
        op: typeof body.op === "string" ? body.op : "",
        data: body.data,
        trace: {
          durationMs: trace.durationMs,
          bytes: trace.bytes,
          ...(typeof trace.correlationId === "string" ? { correlationId: trace.correlationId } : {}),
        },
      };
    }
    if (body.status === "blocked" && Array.isArray(body.missing)) {
      const missing = (body.missing as unknown[]).filter((m) => typeof m === "string") as string[];
      return {
        kind: "blocked",
        id: typeof body.id === "string" ? body.id : "",
        missing,
        message: typeof body.message === "string" ? body.message : "Connecteur non configuré, aucune requête émise.",
      };
    }
    if (body.status === "error" && typeof body.code === "string") {
      const code = body.code;
      if (
        code === "upstream_timeout" ||
        code === "upstream_too_large" ||
        code === "upstream_error" ||
        code === "upstream_unreachable"
      ) {
        return {
          kind: "upstream_error",
          code,
          message:
            typeof body.message === "string"
              ? body.message
              : code === "upstream_timeout"
                ? "Le délai déclaré du connecteur est dépassé."
                : code === "upstream_too_large"
                  ? "La réponse dépasse la borne déclarée — aucun contenu partiel."
                  : "Le fournisseur n'a pas donné de réponse exploitable.",
          ...(typeof body.upstreamStatus === "number" ? { upstreamStatus: body.upstreamStatus } : {}),
          ...(typeof body.timeoutMs === "number" ? { timeoutMs: body.timeoutMs } : {}),
          ...(typeof body.maxBytes === "number" ? { maxBytes: body.maxBytes } : {}),
        };
      }
    }
  }
  return { kind: "unparseable", reason: `forme inconnue (status HTTP ${status})` };
}
