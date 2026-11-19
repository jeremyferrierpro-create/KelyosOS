import { describe, expect, it } from "vitest";
import { APP_CONNECTORS, findAppConnector } from "./catalogue";

describe("catalogue connecteurs applications (spec 059)", () => {
  it("est fermé, sans doublon, avec les champs du contrat", () => {
    const ids = APP_CONNECTORS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of APP_CONNECTORS) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.description.length).toBeGreaterThan(10);
      expect(c.help.length).toBeGreaterThan(10);
      expect(["stdio", "http", "native"]).toContain(c.kind);
      expect(["oauth", "token", "env", "none"]).toContain(c.auth);
      expect(c.badge.length).toBeGreaterThan(0);
    }
  });
  it("couvre les familles auditées chez Jarvis", () => {
    const ids = new Set(APP_CONNECTORS.map((c) => c.id));
    for (const id of ["gmail", "notion", "github", "home_assistant", "brave", "filesystem", "playwright", "custom"]) {
      expect(ids.has(id)).toBe(true);
    }
  });
  it("le connecteur custom ne promet aucune saisie libre en phase 1", () => {
    const custom = findAppConnector("custom");
    expect(custom?.help).toMatch(/phase 2/i);
  });
});
