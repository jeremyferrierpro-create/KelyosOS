/**
 * Feature 014 — dépôt du Projet/Workspace (SERVER-ONLY).
 *
 * Règle unique et vérifiable : **le tenant est le premier paramètre de chaque
 * fonction**. Aucune requête n'est écrite sans lui, aucune ne le lit depuis l'entrée
 * client. L'isolation devient structurelle : une requête « oubliée » sans filtre
 * tenant ne compile pas, au lieu d'être une ligne qu'on espère présente.
 *
 * Projection de sortie EXPLICITE : jamais `tenant_id`, jamais `created_by` brut —
 * uniquement ce qu'un opérateur doit voir de son propre espace.
 */
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { kernelProjects } from "@/lib/db/schema";
import { deriveProjectSlug, slugWithSuffix, type ProjectCreateInput, type ProjectUpdateInput } from "./project-input";

export interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

type ProjectRecord = typeof kernelProjects.$inferSelect;

/** Nombre d'essais de slug avant d'abandonner (borne : jamais de boucle infinie). */
const MAX_SLUG_ATTEMPTS = 20;

function toRow(r: ProjectRecord): ProjectRow {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Liste les projets du tenant demandé, du plus récent au plus ancien. */
export async function listProjects(tenantId: string, limit: number): Promise<ProjectRow[]> {
  const rows = await getDb()
    .select()
    .from(kernelProjects)
    .where(eq(kernelProjects.tenantId, tenantId))
    .orderBy(desc(kernelProjects.createdAt))
    .limit(limit);
  return rows.map(toRow);
}

/**
 * Crée le projet, ou renvoie celui qui existe déjà **sous le même nom** (idempotence
 * utile au premier démarrage du cockpit : « Workspace KelyOS » n'est créé qu'une fois).
 *
 * Un slug déjà pris par un projet de nom DIFFÉRENT ne provoque pas d'erreur : on essaie
 * `slug-2`, `slug-3`… L'unicité reste garantie par la base sur (tenant_id, slug).
 */
export async function ensureProject(
  tenantId: string,
  input: ProjectCreateInput,
  createdBy: string | null,
): Promise<{ project: ProjectRow; created: boolean }> {
  const db = getDb();
  const base = deriveProjectSlug(input.name);

  for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt++) {
    const slug = slugWithSuffix(base, attempt);
    const [existing] = await db
      .select()
      .from(kernelProjects)
      .where(and(eq(kernelProjects.tenantId, tenantId), eq(kernelProjects.slug, slug)))
      .limit(1);

    if (existing) {
      if (existing.name === input.name.trim()) return { project: toRow(existing), created: false };
      continue;
    }

    const [inserted] = await db
      .insert(kernelProjects)
      .values({
        tenantId,
        slug,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        status: input.status ?? "active",
        createdBy,
      })
      .returning();
    return { project: toRow(inserted), created: true };
  }

  // Tous les suffixes raisonnables sont pris : on refuse plutôt que d'inventer.
  throw new Error("Espace saturé : aucun slug disponible pour ce nom.");
}

/**
 * Modifie un projet — UNIQUEMENT dans le tenant demandé. `null` couvre indistinctement
 * « inexistant » et « appartient à un autre tenant ».
 *
 * Le slug n'est volontairement pas modifiable : il a déjà servi de clé d'URL. Un
 * renommage change l'étiquette, pas l'identité de l'espace.
 */
export async function updateProject(
  tenantId: string,
  id: string,
  patch: ProjectUpdateInput,
): Promise<ProjectRow | null> {
  const updated = await getDb()
    .update(kernelProjects)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(kernelProjects.tenantId, tenantId), eq(kernelProjects.id, id)))
    .returning();
  return updated.length > 0 ? toRow(updated[0]) : null;
}

/**
 * Supprime un projet — UNIQUEMENT dans le tenant demandé. Renvoie `false` si aucune
 * ligne n'a été touchée, ce qui couvre indistinctement « inexistant » et « appartient
 * à un autre tenant » : l'appelant ne peut donc pas sonder l'existence d'un espace tiers.
 */
export async function deleteProject(tenantId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(kernelProjects)
    .where(and(eq(kernelProjects.tenantId, tenantId), eq(kernelProjects.id, id)))
    .returning({ id: kernelProjects.id });
  return deleted.length > 0;
}

/**
 * Le workspace appartient-il bien au tenant demandé ? (garde anti-lien croisé)
 *
 * Utilisée par les missions, les artefacts et le CRM avant tout rattachement : un
 * identifiant d'espace d'un autre tenant doit être refusé, pas simplement ignoré.
 * Vit ici parce que c'est la table des projets, et qu'une seule implémentation vaut
 * mieux que trois copies qui divergeraient.
 */
export async function projectInTenant(tenantId: string, projectId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: kernelProjects.id })
    .from(kernelProjects)
    .where(and(eq(kernelProjects.tenantId, tenantId), eq(kernelProjects.id, projectId)))
    .limit(1);
  return Boolean(row);
}
