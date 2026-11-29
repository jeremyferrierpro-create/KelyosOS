import { beforeEach, describe, expect, it, vi } from "vitest";

import { CANONICAL_DOCS, generateVerificationReport, REGENERABLE_DOCS, VERIFICATION_DOC_PATH } from "./docs";

const store = vi.hoisted(() => {
  const docs = new Map<string, { path: string; title: string; body: string; generatedBy: string; provenance: Record<string, unknown>; version: number }>();
  return {
    docs,
    listDocsMeta: vi.fn(async () => [...docs.values()].map((d) => ({ ...d, body: "" }))),
    getDoc: vi.fn(async (_t: string, _p: string, _pr: string, path: string) => {
      const d = docs.get(path);
      if (!d) throw new Error(`Doc introuvable : ${path}`);
      return d;
    }),
    upsertDoc: vi.fn(async (_t: string, _p: string, _pr: string, doc: { path: string; title: string; body: string; generatedBy: string; provenance?: Record<string, unknown> }) => {
      const prev = docs.get(doc.path);
      const row = { path: doc.path, title: doc.title, body: doc.body, generatedBy: doc.generatedBy, provenance: doc.provenance ?? {}, version: (prev?.version ?? 0) + 1 };
      docs.set(doc.path, row);
      return row;
    }),
  };
});
vi.mock("@/lib/atelier/store", () => store);

const brief = {
  idea: "Application de réservation pour une salle de sport",
  domain: "sport",
  style: "sobre",
  colors: "#112233",
  goal: "Gérer les créneaux de réservation en ligne",
};
const project = { id: "p1", name: "FitBook", brief };
const scope = { tenantId: "t1", principalId: "u1" };

function seed(path: string, body = "# Doc\n\ncontenu suffisant"): void {
  store.docs.set(path, { path, title: path, body, generatedBy: "llm:converse", provenance: {}, version: 1 });
}

beforeEach(() => store.docs.clear());

describe("generateVerificationReport (spec 079)", () => {
  it("CANONICAL_DOCS = les 11 documents de REGENERABLE_DOCS", () => {
    expect(CANONICAL_DOCS).toHaveLength(11);
    expect(CANONICAL_DOCS).toEqual(expect.arrayContaining(Object.keys(REGENERABLE_DOCS)));
  });

  it("vérifie les 10 canoniques hors elle-même + rapporte les absents", async () => {
    // seed 9 docs canoniques (tous sauf verification + un manquant)
    for (const p of CANONICAL_DOCS.filter((p) => p !== VERIFICATION_DOC_PATH).slice(0, 9)) seed(p);
    await generateVerificationReport(project, scope);
    const body = store.docs.get(VERIFICATION_DOC_PATH)!.body;
    const missing = CANONICAL_DOCS.filter((p) => p !== VERIFICATION_DOC_PATH).slice(9);
    expect(body).toContain("absent");
    expect(body).toContain(`${REGENERABLE_DOCS[missing[0]].title} présent`);
    expect(body).toContain("ÉCARTS");
  });

  it("documents .engine/ exclus des checks canoniques mais listés en relecture", async () => {
    for (const p of CANONICAL_DOCS.filter((p) => p !== VERIFICATION_DOC_PATH)) {
      seed(p, `# Doc ${p}\n\n${"contenu ".repeat(80)}`);
    }
    seed("docs/.engine/cdc/coherence.md", "# Relecture\n\n- écart test", );
    store.docs.get("docs/.engine/cdc/coherence.md")!.provenance = { gaps: 1 };
    await generateVerificationReport(project, scope);
    const body = store.docs.get(VERIFICATION_DOC_PATH)!.body;
    expect(body).toContain("CONFORME");
    expect(body).toContain("Relecture cohérence cdc");
    // le rapport ne doit PAS exiger les sections .engine comme docs canoniques
    expect(body).not.toContain("sec-vision présent");
  });
});
