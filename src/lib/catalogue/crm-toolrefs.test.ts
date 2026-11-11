/** Phase 3 T017 — garde catalogue crm-engine (4 cas, aucune preuve fantôme). */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("catalogue — crm-engine.toolRefs (T017)", () => {
  it("crm-engine déclare crm.contact.create (un seul outil, pas de moteur inventé)", async () => {
    const { ENGINES } = await import("./engines");
    const crm = (ENGINES as { id: string; toolRefs: string[] }[]).find((e) => e.id === "crm-engine");
    expect(crm).toBeDefined();
    expect(crm!.toolRefs).toEqual(["crm.contact.create"]);
  });

  it("l'outil est dans le registre par défaut (une seule voie d'écriture)", async () => {
    const { buildDefaultRegistry } = await import("../kernel/tools");
    expect(buildDefaultRegistry().has("crm.contact.create")).toBe(true);
  });

  it("la preuve est citée (evidence, pas de fantôme)", () => {
    const src = readFileSync("src/lib/catalogue/engines.ts", "utf8");
    expect(src).toContain("src/lib/kernel/tools-crm.ts");
  });

  it("aucun second moteur CRM inventé (un seul crm-engine)", async () => {
    const { ENGINES } = await import("./engines");
    const crmEngines = (ENGINES as { id: string }[]).filter((e) => e.id.includes("crm"));
    expect(crmEngines.map((e) => e.id)).toEqual(["crm-engine"]);
  });
});
