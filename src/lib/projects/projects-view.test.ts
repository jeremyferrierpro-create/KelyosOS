/**
 * Feature 015 — vue des espaces (module PUR) : ce que l'UI affiche est calculé ici,
 * donc testable sans navigateur ni réseau.
 */
import { describe, it, expect } from "vitest";
import type { GovernedProject } from "@/lib/projectsClient";
import {
  buildProjectsView,
  formatProjectDate,
  projectStatusLabel,
  validateProjectName,
} from "./projects-view";

function project(over: Partial<GovernedProject> = {}): GovernedProject {
  return {
    id: "p1",
    slug: "workspace-kelyos",
    name: "Workspace KelyOS",
    description: null,
    status: "active",
    createdAt: "2026-03-05T12:00:00.000Z",
    updatedAt: "2026-03-05T12:00:00.000Z",
    ...over,
  };
}

describe("libellés", () => {
  it("statut traduit, statut inconnu rendu tel quel", () => {
    expect(projectStatusLabel("active")).toBe("Actif");
    expect(projectStatusLabel("archived")).toBe("Archivé");
    expect(projectStatusLabel("suspendu")).toBe("suspendu");
  });

  it("date déterministe (UTC), date illisible → tiret", () => {
    expect(formatProjectDate("2026-03-05T12:00:00.000Z")).toBe("5 mars 2026");
    expect(formatProjectDate("2026-08-31T23:59:00.000Z")).toBe("31 août 2026");
    expect(formatProjectDate("pas une date")).toBe("—");
  });

  it("en-tête au singulier et au pluriel", () => {
    expect(buildProjectsView([]).headline).toBe("Aucun espace de travail");
    expect(buildProjectsView([project()]).headline).toBe("1 espace de travail");
    expect(buildProjectsView([project(), project({ id: "p2" })]).headline).toBe(
      "2 espaces de travail",
    );
  });
});

describe("buildProjectsView", () => {
  it("liste vide : isEmpty vrai, aucune carte", () => {
    const view = buildProjectsView([]);
    expect(view.isEmpty).toBe(true);
    expect(view.count).toBe(0);
    expect(view.cards).toEqual([]);
  });

  it("carte : description absente rendue vide, statut archivé signalé", () => {
    const view = buildProjectsView([project({ status: "archived" })]);
    expect(view.cards[0]).toEqual({
      id: "p1",
      name: "Workspace KelyOS",
      slug: "workspace-kelyos",
      description: "",
      statusLabel: "Archivé",
      archived: true,
      createdLabel: "5 mars 2026",
    });
  });

  it("carte active : archive faux, description conservée", () => {
    const view = buildProjectsView([project({ description: "Espace client" })]);
    expect(view.cards[0].archived).toBe(false);
    expect(view.cards[0].description).toBe("Espace client");
  });
});

describe("validateProjectName", () => {
  const existing = [project(), project({ id: "p2", name: "Client Acmé" })];

  it("nom correct : rendu rogné", () => {
    expect(validateProjectName("  Nouvel espace  ", existing)).toEqual({
      ok: true,
      value: "Nouvel espace",
    });
  });

  it("vide ou blancs → refus", () => {
    expect(validateProjectName("", existing)).toEqual({
      ok: false,
      error: "Le nom de l'espace est requis.",
    });
    expect(validateProjectName("   ", existing).ok).toBe(false);
  });

  it("trop long → refus explicite", () => {
    const res = validateProjectName("x".repeat(151), existing);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain("150");
  });

  it("doublon dans le tenant → refus (insensible à la casse et aux accents)", () => {
    expect(validateProjectName("workspace kelyos", existing).ok).toBe(false);
    expect(validateProjectName("client acme", existing).ok).toBe(false);
  });

  it("se renommer soi-même à l'identique n'est pas un conflit", () => {
    expect(validateProjectName("Workspace KelyOS", existing, "p1").ok).toBe(true);
  });
});
