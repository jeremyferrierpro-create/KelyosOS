/**
 * Spec 060 / T041 — mapping configurable rôles → modèles vocaux (FR-013).
 *
 * Module PUR : les clés de réglage `voice.model.<role>` vivent dans la table
 * `settings` existante ; ce module décide quelles valeurs sont LICITES —
 * la validation catalogue fermé est faite côté SERVEUR contre les modèles
 * réellement installés dans Ollama (`/api/tags`), jamais contre ce que le
 * client prétend.
 *
 * Rôles couverts : brain / memory / code (Ollama). `voice` reste fixé au
 * runtime llama-server (FR-014 : LFM3-Audio est ÉCARTÉ d'Ollama — le
 * proposer dans le catalogue serait un mensonge de capacité).
 */
import type { VramRolePolicy } from "./vram-budget";

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";

/**
 * Catalogue FERMÉ mesuré : les modèles réellement installés dans Ollama
 * (`/api/tags`). Vit dans `src/lib` — la garde egress interdit `fetch()`
 * direct dans `src/app/api` (toute sortie passe par ce module borné).
 */
export async function ollamaModelCatalogue(): Promise<{ ok: boolean; models: string[] }> {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { ok: false, models: [] };
    const body = (await res.json()) as { models?: Array<{ name?: string }> };
    return { ok: true, models: (body.models ?? []).map((m) => m.name ?? "").filter(Boolean) };
  } catch {
    return { ok: false, models: [] };
  }
}

export const VOICE_MODEL_ROLES = ["brain", "memory", "code"] as const;
export type VoiceModelRole = (typeof VOICE_MODEL_ROLES)[number];

export const MODEL_SETTING_PREFIX = "voice.model.";
export const modelSettingKey = (role: VoiceModelRole) => `${MODEL_SETTING_PREFIX}${role}`;

export interface RoleModelEntry {
  role: VoiceModelRole;
  /** Modèle effectif : réglage si valide, sinon défaut de la politique VRAM. */
  model: string;
  source: "setting" | "default";
}

/**
 * Résout le modèle effectif d'un rôle à partir des lignes `settings`
 * (`key`/`value` simples — jamais chiffrées : ce sont des noms de modèles).
 * Une valeur de réglage n'est retenue QUE si elle appartient au catalogue
 * `available` (modèles Ollama réellement installés) — sinon repli honnête
 * sur le défaut et `source:"default"`.
 */
export function resolveRoleModels(
  settingsRows: Array<{ key: string; value: string }>,
  available: ReadonlySet<string>,
  defaults: Record<VoiceModelRole, string>,
): RoleModelEntry[] {
  const map = new Map(settingsRows.map((r) => [r.key, r.value.trim()]));
  return VOICE_MODEL_ROLES.map((role) => {
    const configured = map.get(modelSettingKey(role));
    const fallback = defaults[role];
    if (configured && available.has(configured)) {
      return { role, model: configured, source: "setting" };
    }
    return { role, model: fallback, source: "default" };
  });
}

/**
 * Validation serveur d'une valeur de réglage :
 *  - rôle hors liste fermée → refus ;
 *  - modèle absent du catalogue Ollama mesuré → refus NOMMÉ (FR-013 :
 *    catalogue fermé — on ne configure pas un modèle qui n'existe pas) ;
 *  - modèle trop long / caractères hors `[\w.:\-/]` → refus.
 */
export function validateModelChoice(
  role: string,
  model: string,
  available: ReadonlySet<string>,
): { ok: true } | { ok: false; reason: string } {
  if (!(VOICE_MODEL_ROLES as readonly string[]).includes(role)) {
    return { ok: false, reason: `rôle inconnu : ${role} — rôles admis : ${VOICE_MODEL_ROLES.join(", ")}` };
  }
  const m = model.trim();
  if (m.length === 0 || m.length > 80 || !/^[\w.:\-/]+$/.test(m)) {
    return { ok: false, reason: "nom de modèle invalide (≤ 80 car., [a-z0-9._:/-])" };
  }
  if (!available.has(m)) {
    return {
      ok: false,
      reason: `modèle « ${m} » absent du catalogue Ollama mesuré — installez-le d'abord (ollama pull)`,
    };
  }
  return { ok: true };
}

/**
 * Fusionne les réglages `voice.model.*` dans une politique VRAM : le modèle
 * configuré remplace `policy.model` (l'estimation et la résidence ne
 * changent pas — un modèle plus gros reste une décision de budget séparée,
 * jamais silencieuse).
 */
export function applyModelOverrides(
  policies: Record<string, VramRolePolicy>,
  entries: RoleModelEntry[],
): Record<string, VramRolePolicy> {
  const out: Record<string, VramRolePolicy> = { ...policies };
  for (const e of entries) {
    const base = out[e.role];
    if (base) out[e.role] = { ...base, model: e.model };
  }
  return out;
}
