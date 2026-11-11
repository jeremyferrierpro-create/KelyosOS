/**
 * Client Neon (via API Next.js) — wrappers fetch typés pour les surfaces
 * réglages et stockage objet.
 *
 * Feature 046 (D-FK-02, FR-014) : ces deux surfaces sont passées sous session + portée et
 * rendent désormais l'**enveloppe gouvernée**. Le client ne peut donc plus tolérer : un
 * `null` sur tout `!res.ok` transformait un 401 en **inventaire vide** et un 403 en
 * « Renseigne DATABASE_URL » — une garde vraie côté serveur devenait fausse à l'écran.
 * Distinguer le **refus** (400/401/403/422, la décision est rendue **telle quelle**, avec le
 * message et la corrélation du serveur) de l'**indisponibilité** (503/500/réseau) est le
 * contract de ce module : `null` n'existe plus.
 *
 * Feature 015 : les missions et les artefacts ne passent PLUS par ce client. Leurs
 * routes exigent une session et rendent une enveloppe gouvernée : voir
 * `src/lib/persistenceClient.ts`, qui lève au lieu de renvoyer un `null` ambigu.
 */
export type {
  RemoteArtifact,
  RemoteMission,
  MissionPayload,
  ArtifactPayload,
} from "./persistenceClient";
export {
  fromRemoteMission,
  fromRemoteArtifact,
  toRemoteSubtask,
} from "./persistenceClient";

/** Un refus est une DÉCISION ; une indisponibilité est un état du serveur. Les deux se rendent différemment. */
export type ApiFailureKind = "refusal" | "unavailable";

export interface ApiError {
  kind: ApiFailureKind;
  /** Code machine de l'enveloppe (`unauthorized`, `forbidden`, `unprocessable`…), sinon `http_<statut>`. */
  code: string;
  /** Message du SERVEUR, jamais inventé ici. */
  message: string;
  /** Corrélation à donner à l'opérateur pour retrouver la ligne `[governance]`. */
  correlationId?: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const REFUSAL_STATUSES = new Set([400, 401, 403, 422]);

interface RawEnvelope {
  ok?: boolean;
  data?: unknown;
  error?: { code?: string; message?: string };
  correlationId?: string;
}

async function toResult<T>(res: Response): Promise<ApiResult<T>> {
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const env = (json ?? {}) as RawEnvelope;
  if (res.ok) return { ok: true, data: ("data" in env ? env.data : json) as T };
  return {
    ok: false,
    error: {
      kind: REFUSAL_STATUSES.has(res.status) ? "refusal" : "unavailable",
      code: typeof env.error?.code === "string" ? env.error.code : `http_${res.status}`,
      message: typeof env.error?.message === "string" && env.error.message
        ? env.error.message
        : `Le serveur a répondu ${res.status}.`,
      ...(env.correlationId ? { correlationId: env.correlationId } : {}),
    },
  };
}

function networkError(que: unknown): ApiResult<never> {
  return {
    ok: false,
    error: {
      kind: "unavailable",
      code: "network",
      message: `Serveur injoignable : ${que instanceof Error ? que.message : "réseau"}.`,
    },
  };
}

async function getJSON<T>(url: string): Promise<ApiResult<T>> {
  try {
    return await toResult<T>(await fetch(url, { headers: { "content-type": "application/json" }, credentials: "same-origin" }));
  } catch (e) {
    return networkError(e);
  }
}

async function postJSON<T>(url: string, body: unknown): Promise<ApiResult<T>> {
  try {
    return await toResult<T>(
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "same-origin",
      }),
    );
  } catch (e) {
    return networkError(e);
  }
}

async function delJSON<T>(url: string): Promise<ApiResult<T>> {
  try {
    return await toResult<T>(await fetch(url, { method: "DELETE", credentials: "same-origin" }));
  } catch (e) {
    return networkError(e);
  }
}

/** Clé `settings` canonique de la clé API d'un provider (partagée client/serveur). */
export const apiKeySettingKey = (provider: "openai" | "anthropic"): string => `secret.apikey.${provider}`;

export interface SettingsStatusRow {
  key: string;
  encrypted: boolean;
  updatedAt: string;
}

export interface StorageLink {
  key: string;
  bucket: string;
  url: string;
  expiresInSeconds: number;
}

export const api = {
  /**
   * URL présignée de téléchargement (900 s, valeur contractuelle).
   * 046 : le **bucket n'est plus une entrée client** — la route refuse le paramètre ; on ne
   * passe plus qu'une clé et, pour dériver la cible, une catégorie (`assets|media|documents|
   * exports|uploads|backups`).
   */
  getStorageUrl: (key: string, category?: string) =>
    getJSON<StorageLink>(
      `/api/storage?key=${encodeURIComponent(key)}${category ? `&category=${encodeURIComponent(category)}` : ""}`,
    ),
  /** Inventaire des réglages serveur (clé, chiffré?, date) — sans valeur, sous `settings:read`. */
  fetchSettingsStatus: () => getJSON<SettingsStatusRow[]>("/api/settings"),
  /** Pose d'un secret chiffré côté serveur (AES-256-GCM), sous `settings:write` et dans la fenêtre de clés. */
  saveSecret: (key: string, value: string) =>
    postJSON<{ ok: boolean; key: string; encrypted: boolean }>("/api/settings", { key, value, isEncrypted: true }),
  /** Retrait d'un secret, sous `settings:write` et dans la fenêtre de clés. */
  deleteSecret: (key: string) =>
    delJSON<{ ok: boolean; deleted: string }>(`/api/settings?key=${encodeURIComponent(key)}`),
};


