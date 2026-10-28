/**
 * LOT 22 — Tests du client frontend du catalogue (`catalogueClient.ts`).
 *
 * Couvrent (LOT 22 §7) : récupération runtime des Moteurs/Skills, projection
 * SANITISÉE (aucun chemin interne `path`/`scripts`/`provenance` ne transite vers la
 * vue), recherche/filtrage PURS, gestion des erreurs réseau/HTTP, distinction
 * honnête disponibilité/validation/utilisabilité, et absence d'invention de
 * candidats 29–60 (le client ne retourne QUE ce que l'API renvoie).
 *
 * `environment: node` → on mock `global.fetch` ; aucune exécution de skill n'est
 * possible ici par construction (le module n'expose aucun appel de tool).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  fetchEngines,
  fetchSkills,
  toSkillView,
  toEngineView,
  filterEngines,
  filterSkills,
  skillAvailability,
  engineTone,
  engineStatuses,
  skillCategories,
  CatalogueError,
  type SkillView,
  type EngineView,
} from "./catalogueClient";

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

const RAW_ENGINES = Array.from({ length: 28 }, (_, i) => ({
  id: `engine-${i + 1}`,
  name: `Moteur ${i + 1}`,
  family: "D-DEV",
  implementationStatus: i % 4 === 0 ? "PROVEN" : i % 4 === 1 ? "IMPLEMENTED" : i % 4 === 2 ? "BLOCKED" : "PLANNED",
  validationStatus: "CONTRACT-PROVEN",
  toolCount: 2,
  skillCount: 1,
  canExecuteNow: i % 4 !== 3,
  description: `Responsabilité du moteur ${i + 1}`,
  responsibilities: [`R${i + 1}`],
  dependencies: i > 0 ? [`engine-${i}`] : [],
  limitations: [`L${i + 1}`],
}));

const RAW_SKILLS = [
  {
    id: "security-auditor",
    name: "Security Auditor",
    path: ".agent/skills/security-auditor",
    description: "Audit de sécurité.",
    category: "SECURITY",
    modelHint: "opus",
    summary: "Sécurité.",
    hasResources: true,
    scripts: ["run.js", "evil.sh"],
    declaredPermissions: ["read"],
    provenance: "/home/user/.qoder/skills/security-auditor",
    integrity: "VALID",
    classification: "CLASSIFIED",
    engineRefs: ["governance-socguard"],
    duplicateOf: null,
    inKeepList: true,
  },
  {
    id: "orphan-skill",
    name: "Orphan",
    path: ".agent/skills/orphan-skill",
    description: "Sans moteur.",
    category: "GENERAL",
    modelHint: "inherit",
    summary: "Orphelin.",
    hasResources: false,
    scripts: [],
    declaredPermissions: [],
    provenance: "/secret/path",
    integrity: "INCOMPLETE",
    classification: "UNCLASSIFIED",
    engineRefs: [],
    duplicateOf: null,
    inKeepList: false,
  },
];

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  // @ts-expect-error cleanup global mock
  delete globalThis.fetch;
});

/* ───────────── Récupération runtime ───────────── */

describe("fetchEngines", () => {
  it("récupère les moteurs depuis le contrat runtime réel", async () => {
    const spy = vi.fn(async () => jsonResponse({ engines: RAW_ENGINES, authenticated: false }));
    globalThis.fetch = spy;
    const engines = await fetchEngines();
    expect(spy).toHaveBeenCalledWith("/api/runtime/engines", { credentials: "same-origin" });
    expect(engines).toHaveLength(28);
    expect(engines[0]).toMatchObject({ id: "engine-1", name: "Moteur 1", description: "Responsabilité du moteur 1" });
  });

  it("ne retourne QUE ce que l'API envoie — aucun candidat 29–60 inventé", async () => {
    const only = RAW_ENGINES.slice(0, 5);
    globalThis.fetch = vi.fn(async () => jsonResponse({ engines: only }));
    const engines = await fetchEngines();
    expect(engines).toHaveLength(5);
    // Aucune entrée synthétique au-delà de la réponse.
    expect(engines.map((e) => e.id)).toEqual(only.map((e) => e.id));
    expect(engines.some((e) => /^engine-(29|[3-6][0-9])$/.test(e.id))).toBe(false);
  });

  it("erreur HTTP → CatalogueError (état d'erreur géré, pas de succès fictif)", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({}, false, 500));
    await expect(fetchEngines()).rejects.toBeInstanceOf(CatalogueError);
  });

  it("échec réseau → CatalogueError", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(fetchEngines()).rejects.toBeInstanceOf(CatalogueError);
  });

  it("contrat inattendu (liste absente) → CatalogueError", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ nope: true }));
    await expect(fetchEngines()).rejects.toBeInstanceOf(CatalogueError);
  });
});

describe("fetchSkills", () => {
  it("récupère et projette les skills depuis le catalogue runtime", async () => {
    const spy = vi.fn(async () => jsonResponse({ skills: RAW_SKILLS, count: 2 }));
    globalThis.fetch = spy;
    const skills = await fetchSkills();
    expect(spy).toHaveBeenCalledWith("/api/runtime/catalogue/skills", { credentials: "same-origin" });
    expect(skills).toHaveLength(2);
    expect(skills[0].id).toBe("security-auditor");
  });

  it("AUCUN chemin interne (path/scripts/provenance) ne transitent vers la vue", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ skills: RAW_SKILLS }));
    const skills = await fetchSkills();
    for (const s of skills) {
      const json = JSON.stringify(s);
      expect(json).not.toContain(".agent/skills");
      expect(json).not.toContain("/home/user");
      expect(json).not.toContain("/secret/path");
      expect(json).not.toContain("run.js");
      expect(json).not.toContain("evil.sh");
      expect((s as unknown as Record<string, unknown>).path).toBeUndefined();
      expect((s as unknown as Record<string, unknown>).scripts).toBeUndefined();
      expect((s as unknown as Record<string, unknown>).provenance).toBeUndefined();
    }
  });

  it("erreur HTTP skills → CatalogueError", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({}, false, 404));
    await expect(fetchSkills()).rejects.toBeInstanceOf(CatalogueError);
  });
});

/* ───────────── Projection / sanitisation pure ───────────── */

describe("toSkillView (sanitisation)", () => {
  it("écarte path, scripts et provenance du modèle de vue", () => {
    const v = toSkillView(RAW_SKILLS[0]);
    expect(v).not.toHaveProperty("path");
    expect(v).not.toHaveProperty("scripts");
    expect(v).not.toHaveProperty("provenance");
    expect(v.engineRefs).toEqual(["governance-socguard"]);
    expect(v.integrity).toBe("VALID");
  });

  it("integrity/classification inconnus → valeur sûre (fail-safe)", () => {
    const v = toSkillView({ id: "x", name: "X", integrity: "WEIRD", classification: "???" });
    expect(v.integrity).toBe("UNREADABLE");
    expect(v.classification).toBe("UNCLASSIFIED");
  });
});

describe("toEngineView", () => {
  it("conserve les champs d'affichage non sensibles", () => {
    const v = toEngineView(RAW_ENGINES[0]);
    expect(v.description).toBe("Responsabilité du moteur 1");
    expect(v.dependencies).toEqual([]);
    expect(v.limitations).toEqual(["L1"]);
  });
});

/* ───────────── Recherche / filtrage ───────────── */

describe("filterEngines", () => {
  const engines: EngineView[] = RAW_ENGINES.map(toEngineView);
  it("filtre par texte (nom/id/responsabilité)", () => {
    expect(filterEngines(engines, { query: "Moteur 3" })).toHaveLength(1);
    expect(filterEngines(engines, { query: "engine-7" })).toHaveLength(1);
  });
  it("filtre par statut d'implémentation", () => {
    const proven = filterEngines(engines, { status: "PROVEN" });
    expect(proven.every((e) => e.implementationStatus === "PROVEN")).toBe(true);
    expect(proven.length).toBeGreaterThan(0);
  });
  it("insensible aux accents", () => {
    expect(filterEngines([{ ...engines[0], name: "Évaluation" }], { query: "evaluation" })).toHaveLength(1);
  });
});

describe("filterSkills", () => {
  const skills: SkillView[] = RAW_SKILLS.map(toSkillView);
  it("filtre par texte et catégorie", () => {
    expect(filterSkills(skills, { query: "security" })).toHaveLength(1);
    expect(filterSkills(skills, { category: "SECURITY" })).toHaveLength(1);
    expect(filterSkills(skills, { category: "GENERAL" })).toHaveLength(1);
  });
});

describe("engineStatuses / skillCategories", () => {
  it("retournent l'ensemble distinct trié", () => {
    const st = engineStatuses(RAW_ENGINES.map(toEngineView));
    expect(st).toEqual([...st].sort());
    expect(st).toContain("PROVEN");
    const cats = skillCategories(RAW_SKILLS.map(toSkillView));
    expect(cats).toContain("SECURITY");
    expect(cats).toContain("GENERAL");
  });
});

/* ───────────── Distinction honnête + ton ───────────── */

describe("skillAvailability", () => {
  it("distingue fichier présent / contenu validé / mobilisable", () => {
    const valid = skillAvailability(toSkillView(RAW_SKILLS[0]));
    expect(valid).toMatchObject({ filePresent: true, contentValid: true, usableByEngine: true });
    expect(valid.note).toBe("");
  });
  it("skill INCOMPLETE sans moteur → non validé, non mobilisable, raison affichée", () => {
    const orphan = skillAvailability(toSkillView(RAW_SKILLS[1]));
    expect(orphan.contentValid).toBe(false);
    expect(orphan.usableByEngine).toBe(false);
    expect(orphan.note).toMatch(/incomplet/i);
  });
});

describe("engineTone", () => {
  it("cartographie les statuts réels sans enjoliver", () => {
    expect(engineTone("PROVEN")).toBe("operational");
    expect(engineTone("IMPLEMENTED")).toBe("partial");
    expect(engineTone("BLOCKED")).toBe("blocked");
    expect(engineTone("PLANNED")).toBe("planned");
    expect(engineTone("SCAFFOLDED")).toBe("planned");
  });
});
