/**
 * GARDE — registre des écarts nommés du catalogue (feature 041, décision D-6).
 *
 * Ce que la garde tient, en quatre assertions :
 *  1. un écart n'est JAMAIS un moteur — `ENGINES` garde ses 29 entrées exécutables et
 *     l'invariant de la feature 022 (« aucun moteur `PLANNED` ») survit à l'audit ;
 *  2. les briques citées par un écart existent réellement (pas d'écart raconté à partir de
 *     moteurs fantômes — c'est exactement le défaut que la feature 017 a radié) ;
 *  3. un écart nomme l'unité qui le reprend et la date de sa mesure ;
 *  4. ce que l'écart dit absent est absent (mesuré dans le dépôt, pas dans un texte).
 *
 * Tests purs : aucune base, aucun réseau, aucune écriture.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINES } from "./engines";
import { CATALOGUE_GAPS, gapIds, isGap } from "./gaps";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const engineIds = new Set(ENGINES.map((e) => e.id));

describe("registre des écarts nommés du catalogue", () => {
  it("aucun écart n'est un moteur, et le catalogue exécutable ne contient aucun PLANNED", () => {
    for (const id of gapIds()) expect(engineIds.has(id), `« ${id} » est aussi un moteur`).toBe(false);
    expect(ENGINES.filter((e) => e.implementationStatus === "PLANNED")).toEqual([]);
    expect(isGap("dev-delivery")).toBe(true);
    expect(isGap("operator-core")).toBe(false);
  });

  it("chaque brique citée par un écart existe au catalogue", () => {
    for (const gap of CATALOGUE_GAPS) {
      expect(gap.bricks.length, `« ${gap.id} » ne cite aucune brique`).toBeGreaterThan(0);
      for (const b of gap.bricks) {
        expect(engineIds.has(b), `« ${gap.id} » cite une brique absente : ${b}`).toBe(true);
      }
    }
  });

  it("chaque écart nomme l'unité qui le reprend et la date de sa mesure", () => {
    for (const gap of CATALOGUE_GAPS) {
      expect(gap.trackedBy.length).toBeGreaterThan(0);
      expect(gap.trackedBy.every((t) => /specs\/\d{3}/.test(t))).toBe(true);
      expect(gap.measuredAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(gap.openedBy).toContain("specs/041");
      // Un écart sans « ce qui manque » serait une promesse déguisée en constat.
      expect(gap.missing.length).toBeGreaterThan(0);
    }
  });

  it("« dev-delivery » dit vrai sur ce qui n'existe pas (mesuré, pas déclaré)", () => {
    const gap = CATALOGUE_GAPS.find((g) => g.id === "dev-delivery");
    expect(gap).toBeDefined();
    expect(existsSync(path.resolve(ROOT, "src/lib/delivery"))).toBe(false);
    const cheminsApi = readdirSync(path.resolve(ROOT, "src/app/api"), { recursive: true })
      .map((p) => String(p).replace(/\\/g, "/"))
      .filter((p) => /^delivery(\/|$)/.test(p) || p.startsWith("delivery/"));
    expect(cheminsApi).toEqual([]);
  });

  it("un écart cite une décision du propriétaire, pas une envie d'agent", () => {
    for (const gap of CATALOGUE_GAPS) {
      expect(gap.promises.length).toBeGreaterThan(0);
      expect(gap.openedBy).toMatch(/D\d+/);
    }
  });
});
