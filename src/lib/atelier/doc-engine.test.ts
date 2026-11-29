import { beforeEach, describe, expect, it, vi } from "vitest";

import { assembleDoc, coherenceReview, generateDocEngine } from "./doc-engine";
import type { DocPlan } from "./doc-sections";

const store = vi.hoisted(() => {
  const docs = new Map<string, { body: string; title: string; generatedBy: string; provenance: Record<string, unknown>; version: number; path: string }>();
  return {
    docs,
    upsertDoc: vi.fn(async (_t: string, _p: string, _pr: string, doc: { path: string; title: string; body: string; generatedBy: string; provenance?: Record<string, unknown> }) => {
      const prev = docs.get(doc.path);
      const row = {
        path: doc.path,
        title: doc.title,
        body: doc.body,
        generatedBy: doc.generatedBy,
        provenance: doc.provenance ?? {},
        version: (prev?.version ?? 0) + 1,
      };
      docs.set(doc.path, row);
      return row;
    }),
    getDoc: vi.fn(async (_t: string, _p: string, _pr: string, path: string) => {
      const d = docs.get(path);
      if (!d) throw new Error(`Doc introuvable : ${path}`);
      return d;
    }),
  };
});
vi.mock("@/lib/atelier/store", () => store);

const brief = {
  idea: "Application de réservation pour une salle de sport",
  domain: "sport",
  style: "sobre",
  colors: "#112233, #445566",
  goal: "Gérer les créneaux de réservation en ligne",
  constraints: "mobile-first",
};
const project = { id: "p1", name: "FitBook", brief };
const scope = { tenantId: "t1", principalId: "u1" };

interface FakeProvider {
  generateText: ReturnType<typeof vi.fn>;
}

function fakeProvider(textFor: (user: string) => string): FakeProvider {
  return {
    generateText: vi.fn(async (messages: { role: string; content: string }[]) => ({
      text: textFor(messages[messages.length - 1].content),
      model: "fake-doc",
    })),
  };
}

function asDeps(provider: FakeProvider) {
  return { provider: provider as never };
}

const SMALL_PLAN: DocPlan = {
  docPath: "docs/cdc.md",
  docTitle: "Cahier des charges",
  skeleton: [
    { key: "vision", title: "Vision", brief: "contexte", minChars: 50, maxChars: 4_000 },
    { key: "perimetre", title: "Périmètre", brief: "périmètre", minChars: 50, maxChars: 4_000 },
  ],
  coherenceChecks: ["Cohérence vision/périmètre ?"],
};

beforeEach(() => store.docs.clear());

describe("doc-engine (spec 079)", () => {
  it("run complet : sections persistées + assemblage + relecture + provenance", async () => {
    const provider = fakeProvider((user) =>
      user.includes("relecteur") || user.includes("Questions de cohérence")
        ? "RIEN"
        : `Contenu de section suffisant pour passer la garde de taille minimale. ${"détail ".repeat(30)}`,
    );
    const { ref, body, report } = await generateDocEngine(SMALL_PLAN, project, scope, asDeps(provider));

    expect(ref.path).toBe("docs/cdc.md");
    expect(report.sections).toHaveLength(2);
    expect(report.calls).toBe(3); // 2 sections + 1 relecture
    expect(report.assembledChars).toBe(body.length);
    expect(body).toContain("# Cahier des charges — FitBook");
    expect(body).toContain("## Vision");
    expect(body).toContain("## Périmètre");
    // artefacts internes persistés
    expect(store.docs.has("docs/.engine/cdc/sec-vision.md")).toBe(true);
    expect(store.docs.has("docs/.engine/cdc/coherence.md")).toBe(true);
    // provenance finale
    const final = store.docs.get("docs/cdc.md")!;
    expect(final.generatedBy).toBe("llm:doc-engine");
    expect(final.provenance.engine).toBe("doc-engine");
    expect(final.provenance.sections).toBe(2);
    expect(final.provenance.skills).toContain("redaction.regles-claires");
  });

  it("plan trop grand → refus AVANT tout appel LLM", async () => {
    const huge: DocPlan = { ...SMALL_PLAN, skeleton: Array.from({ length: 40 }, (_, i) => ({ key: `s${i}`, title: `S${i}`, brief: "x", minChars: 1, maxChars: 100 })) };
    const provider = fakeProvider(() => "x");
    await expect(generateDocEngine(huge, project, scope, asDeps(provider))).rejects.toThrow(/refusé|budget/i);
    expect((provider.generateText as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it("section invalide (trop courte) → KernelError, jamais de doc tronqué", async () => {
    const provider = fakeProvider(() => "trop court");
    await expect(generateDocEngine(SMALL_PLAN, project, scope, asDeps(provider))).rejects.toThrow();
    expect(store.docs.has("docs/cdc.md")).toBe(false);
  });

  it("secret dans une section → refus", async () => {
    const provider = fakeProvider(() => `clé api_key = "abcdefgh12345678" ${"x".repeat(200)}`);
    await expect(generateDocEngine(SMALL_PLAN, project, scope, asDeps(provider))).rejects.toThrow();
  });

  it("coherenceReview : parse les lignes ÉCART:", async () => {
    const provider = fakeProvider(() => 'ÉCART: vision/périmètre — le périmètre déborde\nRIEN');
    const r = await coherenceReview(SMALL_PLAN, "# doc\n\ncontenu", project, scope, asDeps(provider));
    expect(r.gaps).toHaveLength(1);
    expect(r.gaps[0].check).toContain("vision");
  });

  it("assembleDoc : ordre du squelette + sommaire", () => {
    const body = assembleDoc(SMALL_PLAN, project, [
      { title: "Vision", body: "## Vision\n\nv" },
      { title: "Périmètre", body: "## Périmètre\n\np" },
    ]);
    expect(body.indexOf("## Vision")).toBeLessThan(body.indexOf("## Périmètre"));
    expect(body).toContain("## Sommaire");
  });
});
