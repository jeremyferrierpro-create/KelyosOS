/**
 * KelyOS — toolcall-bridge (spec 060 phase 2, T021 — cœur gouverné).
 *
 * Pont entre les appels d'outils du modèle vocal et le catalogue FERMÉ :
 *   function_call (realtime) → parse → validation schéma (catalog-voice)
 *   → routage par statut :
 *       `local`    → exécution locale immédiate (résolveurs, mémoire KV)
 *       `governed` → demande de PROPOSITION #09 (fingerprint + scopes) —
 *                    JAMAIS d'exécution directe depuis la voix ;
 *       `declared` → honnêtement signalé « pas encore câblé » ;
 *       inconnu    → refus explicite.
 *
 * Module PUR : aucune E/S, aucun effet de bord. La proposition #09 réelle
 * (attente consentement → kernel) est la responsabilité de l'appelant —
 * ce module produit la DEMANDE, il n'exécute rien de gouverné.
 */
import { validateVoiceParams, voiceToolByCallName, type VoiceParamFailure, type VoiceTool } from "./catalog-voice";

/** Appel d'outil tel que le realtime API le livre (`response.output_item.done`, item.type === "function_call"). */
export interface VoiceToolCall {
  name: string;
  arguments: Record<string, unknown>;
  /** `call_id` de l'item function_call — nécessaire pour `function_call_output`. */
  callId?: string;
}

/** Extrait un appel d'outil d'un événement `response.output_item.done`. null si pas un function_call. */
export function parseFunctionCallEvent(msg: unknown): VoiceToolCall | null {
  const m = msg as { type?: string; item?: Record<string, unknown> };
  if (m?.type !== "response.output_item.done") return null;
  const item = m.item;
  if (!item || item.type !== "function_call") return null;
  const name = typeof item.name === "string" ? item.name : "";
  if (!name) return null;
  let args: Record<string, unknown> = {};
  if (typeof item.arguments === "string") {
    try {
      const parsed = JSON.parse(item.arguments) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      return null; // arguments JSON cassé → refus, pas d'exécution
    }
  } else if (item.arguments && typeof item.arguments === "object") {
    args = item.arguments as Record<string, unknown>;
  }
  const callId = typeof item.call_id === "string" ? item.call_id : typeof item.id === "string" ? item.id : undefined;
  return { name, arguments: args, callId };
}

export type ToolCallDecision =
  | { kind: "local"; tool: VoiceTool; params: Record<string, string> }
  | { kind: "governed"; tool: VoiceTool; params: Record<string, string>; proposal: VoiceProposal }
  | { kind: "declared"; tool: VoiceTool; params: Record<string, string> }
  /**
   * `tool`/`failure` présents quand l'échec est une VALIDATION de paramètres
   * (T023) : l'appelant peut alors tenter une clarification bornée au lieu
   * d'un refus sec. `tool` absent = intention hors catalogue (non clarifiable).
   */
  | { kind: "rejected"; reason: string; tool?: VoiceTool; failure?: VoiceParamFailure };

/** Demande de proposition #09 — ce que l'utilisateur devra approuver. */
export interface VoiceProposal {
  /** Empreinte stable de la demande (intent + params triés) — idempotence #09. */
  fingerprint: string;
  intent: string;
  summary: string;
  params: Record<string, string>;
}

/** Empreinte djb2 — suffisant pour l'idempotence d'une proposition (pas un secret). */
export function proposalFingerprint(intent: string, params: Record<string, string>): string {
  const canonical = intent + "|" + Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  let h = 5381;
  for (let i = 0; i < canonical.length; i++) h = ((h << 5) + h + canonical.charCodeAt(i)) >>> 0;
  return `v1-${h.toString(16)}`;
}

/**
 * Décide du sort d'un appel d'outil. `validate` d'abord (catalog-voice),
 * puis routage par statut. Un intent `governed` produit une proposition —
 * l'appelant l'exécute UNIQUEMENT après consentement #09.
 */
export function decideToolCall(call: VoiceToolCall): ToolCallDecision {
  // Le modèle émet des noms realtime (`memory_remember`) — on re-normalise
  // vers l'intent catalogue (`memory.remember`) ; hors catalogue → refus.
  const tool = voiceToolByCallName(call.name);
  if (!tool) return { kind: "rejected", reason: `intention hors catalogue: ${call.name}` };

  const v = validateVoiceParams(tool, call.arguments);
  if (!v.ok) return { kind: "rejected", reason: v.reason, tool, failure: v.failure };

  if (tool.status === "local") return { kind: "local", tool, params: v.params };
  if (tool.status === "declared") return { kind: "declared", tool, params: v.params };

  return {
    kind: "governed",
    tool,
    params: v.params,
    proposal: {
      fingerprint: proposalFingerprint(tool.id, v.params),
      intent: tool.id,
      summary: `${tool.id}(${Object.entries(v.params).map(([k, x]) => `${k}=${x}`).join(", ")})`,
      params: v.params,
    },
  };
}
