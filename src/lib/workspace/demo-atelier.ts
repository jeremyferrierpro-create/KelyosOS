/**
 * Atelier de DÉMONSTRATION — service serveur (feature 039 / C-118, D-FK-12, T020).
 *
 * Décision du propriétaire (31/10/2026) pour la mission directe SANS projet qui écrit :
 * plutôt que de refuser en l'état le parcours de démonstration navigateur, on **provisionne
 * une racine de démo explicite**, tracée et unique. Les écritures de démo atterrissent dans
 * CET atelier, jamais dans le dépôt Kelyos. Ce n'est PAS un repli silencieux (D3) : la racine
 * est un projet réel, ancré à la mission, résolu par `resolveRootForMission` comme n'importe
 * quel autre atelier.
 *
 * Pourquoi le seed ET pas le navigateur : le compte de démonstration porte une liste de
 * portées ÉPINGLÉE (`DEMO_SCOPES`, `src/lib/kernel/session.ts`) qui EXCLUT tout domaine
 * métier — donc `project:write`. Le navigateur ne peut donc pas provisionner lui-même, et ne
 * le doit pas : le provisionnement reste un acte gouverné, serveurside, unique (D4). Le
 * navigateur ne fait que RÉFÉRENCER l'atelier déjà provisionné, explicitement.
 */
import { and, eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelProjects } from "@/lib/db";
import { ensureProject } from "@/lib/projects/repository";
import { provisionWorkspaceRoot, readWorkspaceState, type WorkspaceAdminState, type ProvisionResult } from "./admin";

/** Identité STABLE de l'atelier de démo — le navigateur et le seed doivent en convenir. */
export const DEMO_ATELIER_NAME = "Atelier de démonstration";
/** Segment de dossier sous la racine mère (validé par `parseProvisionBody` au provisionnement). */
export const DEMO_ATELIER_FOLDER = "demo";

export interface DemoAtelierPointer {
  projectId: string;
  /** État LU de la racine (jamais deviné) — le client n'écrit que si `provisioned`. */
  workspace: WorkspaceAdminState;
}

/**
 * Lit l'atelier de démo du tenant : le projet au nom canonique, puis l'ÉTAT RÉEL de sa
 * racine via `readWorkspaceState`. `null` si aucun projet (seed non joué) ou sans base.
 * Ne fait AUCUNE écriture — la lecture ne provisionne jamais.
 */
export async function resolveDemoAtelier(tenantId: string): Promise<DemoAtelierPointer | null> {
  if (!isDatabaseConfigured()) return null;
  const rows = await getDb()
    .select({ id: kernelProjects.id })
    .from(kernelProjects)
    .where(and(eq(kernelProjects.tenantId, tenantId), eq(kernelProjects.name, DEMO_ATELIER_NAME)))
    .limit(1);
  if (rows.length !== 1) return null;
  const projectId = rows[0].id;
  const workspace = await readWorkspaceState(tenantId, projectId);
  return { projectId, workspace };
}

export interface DemoAtelierSeedResult {
  projectId: string;
  provision: ProvisionResult;
}

/**
 * Provisionne l'atelier de démo d'un tenant — acte du SEED, unique et idempotent.
 * 1. `ensureProject` (idempotent par nom) crée ou retrouve le projet d'atelier.
 * 2. `provisionWorkspaceRoot` réclame ATOMIQUEMENT la racine sous `KELYOS_WORKSHOP_ROOT`.
 *    Si la mère est absente/illisible, provisionnement rend un refus Nommé (`workshop_root_*`)
 *    et RIEN n'est écrit — l'atelier reste `missing` jusqu'à ce que la mère soit en place.
 * Échoue (`throws`) seulement si la base est absente : le seed est un acte serveur délibéré.
 */
export async function seedDemoAtelier(tenantId: string, createdBy: string | null): Promise<DemoAtelierSeedResult> {
  if (!isDatabaseConfigured()) {
    throw new Error("seedDemoAtelier : base absente (DATABASE_URL requis pour provisionner l'atelier de démo).");
  }
  const { project } = await ensureProject(
    tenantId,
    { name: DEMO_ATELIER_NAME, description: "Atelier de démonstration — les écritures de démo y atterrissent, jamais dans le dépôt.", status: "active" },
    createdBy,
  );
  const provision = await provisionWorkspaceRoot(tenantId, project.id, DEMO_ATELIER_FOLDER);
  return { projectId: project.id, provision };
}
