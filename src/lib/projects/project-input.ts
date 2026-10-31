/**
 * Feature 014 — contrats d'entrée du Projet/Workspace (module PUR, sans I/O).
 *
 * Deux responsabilités, et rien d'autre :
 *   1. borner ce que le client a le droit de proposer (nom, description, statut, limite) ;
 *   2. dériver un slug **déterministe** à partir du nom, car le slug n'est plus une
 *      entrée client : il est calculé côté serveur. Accepter un slug fourni par
 *      l'appelant, c'était laisser le client choisir la clé d'URL de son espace.
 *
 * Aucune notion de tenant ici : le tenant n'est JAMAIS une entrée, il vient de la
 * session résolue. C'est la règle qui rend l'isolation structurelle plutôt que
 * défensive — un champ `tenantId` dans le corps serait ignoré par construction.
 */
import { z } from "zod";

export const PROJECT_STATUSES = ["active", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_NAME_MAX = 150;
export const PROJECT_DESCRIPTION_MAX = 2000;
export const PROJECT_SLUG_MAX = 100;

/** Corps accepté à la création. Tout champ inconnu est ignoré (zod non strict). */
export const ProjectCreateInputSchema = z.object({
  name: z.string().trim().min(1, "Le nom du projet est requis.").max(PROJECT_NAME_MAX, "Nom trop long."),
  description: z.string().trim().max(PROJECT_DESCRIPTION_MAX, "Description trop longue.").nullish(),
  status: z.enum(PROJECT_STATUSES).optional(),
});
export type ProjectCreateInput = z.infer<typeof ProjectCreateInputSchema>;

/**
 * Corps accepté à la modification (feature 015 — rendre l'espace ÉDITABLE).
 *
 * Le nom et la description sont modifiables, le slug NE L'EST PAS : il a déjà servi
 * de clé d'URL, le réécrire casserait les liens existants. Un corps vide est refusé
 * plutôt que d'écrire une mise à jour qui ne modifie rien.
 */
export const ProjectUpdateInputSchema = z
  .object({
    name: z.string().trim().min(1, "Le nom du projet est requis.").max(PROJECT_NAME_MAX, "Nom trop long.").optional(),
    description: z.string().trim().max(PROJECT_DESCRIPTION_MAX, "Description trop longue.").nullable().optional(),
    status: z.enum(PROJECT_STATUSES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Aucun champ à mettre à jour." });
export type ProjectUpdateInput = z.infer<typeof ProjectUpdateInputSchema>;

/**
 * Slug URL-safe, accent-insensible, borné.
 *
 * « Réunion Client – Phase 2 » → `reunion-client-phase-2`. Un nom entièrement non
 * latin ne produit pas de slug vide : on retombe sur `projet`, et c'est l'unicité
 * (tenant_id, slug) qui tranche ensuite côté base.
 */
export function deriveProjectSlug(name: string, fallback = "projet"): string {
  const slug = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PROJECT_SLUG_MAX)
    .replace(/-+$/g, "");
  return slug.length > 0 ? slug : fallback;
}

/**
 * Suffixe d'unicité déterministe : `slug`, puis `slug-2`, `slug-3`… Borné pour ne
 * jamais dépasser `PROJECT_SLUG_MAX` même sur un nom déjà à la limite.
 */
export function slugWithSuffix(base: string, attempt: number): string {
  if (attempt <= 1) return base;
  const suffix = `-${attempt}`;
  const room = PROJECT_SLUG_MAX - suffix.length;
  return `${base.slice(0, Math.max(1, room))}${suffix}`;
}
