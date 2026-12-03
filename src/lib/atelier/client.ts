/**
 * specs/069 T010 — client API typé de l'Atelier (navigateur).
 *
 * Enveloppe `runGuarded` : `{ ok:true, data }` / `{ ok:false, error }`.
 * Le client ne devine jamais : une réponse non-enveloppée ou un code
 * d'erreur inconnu lève `AtelierApiError` avec le statut HTTP — l'UI affiche
 * `message`, jamais la stack.
 */
import type { Brief } from "./brief";
import type { DocView, FileView, ProjectView, StepView } from "./store";

export class AtelierApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AtelierApiError";
  }
}

interface Envelope<T> {
  ok?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body || body.ok === false) {
    const err = body?.error;
    throw new AtelierApiError(res.status, err?.code ?? "internal", err?.message ?? `Erreur ${res.status}.`);
  }
  return (body.data ?? body) as T;
}

export interface ProjectListItem extends ProjectView {
  stepsDone: number;
  stepsTotal: number;
  docsCount: number;
  filesCount: number;
}

export interface ProjectDetail {
  project: ProjectView;
  steps: StepView[];
  docs: DocView[];
  files: FileView[];
}

export const atelierApi = {
  listProjects: () => call<{ projects: ProjectListItem[] }>("/api/atelier/projects").then((d) => d.projects),

  createProject: (name: string, brief: Brief) =>
    call<{ project: ProjectView }>("/api/atelier/projects", {
      method: "POST",
      body: JSON.stringify({ name, brief }),
    }).then((d) => d.project),

  getProject: (id: string) =>
    call<ProjectDetail>(`/api/atelier/projects/${encodeURIComponent(id)}`),

  runStep: (projectId: string, key: string) =>
    call<{ step: StepView; artifactRef: string | null }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/steps/${encodeURIComponent(key)}/run`,
      { method: "POST", body: "{}" },
    ),

  // US2 T021 : stepper seul (polling léger possible sans recharger le détail).
  listSteps: (projectId: string) =>
    call<{ steps: StepView[] }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/steps`,
    ).then((d) => d.steps),

  // Le `path` doc (« docs/cdc.md ») est un catch-all : ses slashes sont des
  // segments d'URL, jamais encodés — la route re-valide la forme côté serveur.
  getDoc: (projectId: string, path: string) =>
    call<{ doc: DocView }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/docs/${path}`,
    ).then((d) => d.doc),

  updateDoc: (projectId: string, path: string, body: string) =>
    call<{ doc: DocView }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/docs/${path}`,
      { method: "PUT", body: JSON.stringify({ body }) },
    ).then((d) => d.doc),

  regenDoc: (projectId: string, path: string) =>
    call<{ doc: DocView }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/docs/${path}/regen`,
      { method: "POST", body: "{}" },
    ).then((d) => d.doc),

  // US4 : contenu d'un fichier projet (aperçu/download CodePanel).
  getFile: (projectId: string, path: string) =>
    call<{ file: FileView & { content: string } }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/files/${path}`,
    ).then((d) => d.file),

  // US5 : livraison — statut #09/ZIP, proposition, apply.
  getDeliverStatus: (projectId: string, repo?: string) =>
    call<DeliverStatus>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/deliver${repo ? `?repo=${encodeURIComponent(repo)}` : ""}`,
    ),

  proposeDeliver: (projectId: string, repo: string) =>
    call<{ proposal: DeliverProposal; status: string }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/deliver`,
      { method: "POST", body: JSON.stringify({ repo }) },
    ),

  applyDeliver: (projectId: string, approvalId: string | undefined, repo: string) =>
    call<{ delivery: DeliverResult }>(
      `/api/atelier/projects/${encodeURIComponent(projectId)}/deliver/apply`,
      { method: "POST", body: JSON.stringify({ approvalId, repo }) },
    ),

  // Binaires : navigation directe (l'enveloppe JSON ne s'applique pas).
  pdfUrl: (projectId: string, path: string) =>
    `/api/atelier/projects/${encodeURIComponent(projectId)}/pdf?path=${encodeURIComponent(path)}`,
  zipUrl: (projectId: string) =>
    `/api/atelier/projects/${encodeURIComponent(projectId)}/deliver/zip`,

  // spec 082 : preview navigateur — état réel, actions gouvernées.
  getPreview: (projectId: string) =>
    call<PreviewStatus>(`/api/atelier/projects/${encodeURIComponent(projectId)}/preview`),

  previewAction: (projectId: string, action: "start" | "stop" | "restart") =>
    call<PreviewStatus>(`/api/atelier/projects/${encodeURIComponent(projectId)}/preview`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),
};

export interface PreviewStatus {
  state: "stopped" | "installing" | "starting" | "running" | "error";
  port: number | null;
  detail: string | null;
  url: string | null;
  installMs: number | null;
}

export interface DeliverProposal {
  missionId: string;
  approvalId: string;
  status: string;
  expiresAt: string;
  repo: string;
}

export interface DeliverResult {
  repo: string;
  owner: string;
  name: string;
  commitSha: string;
  htmlUrl: string;
  created: boolean;
  deliveredAt: string;
}

export interface DeliverStatus {
  checklist: Array<{ label: string; ok: boolean; measured: string }>;
  stats: { docs: number; files: number; bytes: number; entries: number } | null;
  deliveredAt: string | null;
  approvals: Array<{ id: string; status: string; expiresAt: string; decidedAt: string | null }>;
  missionId: string | null;
}
