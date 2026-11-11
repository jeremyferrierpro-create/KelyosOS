/**
 * Feature 015 — client GOUVERNÉ des missions et des artefacts.
 *
 * Pourquoi ce module existe : `/api/missions` et `/api/artifacts` ne renvoient plus un
 * tableau nu mais l'enveloppe gouvernée `{ ok, data, correlationId }`, et refusent
 * désormais toute requête sans session. Le vieux client tolérant (`api.ts`) rendait
 * `null` sur refus — un `null` ne se distingue pas de « aucune mission », ce qui
 * laisserait croire que la base est vide alors qu'on n'a simplement pas le droit.
 *
 * Ici : une réponse illisible ou un refus LÈVE une `PersistenceClientError` typée.
 * L'appelant décide explicitement quoi faire de la dégradation.
 *
 * Rien n'est jamais envoyé qui ne soit pas demandé : pas de `tenantId`, pas de slug,
 * pas d'en-tête `authorization`. La session vit dans un cookie HttpOnly same-origin.
 */
import type { z } from "zod";

import type { ArtifactSaveSchema } from "@/lib/validators";
import type { FileDoc, Mission, Subtask } from "./types";

export interface RemoteSubtask {
  id: string;
  agentId: string;
  description: string;
  status: string;
  output?: string;
  dependencies?: string[];
}

export interface RemoteMission {
  id: string;
  /** Identifiant du workspace GOUVERNÉ (jamais la colonne legacy `project_id`). */
  projectId: string | null;
  title: string;
  goal: string;
  plan?: { subtasks: RemoteSubtask[] };
  status: string;
  currentAgent?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
}

export interface RemoteArtifact {
  id: string;
  projectId: string | null;
  missionId: string | null;
  title: string;
  type: string;
  filePath: string | null;
  content: string;
  version: number;
  metadata?: { authorAgent?: string; [k: string]: unknown } | null;
  createdAt: string;
}

/** Payload minimal pour créer une mission serveur. */
export interface MissionPayload {
  projectId?: string;
  title: string;
  goal: string;
  plan?: { subtasks: RemoteSubtask[] };
  status?: "pending" | "running" | "completed" | "failed";
}

/**
 * Payload minimal pour sauvegarder un artefact serveur.
 *
 * 030 T016/T021 — la liste des types n'est **pas** re-déclarée ici : elle est déduite du contrat
 * `ArtifactSaveSchema`, seule frontière du type (mesuré : la colonne `artifacts.type` est un
 * `varchar(50)` sans `CHECK`, `log/v8-probe-atelier.log` § 2). Une troisième copie eût permis
 * d'écrire `type: "diagram"` à l'écran et de voir la valeur **disparaître** au serveur sans bruit.
 * L'import reste **type-only** : le bundle navigateur ne reçoit pas zod pour autant.
 */
export interface ArtifactPayload {
  projectId?: string;
  missionId?: string;
  title: string;
  type: z.infer<typeof ArtifactSaveSchema>["type"];
  filePath?: string;
  content: string;
  version?: number;
  metadata?: Record<string, unknown>;
}

export class PersistenceClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;

  constructor(code: string, message: string, status: number, correlationId?: string) {
    super(message);
    this.name = "PersistenceClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function str(v: unknown, field: string): string {
  if (typeof v !== "string") {
    throw new PersistenceClientError("invalid_response", `Champ « ${field} » illisible.`, 200);
  }
  return v;
}

function nullableStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function toSubtask(v: unknown): RemoteSubtask {
  if (!isRecord(v)) {
    throw new PersistenceClientError("invalid_response", "Sous-tâche illisible.", 200);
  }
  return {
    id: str(v.id, "subtask.id"),
    agentId: str(v.agentId, "subtask.agentId"),
    description: typeof v.description === "string" ? v.description : "",
    status: typeof v.status === "string" ? v.status : "pending",
    output: typeof v.output === "string" ? v.output : undefined,
    dependencies: Array.isArray(v.dependencies)
      ? v.dependencies.filter((d): d is string => typeof d === "string")
      : undefined,
  };
}

/** Décode une mission ; une seule ligne illisible fait échouer tout le lot. */
function toMission(v: unknown): RemoteMission {
  if (!isRecord(v)) {
    throw new PersistenceClientError("invalid_response", "Mission illisible.", 200);
  }
  const plan = isRecord(v.plan) && Array.isArray(v.plan.subtasks)
    ? { subtasks: v.plan.subtasks.map(toSubtask) }
    : undefined;
  return {
    id: str(v.id, "mission.id"),
    projectId: nullableStr(v.projectId),
    title: str(v.title, "mission.title"),
    goal: str(v.goal, "mission.goal"),
    plan,
    status: str(v.status, "mission.status"),
    currentAgent: nullableStr(v.currentAgent),
    startedAt: nullableStr(v.startedAt),
    completedAt: nullableStr(v.completedAt),
    createdAt: str(v.createdAt, "mission.createdAt"),
  };
}

function toArtifact(v: unknown): RemoteArtifact {
  if (!isRecord(v)) {
    throw new PersistenceClientError("invalid_response", "Artefact illisible.", 200);
  }
  return {
    id: str(v.id, "artifact.id"),
    projectId: nullableStr(v.projectId),
    missionId: nullableStr(v.missionId),
    title: str(v.title, "artifact.title"),
    type: str(v.type, "artifact.type"),
    filePath: nullableStr(v.filePath),
    content: str(v.content, "artifact.content"),
    version: typeof v.version === "number" ? v.version : 1,
    metadata: isRecord(v.metadata) ? (v.metadata as RemoteArtifact["metadata"]) : null,
    createdAt: str(v.createdAt, "artifact.createdAt"),
  };
}

function unwrap(payload: unknown, status: number): Record<string, unknown> {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new PersistenceClientError("invalid_response", "Réponse du runtime illisible.", status);
  }
  return payload.data;
}

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new PersistenceClientError("network", "Runtime injoignable.", 0);
  }

  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (json === null) {
    throw new PersistenceClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || !isRecord(json) || json.ok !== true) {
    const err = isRecord(json) && isRecord(json.error) ? json.error : {};
    const code =
      typeof err.code === "string"
        ? err.code
        : res.status === 401
          ? "unauthorized"
          : res.status === 403
            ? "forbidden"
            : "internal";
    const message =
      typeof err.message === "string" ? err.message : `Requête refusée (${res.status}).`;
    const correlationId =
      isRecord(json) && typeof json.correlationId === "string" ? json.correlationId : undefined;
    throw new PersistenceClientError(code, message, res.status, correlationId);
  }
  return json;
}

export async function listRemoteMissions(
  limit = 50,
  projectId?: string,
): Promise<RemoteMission[]> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (projectId) qs.set("projectId", projectId);
  const data = unwrap(await call("GET", `/api/missions?${qs.toString()}`), 200);
  if (!Array.isArray(data.missions)) {
    throw new PersistenceClientError("invalid_response", "Liste de missions absente.", 200);
  }
  return data.missions.map(toMission);
}

export async function createRemoteMission(payload: MissionPayload): Promise<RemoteMission> {
  const data = unwrap(await call("POST", "/api/missions", payload), 200);
  return toMission(data.mission);
}

export async function listRemoteArtifacts(opts?: {
  limit?: number;
  missionId?: string;
  projectId?: string;
}): Promise<RemoteArtifact[]> {
  const qs = new URLSearchParams({ limit: String(opts?.limit ?? 100) });
  if (opts?.missionId) qs.set("missionId", opts.missionId);
  else if (opts?.projectId) qs.set("projectId", opts.projectId);
  const data = unwrap(await call("GET", `/api/artifacts?${qs.toString()}`), 200);
  if (!Array.isArray(data.artifacts)) {
    throw new PersistenceClientError("invalid_response", "Liste d'artefacts absente.", 200);
  }
  return data.artifacts.map(toArtifact);
}

export async function saveRemoteArtifact(payload: ArtifactPayload): Promise<RemoteArtifact> {
  const data = unwrap(await call("POST", "/api/artifacts", payload), 200);
  return toArtifact(data.artifact);
}

export async function deleteRemoteArtifact(id: string): Promise<boolean> {
  const data = unwrap(await call("DELETE", `/api/artifacts?id=${encodeURIComponent(id)}`), 200);
  return data.deleted === id;
}

/* ─────────────── Mapping serveur → modèles client ─────────────── */

const VALID_AGENTS = ["atlas", "sage", "forge", "quill", "iris", "ledger", "echo"] as const;
const asAgent = (s: string) => (VALID_AGENTS as readonly string[]).includes(s) ? (s as Mission["subtasks"][number]["agentId"]) : "atlas";

function kindFromType(t: string): FileDoc["kind"] {
  switch (t) {
    case "code":
      return "code";
    case "data":
      return "data";
    case "design":
      return "note";
    // 032 T016 — une maquette est une **donnée structurée** (le modèle de blocs), pas une note ni un binaire :
    // `data` (FR-017). `design` garde `note` : il n'est pas détourné.
    case "maquette":
      return "data";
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
