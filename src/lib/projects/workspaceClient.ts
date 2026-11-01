/**
 * Feature 039 (C-118) — T012 : client navigateur de l'ATELIER d'un projet.
 *
 * Même discipline que `projectsClient` : same-origin, cookie HttpOnly porté
 * automatiquement, AUCUN bearer manipulé ni stocké, aucun module serveur importé. En cas
 * de refus on LÈVE une `ProjectClientError` porteuse du code machine et du message serveur
 * TEL QUEL (FR-016 : jamais gommé en message générique).
 *
 * Point structurant : l'état n'est JAMAIS deviné ici. Toute réponse lisible est passée par
 * `parseWorkspaceState` (pur, fail-closed) — une forme inattendue devient `unreadable`,
 * jamais un `provisioned` supposé. Un succès HTTP illisible reste honnête.
 */
import { ProjectClientError } from "@/lib/projectsClient";
import { parseWorkspaceState, type WorkspaceStateView } from "./workspace-client";

interface Envelope {
  ok?: unknown;
  data?: unknown;
  error?: { code?: unknown; message?: unknown };
  correlationId?: unknown;
}

async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<Envelope> {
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
  if (json === null) {
    throw new ProjectClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }
  if (!res.ok || json.ok !== true) {
    const code =
      typeof json.error?.code === "string"
        ? json.error.code
        : res.status === 401
          ? "unauthorized"
          : "internal";
    const message =
      typeof json.error?.message === "string" && json.error.message
        ? json.error.message
        : "Le runtime a refusé la requête.";
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    throw new ProjectClientError(code, message, res.status, correlationId);
  }
  return json;
}

/** Lit l'état d'atelier d'un projet (route `project:read`). Ne déduit jamais une racine. */
export async function fetchWorkspaceState(projectId: string): Promise<WorkspaceStateView> {
  const payload = await call("GET", `/api/projects/${encodeURIComponent(projectId)}/workspace`);
  return parseWorkspaceState(payload.data);
}

/**
 * Provisionne l'atelier (route `project:write`). Un refus (409/422/404) LÈVE avec le motif
 * serveur TEL QUEL ; un succès relit l'état projeté — jamais un `provisioned` fabriqué.
 */
export async function provisionWorkspace(
  projectId: string,
  folderName: string,
): Promise<WorkspaceStateView> {
  const payload = await call(
    "POST",
    `/api/projects/${encodeURIComponent(projectId)}/workspace`,
    { folderName },
  );
  return parseWorkspaceState(payload.data);
}
