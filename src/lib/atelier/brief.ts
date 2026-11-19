/**
 * specs/069 T007 — le brief : SEUL intrant de création d'un projet Atelier.
 *
 * C'est un mini-CDC validé, jamais une intention brute : chaque champ est
 * borné (taille min/max) pour qu'un prompt injecté dans le brief ne puisse
 * pas noyer la génération ni dépasser les colonnes. `constraints` est le
 * seul champ optionnel — le brief minimal reste contraignable.
 */
import { z } from "zod";

export const briefSchema = z.object({
  idea: z.string().trim().min(20).max(2000),
  domain: z.string().trim().min(2).max(80),
  style: z.string().trim().min(2).max(80),
  colors: z.string().trim().min(2).max(120),
  goal: z.string().trim().min(20).max(2000),
  constraints: z.string().trim().max(1000).optional().default(""),
});

export type Brief = z.infer<typeof briefSchema>;

/** Nom de projet → slug stable, unique par (tenant, principal) côté dépôt. */
export function slugifyProjectName(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return slug || "projet";
}
