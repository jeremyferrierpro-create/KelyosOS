/**
 * Feature 015 — vue des espaces de travail (module PUR, sans I/O, sans React).
 *
 * L'UI d'édition n'invente rien : elle affiche ce que la route gouvernée a rendu et
 * refuse en amont ce que le serveur refuserait de toute façon (nom vide, nom trop
 * long, doublon dans le même tenant). C'est testable sans navigateur.
 */
import type { GovernedProject } from "@/lib/projectsClient";
import { PROJECT_NAME_MAX } from "./project-input";

export interface ProjectCard {
  id: string;
  name: string;
  slug: string;
  description: string;
  statusLabel: string;
  archived: boolean;
  createdLabel: string;
}

export interface ProjectsView {
  cards: ProjectCard[];
  count: number;
  isEmpty: boolean;
  headline: string;
}

/** Mois abrégés en dur : le rendu ne dépend ni de l'ICU ni de la locale du runtime. */
const MONTHS_FR = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];

export function projectStatusLabel(status: string): string {
  if (status === "active") return "Actif";
  if (status === "archived") return "Archivé";
  return status;
}

/** Date lisible et déterministe (`12 mars 2026`). Une date illisible devient « — ». */
export function formatProjectDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return `${d.getUTCDate()} ${MONTHS_FR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function buildProjectsView(projects: GovernedProject[]): ProjectsView {
  const cards = projects.map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description ?? "",
    statusLabel: projectStatusLabel(p.status),
    archived: p.status === "archived",
    createdLabel: formatProjectDate(p.createdAt),
  }));
  return {
    cards,
    count: cards.length,
    isEmpty: cards.length === 0,
    headline:
      cards.length === 0
        ? "Aucun espace de travail"
        : `${cards.length} espace${cards.length > 1 ? "s" : ""} de travail`,
  };
}

export type NameValidation =
  | { ok: true; value: string }
  | { ok: false; error: string };

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * Valide un nom d'espace avant l'appel réseau. `currentId` exclut l'espace en cours
 * d'édition de la détection de doublon (se renommer à l'identique n'est pas un conflit).
 */
export function validateProjectName(
  raw: string,
  existing: GovernedProject[],
  currentId?: string,
): NameValidation {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, error: "Le nom de l'espace est requis." };
  if (value.length > PROJECT_NAME_MAX) {
    return { ok: false, error: `Nom trop long (${PROJECT_NAME_MAX} caractères maximum).` };
  }
  const target = normalize(value);
  const clash = existing.some((p) => p.id !== currentId && normalize(p.name) === target);
  if (clash) return { ok: false, error: "Un espace porte déjà ce nom." };
  return { ok: true, value };
}
