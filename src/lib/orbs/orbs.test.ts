import { describe, expect, it } from "vitest";
import { DEFAULT_ORB_ID, ORB_CATALOGUE, orbById } from "./catalogue";
import { useOrbs } from "@/store/useOrbs";

describe("catalogue des orbes", () => {
  it("expose les 17 orbes du moteur Jarvis, ids uniques", () => {
    expect(ORB_CATALOGUE).toHaveLength(17);
    expect(new Set(ORB_CATALOGUE.map((o) => o.id)).size).toBe(17);
  });

  it("le défaut est le modèle 3D signature Nexus", () => {
    expect(DEFAULT_ORB_ID).toBe("nexus");
    expect(orbById("nexus")?.family).toBe("modèle 3D");
    expect(orbById("nexus")?.swatch).toBe("#00e5ff");
  });

  it("chaque entrée a label, description, famille et swatch couleur valide", () => {
    for (const o of ORB_CATALOGUE) {
      expect(o.label.length).toBeGreaterThan(0);
      expect(o.description.length).toBeGreaterThan(0);
      expect(["classique", "modèle 3D"]).toContain(o.family);
      expect(o.swatch).toMatch(/^#[0-9a-f]{6}$/);
      expect(o.builtin).toBe(true);
    }
  });

  it("orbById résout chaque entrée et undefined pour un id inconnu", () => {
    for (const o of ORB_CATALOGUE) expect(orbById(o.id)?.id).toBe(o.id);
    expect(orbById("inexistante")).toBeUndefined();
  });
});

describe("useOrbs — sélection et suppression", () => {
  it("selectOrb change l'orbe active du catalogue", () => {
    useOrbs.getState().selectOrb("nexus");
    expect(useOrbs.getState().activeOrbId).toBe("nexus");
  });

  it("selectOrb ignore un id inconnu ou supprimé", () => {
    useOrbs.getState().selectOrb("inconnue");
    expect(useOrbs.getState().activeOrbId).toBe("nexus");
    useOrbs.getState().removeOrb("helion");
    useOrbs.getState().selectOrb("helion");
    expect(useOrbs.getState().activeOrbId).toBe("nexus");
    useOrbs.getState().restoreOrb("helion");
  });

  it("supprimer l'orbe active rebascule sur le défaut", () => {
    useOrbs.getState().selectOrb("nova");
    useOrbs.getState().removeOrb("nova");
    expect(useOrbs.getState().activeOrbId).toBe(DEFAULT_ORB_ID);
    expect(useOrbs.getState().isRemoved("nova")).toBe(true);
  });

  it("restoreOrb réintègre une orbe supprimée", () => {
    useOrbs.getState().restoreOrb("nova");
    expect(useOrbs.getState().isRemoved("nova")).toBe(false);
    expect(useOrbs.getState().availableOrbs().some((o) => o.id === "nova")).toBe(true);
  });

  it("restoreAll réintègre tout le catalogue", () => {
    useOrbs.getState().removeOrb("sand");
    useOrbs.getState().removeOrb("echo");
    useOrbs.getState().restoreAll();
    expect(useOrbs.getState().removedIds).toHaveLength(0);
    expect(useOrbs.getState().availableOrbs()).toHaveLength(17);
  });
});
