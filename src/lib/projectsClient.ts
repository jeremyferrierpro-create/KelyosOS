/**
 * Feature 014 — client navigateur du socle Projet/Workspace GOUVERNÉ.
 *
 * Même discipline que `cockpitClient` : same-origin, cookie de session HttpOnly envoyé
 * automatiquement, AUCUN bearer manipulé ni stocké côté client, aucun module serveur
 * importé (donc aucun secret dans le bundle).
 *
 * Deux choix explicites, qui sont des décisions et pas des hasards :
 *
 *   1. Le SLUG n'est jamais envoyé. Il est dérivé du nom côté serveur. L'envoyer serait
 *      au mieux ignoré, au pire une illusion de contrôle : le client ne choisit pas la
 *      clé d'URL de son espace.
 *   2. Le TENANT n'est jamais envoyé. Il vient de la session résolue, jamais du corps.
 *      Un `tenantId` ajouté à la charge utile n'a aucun chemin de lecture serveur.
 *
 * En cas de refus, on LÈVE une `ProjectClientError` porteuse du code machine : un `null`
 * silencieux ferait croire à un espace vide, et l'appelant créerait un doublon de projet
 * par défaut. C'est l'appelant qui décide de dégrader (et de le journaliser).
 */

export interface GovernedProject {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export class ProjectClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  constructor(code: string, message: string, status: number, correlationId?: string) {
    super(message);
    this.name = "ProjectClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
  }
}

interface Envelope {
  ok?: unknown;
  data?: unknown;
  error?: { code?: unknown; message?: unknown };
  correlationId?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Projette une ligne serveur, ou refuse : jamais de champ inventé, jamais de `undefined` affiché. */
function toProject(value: unknown): GovernedProject {
  if (!isRecord(value)) throw new ProjectClientError("invalid_response", "Projet illisible.", 200);
  const { id, slug, name, description, status, createdAt, updatedAt } = value;
  if (typeof id !== "string" || !id) throw new ProjectClientError("invalid_response", "Projet sans identifiant.", 200);
  return {
    id,
    slug: typeof slug === "string" ? slug : "",
    name: typeof name === "string" ? name : "",
    description: typeof description === "string" ? description : null,
    status: typeof status === "string" ? status : "active",
    createdAt: typeof createdAt === "string" ? createdAt : "",
    updatedAt: typeof updatedAt === "string" ? updatedAt : "",
  };
}

/**
 * Décode `{ ok, data: { projects } }`.
 *
 * Toute ligne illisible fait échouer l'ENSEMBLE, au lieu d'être écartée comme on le fait
 * pour des souvenirs : une liste tronquée ressemblerait à « aucun projet » et déclencherait
 * la création d'un second projet par défaut.
 */
export function parseProjectList(payload: unknown): GovernedProject[] {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new ProjectClientError("invalid_response", "Réponse de projets illisible.", 200);
  }
  const { projects } = payload.data;
  if (!Array.isArray(projects)) throw new ProjectClientError("invalid_response", "Liste de projets absente.", 200);
  return projects.map(toProject);
}

/** Décode `{ ok, data: { project, created } }` de la création idempotente. */
export function parseProjectWrite(payload: unknown): { project: GovernedProject; created: boolean } {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new ProjectClientError("invalid_response", "Réponse de création illisible.", 200);
  }
  return { project: toProject(payload.data.project), created: payload.data.created === true };
}

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ProjectClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }

  // Corps non-JSON : on ne devine pas (un proxy ou une page d'erreur HTML ne vaut pas
  // « aucun projet »).
  if (json === null) {
    throw new ProjectClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || json.ok !== true) {
    const code = typeof json?.error?.code === "string" ? json.error.code : res.status === 401 ? "unauthorized" : "internal";
    const message =
      typeof json?.error?.message === "string" && json.error.message
        ? json.error.message
        : "Le runtime a refusé la requête.";
    const correlationId = typeof json?.correlationId === "string" ? json.correlationId : undefined;
    throw new ProjectClientError(code, message, res.status, correlationId);
  }
  return json;
}

/** Projets du tenant de la session courante, du plus récent au plus ancien. */
export async function listWorkspaceProjects(limit = 50): Promise<GovernedProject[]> {
  return parseProjectList(await call("GET", `/api/projects?limit=${encodeURIComponent(String(limit))}`));
}

/** Crée — ou retrouve, si le nom est déjà pris dans ce tenant — un projet. */
export async function ensureWorkspaceProject(input: {
  name: string;
  description?: string;
}): Promise<{ project: GovernedProject; created: boolean }> {
  return parseProjectWrite(await call("POST", "/api/projects", input));
}

/** Supprime un projet du tenant courant. `false` = ni supprimé, ni sondable (404 indistinct). */
export async function deleteWorkspaceProject(id: string): Promise<boolean> {
  const payload = await call("DELETE", `/api/projects?id=${encodeURIComponent(id)}`);
  return isRecord(payload) && isRecord(payload.data) && payload.data.deleted === id;
}

/**
 * Modifie un projet existant (nom, description, statut). Le slug n'est pas modifiable :
 * il a déjà servi de clé d'URL. Un refus LÈVE, il ne renvoie pas `null`.
 */
export async function updateWorkspaceProject(
  id: string,
  patch: { name?: string; description?: string | null; status?: "active" | "archived" },
): Promise<GovernedProject> {
  const payload = await call("PATCH", `/api/projects?id=${encodeURIComponent(id)}`, patch);
  if (!isRecord(payload) || !isRecord(payload.data)) {
    throw new ProjectClientError("invalid_response", "Réponse de projet illisible.", 200);
  }
  return toProject(payload.data.project);
}
