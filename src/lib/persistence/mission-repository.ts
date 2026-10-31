/**
 * Feature 015 — dépôt des missions (SERVER-ONLY).
 *
 * Même règle structurelle que le dépôt des projets (feature 014) : **le tenant est le
 * premier paramètre de chaque fonction**. Une requête sans filtre tenant ne compile
 * pas, au lieu d'être une ligne qu'on espère présente.
 *
 * Deux colonnes de projet coexistent volontairement :
 *   - `project_id` (legacy, pré-tenant) : jamais écrite ici, jamais exposée ;
 *   - `kernel_project_id` (gouvernée) : seule lien écrit et seule valeur rendue, sous
 *     le nom `projectId` — c'est le workspace que l'opérateur voit.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { missions } from "@/lib/db/schema";

// La garde « cet espace appartient-il bien à ce tenant ? » vit désormais avec le dépôt
// des projets : c'est SA table, et le CRM (feature 016) a besoin de la même règle. Ce
// réexport conserve le point d'entrée historique des routes missions/artefacts.
export { projectInTenant } from "@/lib/projects/repository";

type MissionRecord = typeof missions.$inferSelect;

/** Plan de mission tel que stocké (jsonb) — type dérivé du schéma, pas redéclaré. */
export type MissionPlan = NonNullable<MissionRecord["plan"]>;

export interface MissionRow {
  id: string;
  /** Identifiant du workspace GOUVERNÉ (`kernel_project_id`), jamais `project_id`. */
  projectId: string | null;
  title: string;
  goal: string;
  plan: MissionPlan | null;
  status: string;
  currentAgent: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface MissionInput {
  title: string;
  goal: string;
  plan?: MissionPlan;
  status: "pending" | "running" | "completed" | "failed";
  currentAgent?: string;
}

function toRow(r: MissionRecord): MissionRow {
  return {
    id: r.id,
    projectId: r.kernelProjectId,
    title: r.title,
    goal: r.goal,
    plan: r.plan ?? null,
    status: r.status,
    currentAgent: r.currentAgent,
    startedAt: r.startedAt ? r.startedAt.toISOString() : null,
    completedAt: r.completedAt ? r.completedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Liste les missions du tenant, éventuellement restreintes à un workspace. */
export async function listMissions(
  tenantId: string,
  limit: number,
  kernelProjectId?: string,
): Promise<MissionRow[]> {
  const scope = kernelProjectId
    ? and(eq(missions.tenantId, tenantId), eq(missions.kernelProjectId, kernelProjectId))
    : eq(missions.tenantId, tenantId);

  const rows = await getDb()
    .select()
    .from(missions)
    .where(scope)
    .orderBy(desc(missions.createdAt))
    .limit(limit);
  return rows.map(toRow);
}

/**
 * Crée une mission dans le tenant. `startedAt` n'est renseigné que si la mission naît
 * déjà en cours : une mission `pending` n'a pas commencé, l'affirmer serait faux.
 */
export async function createMission(
  tenantId: string,
  input: MissionInput,
  kernelProjectId: string | null,
): Promise<MissionRow> {
  const [inserted] = await getDb()
    .insert(missions)
    .values({
      tenantId,
      kernelProjectId,
      title: input.title,
      goal: input.goal,
      plan: input.plan,
      status: input.status,
      currentAgent: input.currentAgent ?? null,
      startedAt: input.status === "pending" ? null : new Date(),
    })
    .returning();
  return toRow(inserted);
}
