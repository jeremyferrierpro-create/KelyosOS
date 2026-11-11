import { describe, it, expect } from "vitest";
import { assessEngine, sweepEngines, summarizeSweep, type EngineHealthContext } from "./engine-health";
import type { EngineEntry } from "@/lib/catalogue/types";

function engine(over: Partial<EngineEntry> = {}): EngineEntry {
  return {
    id: "e1", legacyNumber: 1, name: "E1", version: "1.0", description: "desc",
    family: "A-KERNEL", domain: "x", responsibilities: [],
    inputContract: { schema: "in", description: "d" }, outputContract: { schema: "out", description: "d" },
    dependencies: [], skillRefs: [], toolRefs: [], permissions: [], executionMode: "server",
    resourceRequirements: [], errorContract: [], evidence: [],
    implementationStatus: "PROVEN", validationStatus: "PROVEN-LIVE", limitations: [],
    ...over,
  };
}

const ctx = (over: Partial<EngineHealthContext> = {}): EngineHealthContext => ({
  engineIds: new Set(["e1", "obs"]),
  skillIds: new Set(["s1"]),
  resources: { database: true, authSecret: true },
  ...over,
});

describe("assessEngine", () => {
  it("PROVEN + PROVEN-LIVE + refs saines → ok", () => {
    const h = assessEngine(engine({ skillRefs: ["s1"], dependencies: ["obs"] }), ctx());
    expect(h.status).toBe("ok");
    expect(h.missingDeps).toEqual([]);
    expect(h.invalidSkills).toEqual([]);
  });

  it("PLANNED → unavailable (moteur à construire)", () => {
    const h = assessEngine(engine({ implementationStatus: "PLANNED", validationStatus: "MISSING" }), ctx());
    expect(h.status).toBe("unavailable");
  });

  it("dépendance absente du catalogue → fail", () => {
    const h = assessEngine(engine({ dependencies: ["ghost"] }), ctx());
    expect(h.status).toBe("fail");
    expect(h.missingDeps).toEqual(["ghost"]);
  });

  it("référence skill invalide → fail", () => {
    const h = assessEngine(engine({ skillRefs: ["nope"] }), ctx());
    expect(h.status).toBe("fail");
    expect(h.invalidSkills).toEqual(["nope"]);
  });

  it("BLOCKED → fail", () => {
    expect(assessEngine(engine({ implementationStatus: "BLOCKED" }), ctx()).status).toBe("fail");
  });

  it("PROVEN + validation faible (CONTRACT-PROVEN) → warn", () => {
    const h = assessEngine(engine({ validationStatus: "CONTRACT-PROVEN" }), ctx());
    expect(h.status).toBe("warn");
  });

  it("SCAFFOLDED → warn", () => {
    expect(assessEngine(engine({ implementationStatus: "SCAFFOLDED", validationStatus: "CONTRACT-PROVEN" }), ctx()).status).toBe("warn");
  });

  it("ressource base requise mais absente → warn (moteur non opérationnel)", () => {
    const h = assessEngine(
      engine({ implementationStatus: "SCAFFOLDED", validationStatus: "CONTRACT-PROVEN", resourceRequirements: ["DATABASE_URL"] }),
      ctx({ resources: { database: false, authSecret: true } }),
    );
    expect(h.status).toBe("warn");
    expect(h.missingResources).toContain("base de données");
  });

  it("PROVEN-LIVE avec ressource en attente reste ok (prouvé)", () => {
    const h = assessEngine(
      engine({ implementationStatus: "PROVEN", validationStatus: "PROVEN-LIVE", resourceRequirements: ["DATABASE_URL"] }),
      ctx({ resources: { database: false, authSecret: true } }),
    );
    expect(h.status).toBe("ok");
  });

  it("051 — outil déclaré absent du registre → fail (référence cassée réelle)", () => {
    const h = assessEngine(
      engine({ toolRefs: ["crm.contact.create", "outil-fantome"] }),
      ctx({ toolIds: new Set(["crm.contact.create"]) }),
    );
    expect(h.status).toBe("fail");
    expect(h.missingTools).toEqual(["outil-fantome"]);
  });

  it("051 — sans toolIds (contexte incomplet), pas de faux fail", () => {
    const h = assessEngine(engine({ toolRefs: ["crm.contact.create"] }), ctx());
    expect(h.missingTools).toEqual([]);
  });
});

describe("sweepEngines + summarizeSweep", () => {
  it("balaye 100 % de la liste fournie (existant + futur, dynamique)", () => {
    const list = [
      engine({ id: "a", implementationStatus: "PROVEN", validationStatus: "PROVEN-LIVE" }),
      engine({ id: "b", implementationStatus: "PLANNED", validationStatus: "MISSING" }),
      engine({ id: "c", implementationStatus: "IMPLEMENTED", validationStatus: "CONTRACT-PROVEN" }),
      engine({ id: "d", dependencies: ["ghost"] }),
    ];
    const c = ctx({ engineIds: new Set(["a", "b", "c", "d"]) });
    const sweep = summarizeSweep(sweepEngines(list, c));
    expect(sweep.total).toBe(4);
    expect(sweep.ok).toBe(1);
    expect(sweep.unavailable).toBe(1);
    expect(sweep.warn).toBe(1);
    expect(sweep.fail).toBe(1);
    expect(sweep.brokenRefs).toBe(1);
  });

  it("un nouveau moteur ajouté au catalogue est automatiquement couvert", () => {
    const list = [engine({ id: "future", name: "Future" })];
    const out = sweepEngines(list, ctx({ engineIds: new Set(["e1", "obs", "future"]) }));
    expect(out.map((h) => h.id)).toContain("future");
  });
});
