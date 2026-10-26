/**
 * Client Neon (via API Next.js) — wrappers fetch typés et tolérants hors-ligne.
 * Toutes les opérations retournent `null` / `[]` en cas d'indisponibilité DB
 * (503 "non configuré", réseau, etc.) pour que l'UI ne casse jamais.
 */
import type { AgentId, FileDoc, Mission, Subtask } from "./types";

export interface RemoteArtifact {
  id: string;
  projectId: string | null;
  missionId: string | null;
  title: string;
  type: string;
  filePath: string | null;
  content: string;
  version: number;
  metadata?: { authorAgent?: string; [k: string]: unknown };
  createdAt: string;
}

export interface RemoteMission {
  id: string;
  projectId: string | null;
  title: string;
  goal: string;
  plan?: { subtasks: RemoteSubtask[] };
  status: string;
  createdAt: string;
}

interface RemoteSubtask {
  id: string;
  agentId: string;
  description: string;
  status: string;
  output?: string;
  dependencies?: string[];
}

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

/** Payload minimal pour créer une mission serveur. */
export interface MissionPayload {
  projectId?: string;
  title: string;
  goal: string;
  plan?: { subtasks: RemoteSubtask[] };
  status?: "pending" | "running" | "completed" | "failed";
}

/** Payload minimal pour sauvegarder un artefact serveur. */
export interface ArtifactPayload {
  projectId?: string;
  missionId?: string;
  title: string;
  type: "spec" | "code" | "design" | "test" | "doc" | "dwwm_deliverable";
  filePath?: string;
  content: string;
  version?: number;
  metadata?: Record<string, unknown>;
}

export const api = {
  fetchArtifacts: (filter = "") => getJSON<RemoteArtifact[]>(`/api/artifacts${filter}`),
  fetchMissions: (filter = "") => getJSON<RemoteMission[]>(`/api/missions${filter}`),
  fetchProjects: () => getJSON<{ id: string; slug: string }[]>("/api/projects"),
  createProject: (payload: { name: string; slug?: string; description?: string }) =>
    postJSON<{ id: string }>("/api/projects", payload),
  createMission: (payload: MissionPayload) => postJSON<RemoteMission>("/api/missions", payload),
  saveArtifact: (payload: ArtifactPayload) => postJSON<RemoteArtifact>("/api/artifacts", payload),
  deleteArtifact: (id: string) =>
    delJSON<{ ok: boolean; deleted: string; s3Purged?: boolean }>(`/api/artifacts?id=${encodeURIComponent(id)}`),
  deleteProject: (id: string) => delJSON<{ ok: boolean; deleted: string }>(`/api/projects?id=${encodeURIComponent(id)}`),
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

/* ─────────────── Mapping serveur → modèles client ─────────────── */

const VALID_AGENTS: AgentId[] = ["atlas", "sage", "forge", "quill", "iris", "ledger", "echo"];
const asAgent = (s: string): AgentId => (VALID_AGENTS.includes(s as AgentId) ? (s as AgentId) : "atlas");

function kindFromType(t: string): FileDoc["kind"] {
  switch (t) {
    case "code":
      return "code";
    case "data":
      return "data";
    case "design":
      return "note";
    default:
      return "md"; // spec | doc | dwwm_deliverable
  }
}

function mapSub(s: RemoteSubtask, i: number): Subtask {
  const status =
    s.status === "done" ? "done" : s.status === "running" ? "running" : s.status === "failed" ? "failed" : "queued";
  return {
    id: s.id || `sub-${i}`,
    agentId: asAgent(s.agentId),
    title: s.description || `Sous-tâche ${i + 1}`,
    status,
    output: s.output || "",
    deps: s.dependencies || [],
  };
}

export function fromRemoteMission(r: RemoteMission): Mission {
  return {
    id: r.id,
    remoteId: r.id,
    title: r.title,
    prompt: r.goal,
    status:
      r.status === "completed" ? "done" : r.status === "failed" ? "failed" : r.status === "running" ? "running" : "planning",
    createdAt: Date.parse(r.createdAt) || Date.now(),
    subtasks: (r.plan?.subtasks || []).map(mapSub),
    result: "",
    engine: "real",
  };
}

export function fromRemoteArtifact(r: RemoteArtifact): FileDoc {
  return {
    id: r.id,
    remoteId: r.id,
    name: r.filePath || r.title,
    kind: kindFromType(r.type),
    content: r.content,
    createdBy: r.metadata?.authorAgent ? asAgent(r.metadata.authorAgent) : "atlas",
    missionId: r.missionId || undefined,
    projectId: r.projectId || undefined,
    ts: Date.parse(r.createdAt) || Date.now(),
  };
}

/** Convertit une sous-tâche client en payload serveur (enum de statut conforme). */
export function toRemoteSubtask(t: Subtask): RemoteSubtask {
  const status =
    t.status === "done" ? "done" : t.status === "running" ? "running" : t.status === "failed" ? "failed" : "pending";
  return {
    id: t.id,
    agentId: t.agentId,
    description: t.title,
    status,
    output: t.output,
    dependencies: t.deps,
  };
}
