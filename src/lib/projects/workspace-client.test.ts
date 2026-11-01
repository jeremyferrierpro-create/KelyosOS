/**
 * Feature 039 (C-118) — T009 : tests du parseur PUR fail-fermé de l'état d'atelier.
 * Invariant central : une réponse inconnue / partielle / mal typée rend `unreadable`,
 * JAMAIS un `provisioned` supposé. Aucun cas ne lève.
 */
import { describe, it, expect } from "vitest";
import {
  parseWorkspaceState,
  parseProvisionSuccess,
  canProvision,
  workspaceStatusLabel,
  WORKSPACE_STATES,
} from "./workspace-client";

describe("parseWorkspaceState — les quatre états lus tels quel", () => {
  it("provisionné → chemin conservé", () => {
    expect(parseWorkspaceState({ state: "provisioned", root: "/srv/atelier/p1" })).toEqual({
      state: "provisioned",
      root: "/srv/atelier/p1",
    });
  });
  it("absent → état nu", () => {
    expect(parseWorkspaceState({ state: "missing" })).toEqual({ state: "missing" });
  });
  it("refusé → motif nommé conservé", () => {
    expect(parseWorkspaceState({ state: "refused", refusal: "root_outside_workshop" })).toEqual({
      state: "refused",
      refusal: "root_outside_workshop",
    });
  });
  it("illisible (racine mère absente) → illisible", () => {
    expect(parseWorkspaceState({ state: "unreadable" })).toEqual({ state: "unreadable" });
  });
});

describe("parseWorkspaceState — fail-fermé : jamais un provisioned supposé", () => {
  it("non-objet / table / null / chaîne → unreadable", () => {
    for (const v of [null, undefined, 42, "provisioned", [], [{ state: "provisioned", root: "/x" }]]) {
      expect(parseWorkspaceState(v)).toEqual({ state: "unreadable" });
    }
  });
  it("état inconnu ou absent → unreadable", () => {
    expect(parseWorkspaceState({ state: "quantique" })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ root: "/x" })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ state: 123 })).toEqual({ state: "unreadable" });
  });
  it("provisionné SANS chemin, ou avec un refus contradictoire → unreadable", () => {
    expect(parseWorkspaceState({ state: "provisioned" })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ state: "provisioned", root: "   " })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ state: "provisioned", root: "/x", refusal: "r" })).toEqual({ state: "unreadable" });
  });
  it("refusé SANS motif, ou portant un chemin → unreadable", () => {
    expect(parseWorkspaceState({ state: "refused" })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ state: "refused", refusal: "" })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ state: "refused", refusal: "r", root: "/x" })).toEqual({ state: "unreadable" });
  });
  it("absent qui prétend un chemin ou un refus → unreadable (lecture suspecte)", () => {
    expect(parseWorkspaceState({ state: "missing", root: "/x" })).toEqual({ state: "unreadable" });
    expect(parseWorkspaceState({ state: "missing", refusal: "r" })).toEqual({ state: "unreadable" });
  });
  it("clé interdite (matière secrète) → unreadable", () => {
    expect(parseWorkspaceState({ state: "provisioned", root: "/x", tenantId: "t1" })).toEqual({
      state: "unreadable",
    });
  });
  it("jamais de succès : tout état hors liste → unreadable (défense en profondeur)", () => {
    expect(WORKSPACE_STATES).toEqual(["provisioned", "missing", "refused", "unreadable"]);
    expect(parseWorkspaceState({ state: "ok" })).toEqual({ state: "unreadable" });
  });
});

describe("parseProvisionSuccess — lecture fail-fermée du POST", () => {
  it("{ ok: true, root non vide } → root", () => {
    expect(parseProvisionSuccess({ ok: true, root: "/srv/atelier/p1" })).toEqual({ root: "/srv/atelier/p1" });
  });
  it("toute autre forme → null (aucun succès supposé)", () => {
    expect(parseProvisionSuccess(null)).toBeNull();
    expect(parseProvisionSuccess({ ok: false })).toBeNull();
    expect(parseProvisionSuccess({ ok: true })).toBeNull();
    expect(parseProvisionSuccess({ ok: true, root: "" })).toBeNull();
    expect(parseProvisionSuccess({ ok: true, root: "/x", secret: "s" })).toBeNull();
  });
});

describe("canProvision / workspaceStatusLabel — jugements pour l'écran (FR-015..017)", () => {
  it("provisionnement proposé UNIQUEMENT sur missing", () => {
    expect(canProvision({ state: "missing" })).toBe(true);
    expect(canProvision({ state: "provisioned", root: "/x" })).toBe(false);
    expect(canProvision({ state: "refused", refusal: "r" })).toBe(false);
    expect(canProvision({ state: "unreadable" })).toBe(false);
  });
  it("libellé fidèle : refus nommé rendu TEL QUEL, provisionné affiche le chemin", () => {
    expect(workspaceStatusLabel({ state: "missing" })).toContain("non provisionné");
    expect(workspaceStatusLabel({ state: "provisioned", root: "/srv/a" })).toContain("/srv/a");
    expect(workspaceStatusLabel({ state: "refused", refusal: "root_outside_workshop" })).toContain(
      "root_outside_workshop",
    );
    expect(workspaceStatusLabel({ state: "unreadable" })).toContain("illisible");
  });
});
