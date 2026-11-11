/**
 * Feature 015 — dépôt des artefacts (SERVER-ONLY).
 *
 * Le tenant est le premier paramètre de chaque fonction (même discipline que les
 * missions et les projets). Le checksum SHA-256 est calculé ici, sur le contenu
 * réellement stocké : un artefact ne peut pas être enregistré sans empreinte.
 *
 * Le miroir objet (Neon S3) reste dans la route : il est « best effort » et ne doit
 * pas faire partie de la transaction de base.
 */
import { createHash } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { artifacts, missions } from "@/lib/db/schema";
import { ArtifactSaveSchema } from "@/lib/validators";

type ArtifactRecord = typeof artifacts.$inferSelect;

export type ArtifactMetadata = NonNullable<ArtifactRecord["metadata"]>;

export interface ArtifactRow {
  id: string;
  /** Workspace GOUVERNÉ (`kernel_project_id`) — jamais la colonne legacy. */
  projectId: string | null;
  missionId: string | null;
  title: string;
  type: string;
  filePath: string | null;
  content: string;
  version: number;
  metadata: ArtifactMetadata | null;
  createdAt: string;
}

export interface ArtifactInput {
  id?: string;
  missionId?: string;
  title: string;
  /**
   * Dérivé de `ArtifactSaveSchema.type`, **pas re-déclaré** : la liste des huit valeurs (030 T016) a déjà
   * une source vivante. Un dépôt qui re-note l'enum est un dépôt qui la décale au premier ajout.
   */
  type: z.infer<typeof ArtifactSaveSchema>["type"];
  filePath?: string;
  content: string;
  version: number;
}

function toRow(r: ArtifactRecord): ArtifactRow {
  return {
    id: r.id,
    projectId: r.kernelProjectId,
    missionId: r.missionId,
    title: r.title,
    type: r.type,
    filePath: r.filePath,
    content: r.content,
    version: r.version,
    metadata: r.metadata ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

/** La mission appartient-elle au tenant demandé ? (garde anti-lien croisé) */
export async function missionInTenant(tenantId: string, missionId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: missions.id })
    .from(missions)
    .where(and(eq(missions.tenantId, tenantId), eq(missions.id, missionId)))
    .limit(1);
  return Boolean(row);
}

/** L'artefact existe-t-il déjà dans ce tenant ? (identité fournie par le client) */
export async function artifactInTenant(tenantId: string, id: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: artifacts.id })
    .from(artifacts)
    .where(and(eq(artifacts.tenantId, tenantId), eq(artifacts.id, id)))
    .limit(1);
  return Boolean(row);
}

export async function listArtifacts(
  tenantId: string,
  opts: { limit: number; missionId?: string; kernelProjectId?: string },
): Promise<ArtifactRow[]> {
  let scope = eq(artifacts.tenantId, tenantId);
  if (opts.missionId) scope = and(scope, eq(artifacts.missionId, opts.missionId))!;
  else if (opts.kernelProjectId) scope = and(scope, eq(artifacts.kernelProjectId, opts.kernelProjectId))!;

  const rows = await getDb()
    .select()
    .from(artifacts)
    .where(scope)
    .orderBy(desc(artifacts.createdAt))
    .limit(opts.limit);
  return rows.map(toRow);
}

export async function saveArtifact(
  tenantId: string,
  input: ArtifactInput,
  kernelProjectId: string | null,
  metadata: ArtifactMetadata | null,
): Promise<ArtifactRow> {
  const checksum = createHash("sha256").update(input.content, "utf8").digest("hex");
  const [saved] = await getDb()
    .insert(artifacts)
    .values({
      id: input.id ?? undefined,
      tenantId,
      kernelProjectId,
      missionId: input.missionId ?? null,
      title: input.title,
      type: input.type,
      filePath: input.filePath ?? null,
      content: input.content,
      version: input.version,
      checksum,
      metadata,
    })
    .returning();
  return toRow(saved);
}

/**
 * Supprime l'artefact — uniquement dans le tenant. Renvoie la clé de stockage quand il
 * en existe une, pour que la route purge l'objet miroir APRÈS la suppression en base.
 * `null` couvre indistinctement « inexistant » et « appartient à un autre tenant ».
 */
export async function deleteArtifact(
  tenantId: string,
  id: string,
): Promise<{ id: string; storageKey?: string; storageBucket?: string } | null> {
  const [row] = await getDb()
    .select()
    .from(artifacts)
    .where(and(eq(artifacts.tenantId, tenantId), eq(artifacts.id, id)))
    .limit(1);
  if (!row) return null;

  await getDb()
    .delete(artifacts)
    .where(and(eq(artifacts.tenantId, tenantId), eq(artifacts.id, id)));

  return {
    id: row.id,
    storageKey: row.metadata?.storageKey,
    storageBucket: row.metadata?.storageBucket,
  };
}
