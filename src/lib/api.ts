/**
 * Client Neon (via API Next.js) — wrappers fetch typés et tolérants hors-ligne pour
 * les surfaces NON gouvernées (réglages, stockage objet).
 *
 * Les opérations tolérantes retournent `null` / `[]` en cas d'indisponibilité DB
 * (503, réseau, etc.) pour que l'UI ne casse jamais.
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

async function getJSON<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { "content-type": "application/json" } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function postJSON<T>(url: string, body: unknown): Promise<T | null> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function delJSON<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { method: "DELETE" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** Clé `settings` canonique de la clé API d'un provider (partagée client/serveur). */
export const apiKeySettingKey = (provider: "openai" | "anthropic"): string => `secret.apikey.${provider}`;

export const api = {
  /** URL présignée de téléchargement pour un objet Neon S3 (null si S3/DB indispo).
   *  `bucket` = metadata.storageBucket (bucket exact où l'objet a été écrit). */
  getStorageUrl: (key: string, bucket?: string) =>
    getJSON<{ key: string; bucket?: string; url: string }>(
      `/api/storage?key=${encodeURIComponent(key)}${bucket ? `&bucket=${encodeURIComponent(bucket)}` : ""}`,
    ),
  /** Inventaire des réglages serveur (clé, chiffré?, date) — sans valeur. */
  fetchSettingsStatus: () => getJSON<{ key: string; encrypted: boolean; updatedAt: string }[]>("/api/settings"),
  /** Stocke un secret chiffré côté serveur (AES-256-GCM). */
  saveSecret: (key: string, value: string) =>
    postJSON<{ ok: boolean; key: string; encrypted: boolean }>("/api/settings", { key, value, isEncrypted: true }),
  deleteSecret: (key: string) => delJSON<{ ok: boolean; deleted: string }>(`/api/settings?key=${encodeURIComponent(key)}`),
};

