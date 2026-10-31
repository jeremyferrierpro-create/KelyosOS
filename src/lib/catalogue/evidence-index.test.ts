/**
 * Tests UNITS du résolveur de preuves — sur index synthétique, sans toucher au disque (FR-001).
 *
 * Le garde d'invariant (`evidence.test.ts`) porte sur le dépôt réel ; ce fichier porte sur la
 * LOGIQUE de résolution, et doit donc rester valable quel que soit le contenu du dépôt.
 */
import { describe, it, expect } from "vitest";
import {
  checkEvidenceInvariants,
  computeDenominators,
  expandBraces,
  extractPathTokens,
  isLiveProofPath,
  normalize,
  reportEvidence,
  resolveEntry,
  resolveToken,
  type RepoIndex,
} from "./evidence-index";
import type { EngineEntry } from "./types";

const INDEX: RepoIndex = {
  files: [
    "src/lib/kernel/execution.ts",
    "src/lib/kernel/execution.test.ts",
    "src/lib/kernel/auth.test.ts",
    "src/lib/rag/chunking.ts",
    "src/lib/rag/retrieve.test.ts",
    "src/lib/runtime/tools.ts",
    "src/app/api/crm/contacts/route.ts",
    "src/app/api/crm/deals/route.ts",
    "src/app/api/cockpit/missions/[id]/route.ts",
    "src/app/api/runtime/decision/explain/route.test.ts",
    "src/app/api/planner/mission/route.ts",
    "scripts/verify-crm-live.ts",
    "e2e/lot18-operator-core.spec.ts",
    "src/lib/rag/rag.integration.test.ts",
    "docs/adr/0001-brain-agnostic-runtime.md",
    "drizzle/0017_crm_governed.sql",
  ],
  dirs: ["src/lib/kernel", "src/lib/rag", "src/app/api/crm", "drizzle", "e2e"],
  sql: [
    {
      path: "drizzle/0017_crm_governed.sql",
      text: `CREATE TABLE "crm_contacts" ("id" uuid); ALTER TABLE "kernel_projects" ADD COLUMN x int;`,
    },
  ],
};

const engine = (over: Partial<EngineEntry>): EngineEntry =>
  ({
    id: "fake",
    legacyNumber: 1,
    name: "Fake",
    version: "1.0",
    description: "",
    family: "A-KERNEL",
    domain: "test",
    responsibilities: [],
    inputContract: { schema: "X", description: "" },
    outputContract: { schema: "Y", description: "" },
    dependencies: [],
    skillRefs: [],
    toolRefs: [],
    permissions: [],
    executionMode: "server",
    resourceRequirements: [],
    errorContract: [],
    evidence: [],
    implementationStatus: "PROVEN",
    validationStatus: "PROVEN-LIVE",
    limitations: [],
    ...over,
  }) as EngineEntry;

/* ── extraction ─────────────────────────────────────────────────────────────────── */

describe("extractPathTokens — ne retenir que ce qui est vérifiable", () => {
  it("garde les vrais chemins, y compris App Router et regroupements", () => {
    expect(extractPathTokens("kernel/execution.ts PROVEN")).toEqual(["kernel/execution.ts"]);
    expect(extractPathTokens("src/app/api/crm/{contacts,deals}")).toEqual(["src/app/api/crm/{contacts,deals}"]);
    expect(extractPathTokens("api/cockpit/missions/orchestrated/[id]/continuation (GET/POST)")).toContain(
      "api/cockpit/missions/orchestrated/[id]/continuation",
    );
  });

  it("rebutte les compteurs et la prose en majuscules qui ressemblent à des chemins", () => {
    expect(extractPathTokens("e2e/lot17.spec.ts 5/5 RÉEL")).not.toContain("5/5");
    expect(extractPathTokens("tenants éphémères A/B")).toEqual([]);
    expect(extractPathTokens("playwright planner 4/4, route PROVEN-LIVE")).toEqual([]);
    // GET/POST est de la prose, pas un chemin ; le chemin qui le précède est bien retenu.
    expect(extractPathTokens("/api/planner/mission (GET/POST)")).toEqual(["/api/planner/mission"]);
  });

  it("normalise /api/… vers la racine App Router et tolère la ponctuation de fin", () => {
    expect(normalize("/api/stt")).toBe("src/app/api/stt");
    expect(normalize("api/crm/contacts.")).toBe("src/app/api/crm/contacts");
    expect(normalize("src/lib/rag/")).toBe("src/lib/rag");
  });

  it("développe les accolades", () => {
    expect(expandBraces("a/{b,c}/d")).toEqual(["a/b/d", "a/c/d"]);
    expect(expandBraces("a/b")).toEqual(["a/b"]);
  });
});

/* ── résolution ─────────────────────────────────────────────────────────────────── */

describe("resolveToken — exact vs nom-seul", () => {
  it("résout un chemin exact, sans extension, un répertoire et une route", () => {
    expect(resolveToken(INDEX, "src/lib/kernel/execution.ts")?.kind).toBe("exact");
    expect(resolveToken(INDEX, "src/lib/kernel/execution")?.kind).toBe("exact");
    expect(resolveToken(INDEX, "src/lib/kernel")?.kind).toBe("exact");
    expect(resolveToken(INDEX, "api/crm/contacts")?.kind).toBe("exact");
  });

  it("résout un chemin relatif à une racine non écrite, mais seulement s'il est qualifié", () => {
    const hit = resolveToken(INDEX, "kernel/execution.ts");
    expect(hit?.kind).toBe("exact");
    expect(hit?.path).toBe("src/lib/kernel/execution.ts");
  });

  it("refuse de déclarer exact un simple nom de fichier", () => {
    expect(resolveToken(INDEX, "execution.test.ts")?.kind).toBe("name");
    expect(resolveToken(INDEX, "route.test.ts")?.kind).toBe("name");
  });

  it("soldé un glob, et retombe sur le répertoire si le motif ne correspond à rien", () => {
    expect(resolveToken(INDEX, "src/lib/rag/*.test.ts")?.kind).toBe("exact");
    const ghost = resolveToken(INDEX, "src/lib/rag/*.spec.ts");
    expect(ghost?.kind).toBe("exact");
    expect(ghost?.where).toContain("motif non soldé");
  });

  it("ne trouve pas ce qui n'existe pas", () => {
    expect(resolveToken(INDEX, "src/lib/crm/crm-vertical.ts")).toBeNull();
    expect(resolveToken(INDEX, "server.ts")).toBeNull();
  });
});

describe("resolveEntry — les six états", () => {
  it("exact quand un jeton qualifié est présent", () => {
    expect(resolveEntry(INDEX, "src/lib/kernel/execution.ts PROVEN").state).toBe("exact");
  });
  it("prose quand aucun jeton de chemin", () => {
    expect(resolveEntry(INDEX, "Phase 3 PROVEN").state).toBe("prose");
  });
  it("table quand le nom de table apparaît dans un .sql committé", () => {
    const s = resolveEntry(INDEX, "kernel_projects (migration 0017)");
    expect(s.state).toBe("table");
    expect(s.resolvedPath).toBe("drizzle/0017_crm_governed.sql");
  });
  it("imprecise quand seul le nom est reconnaissable", () => {
    expect(resolveEntry(INDEX, "execution.test.ts (12 tests)").state).toBe("imprecise");
  });
  it("absent quand rien ne répond", () => {
    expect(resolveEntry(INDEX, "src/lib/crm/crm-vertical.ts").state).toBe("absent");
  });
  it("external seulement sur marqueur explicite", () => {
    expect(resolveEntry(INDEX, "legacy /api/stt — hors dépôt (legacy ARIA)").state).toBe("external");
    expect(resolveEntry(INDEX, "legacy /api/stt").state).toBe("absent");
    // le marqueur ne sauve pas une entrée qui cite un vrai chemin du dépôt
    expect(resolveEntry(INDEX, "src/lib/kernel/execution.ts — hors dépôt ?").state).toBe("exact");
  });
});

/* ── artefact de preuve exécutable ──────────────────────────────────────────────── */

describe("isLiveProofPath", () => {
  it("reconnaît script live, spec e2e et intégration", () => {
    expect(isLiveProofPath("scripts/verify-crm-live.ts")).toBe(true);
    expect(isLiveProofPath("e2e/lot18-operator-core.spec.ts")).toBe(true);
    expect(isLiveProofPath("src/lib/rag/rag.integration.test.ts")).toBe(true);
    expect(isLiveProofPath("src/lib/kernel/execution.test.ts")).toBe(false);
    expect(isLiveProofPath("scripts/shots.mjs")).toBe(false);
  });
});

/* ── invariants ─────────────────────────────────────────────────────────────────── */

describe("checkEvidenceInvariants — le garde échoue là où l'inventaire ment", () => {
  it("I1 : une evidence introuvable est une violation", () => {
    const v = checkEvidenceInvariants(INDEX, [engine({ evidence: ["src/lib/crm/crm-vertical.ts"] })]);
    expect(v.map((x) => x.kind)).toContain("I1");
  });

  it("I1 : un nom seul (citation imprécise) est une violation", () => {
    const v = checkEvidenceInvariants(INDEX, [engine({ evidence: ["execution.test.ts (12 tests)"] })]);
    expect(v.map((x) => x.kind)).toContain("I1");
  });

  it("I1 : le marqueur `hors dépôt` décharge la violation", () => {
    const v = checkEvidenceInvariants(INDEX, [
      engine({ evidence: ["server.ts — hors dépôt (dépôt legacy ARIA, absent de cet espace)"] }),
    ]);
    expect(v.map((x) => x.kind)).not.toContain("I1");
  });

  it("I3a : PROVEN sans aucune preuve du dépôt est une violation", () => {
    const v = checkEvidenceInvariants(INDEX, [engine({ evidence: ["Phase 3 PROVEN"] })]);
    expect(v.map((x) => x.kind)).toContain("I3a");
  });

  it("I3b : PROVEN-LIVE doit citer l'artefact qui exécute la preuve", () => {
    const withoutLive = checkEvidenceInvariants(INDEX, [
      engine({ evidence: ["src/lib/kernel/execution.ts", "src/lib/kernel/execution.test.ts"] }),
    ]);
    expect(withoutLive.map((x) => x.kind)).toContain("I3b");

    const withLive = checkEvidenceInvariants(INDEX, [
      engine({ evidence: ["src/lib/kernel/execution.ts", "scripts/verify-crm-live.ts 12/12"] }),
    ]);
    expect(withLive).toEqual([]);
  });

  it("un moteur entièrement prouvé ne produit aucune violation", () => {
    const v = checkEvidenceInvariants(INDEX, [
      engine({
        evidence: ["src/lib/kernel/execution.ts", "e2e/lot18-operator-core.spec.ts 5/5", "hors dépôt : néant"],
      }),
    ]);
    expect(v).toEqual([]);
  });
});

/* ── dénominateurs §11.4 ────────────────────────────────────────────────────────── */

describe("computeDenominators — compteurs reproductibles", () => {
  it("répartit chaque entrée dans un seul bucket", () => {
    const d = computeDenominators(INDEX, [
      engine({ evidence: ["src/lib/kernel/execution.ts", "Phase 3 PROVEN", "server.ts"] }),
      engine({ evidence: ["execution.test.ts"] }),
    ]);
    expect(d.engines).toBe(2);
    expect(d.declared).toBe(4);
    expect(d.exact).toBe(1);
    expect(d.prose).toBe(1);
    expect(d.absent).toBe(1);
    expect(d.imprecise).toBe(1);
    expect(d.withoutExactProof).toEqual(["#1 fake"]);
  });

  it("sur l'index synthétique, la somme des buckets égale le déclaré", () => {
    const d = computeDenominators(INDEX, [engine({ evidence: ["drizzle/0017_crm_governed.sql", "crm_contacts"] })]);
    expect(d.exact + d.table + d.imprecise + d.absent + d.prose + d.external).toBe(d.declared);
    expect(d.table).toBeGreaterThan(0);
  });
});

describe("reportEvidence — expose le chemin de preuve live", () => {
  it("retient le premier artefact exécutable résolu", () => {
    const r = reportEvidence(INDEX, ["scripts/verify-crm-live.ts 12/12", "src/lib/kernel/execution.ts"]);
    expect(r.liveProofPath).toBe("scripts/verify-crm-live.ts");
    expect(r.proven.length).toBe(2);
  });
});
