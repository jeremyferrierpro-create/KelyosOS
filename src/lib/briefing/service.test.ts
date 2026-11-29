import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * specs/070 T018 — orchestration du service : dédup auto, échec LLM →
 * statut failed, trigger routine, lecture du jour.
 */

const store = vi.hoisted(() => ({
  findAutoForDay: vi.fn(),
  insertGenerating: vi.fn(),
  finishBriefing: vi.fn(),
  getBriefing: vi.fn(),
  latestReadyForDay: vi.fn(),
  listBriefings: vi.fn(),
  reconcileStale: vi.fn(),
  toRecord: vi.fn((r: unknown) => r),
  toSummary: vi.fn((r: unknown) => r),
}));
const sources = vi.hoisted(() => ({ collectSources: vi.fn() }));
const compose = vi.hoisted(() => ({ composeBriefing: vi.fn() }));

vi.mock("./store", () => store);
vi.mock("./sources", () => sources);
vi.mock("./compose", () => compose);
vi.mock("@/lib/db", () => ({
  getDb: vi.fn(), isDatabaseConfigured: vi.fn(() => false), settings: {},
}));
vi.mock("@/lib/kernel/errors", () => ({
  KernelError: { invalidInput: (m: string) => new Error(m), unavailable: (m: string) => new Error(m) },
}));

import { briefingOfTheDay, generateBriefing, isBriefingKind } from "./service";
import { localDateString } from "./dates";

const ID = { tenantId: "t", principalId: "p" };
const TODAY = localDateString();

function row(partial: Record<string, unknown>) {
  return {
    id: "b1", tenantId: "t", principalId: "p", kind: "briefing",
    localDate: TODAY, triggerKind: "auto", version: 1, status: "generating",
    facts: {}, sections: [], spoken: "", model: "", sources: [],
    createdAt: new Date(), finishedAt: null, ...partial,
  };
}

describe("generateBriefing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.reconcileStale.mockResolvedValue(undefined);
    sources.collectSources.mockResolvedValue({ facts: { mails: [] }, sources: [] });
    compose.composeBriefing.mockResolvedValue({ sections: [], spoken: "Bonjour.", model: "converse", anyOk: true });
    store.getBriefing.mockResolvedValue(row({ status: "ready", spoken: "Bonjour." }));
  });

  it("auto : existant du jour → returned tel quel, aucune régénération", async () => {
    const existing = row({ status: "ready", spoken: "Déjà là." });
    store.findAutoForDay.mockResolvedValue(existing);
    const out = await generateBriefing(ID, "briefing", { trigger: "auto" });
    expect(out.existing).toBe(true);
    expect(out.record.spoken).toBe("Déjà là.");
    expect(store.insertGenerating).not.toHaveBeenCalled();
    expect(sources.collectSources).not.toHaveBeenCalled();
  });

  it("auto : absent → collecte + synthèse + persist ready", async () => {
    store.findAutoForDay.mockResolvedValue(null);
    store.insertGenerating.mockResolvedValue({ row: row({}), existing: false });
    const out = await generateBriefing(ID, "briefing", { trigger: "auto" });
    expect(store.insertGenerating).toHaveBeenCalledWith(ID, "briefing", TODAY, "auto");
    expect(sources.collectSources).toHaveBeenCalledWith(ID, "briefing");
    expect(store.finishBriefing).toHaveBeenCalledWith("b1", expect.objectContaining({ status: "ready", spoken: "Bonjour." }));
    expect(out.record.status).toBe("ready");
    expect(out.existing).toBe(false);
  });

  it("cerveau muet → artefact failed persisté, spoken vide", async () => {
    store.findAutoForDay.mockResolvedValue(null);
    store.insertGenerating.mockResolvedValue({ row: row({}), existing: false });
    compose.composeBriefing.mockResolvedValue({ sections: [], spoken: "", model: "converse", anyOk: false });
    store.getBriefing.mockResolvedValue(row({ status: "failed", error: "aucune section" }));
    const out = await generateBriefing(ID, "briefing", { trigger: "manual" });
    expect(store.finishBriefing).toHaveBeenCalledWith("b1", expect.objectContaining({ status: "failed" }));
    expect(out.record.status).toBe("failed");
  });

  it("manual → nouvelle version (pas de findAuto)", async () => {
    store.insertGenerating.mockResolvedValue({ row: row({ triggerKind: "manual", version: 3 }), existing: false });
    const out = await generateBriefing(ID, "debriefing", { trigger: "manual" });
    expect(store.findAutoForDay).not.toHaveBeenCalled();
    expect(store.insertGenerating).toHaveBeenCalledWith(ID, "debriefing", TODAY, "manual");
    expect(out.existing).toBe(false);
  });

  it("kind invalide → erreur", async () => {
    await expect(generateBriefing(ID, "nope" as never, { trigger: "auto" })).rejects.toThrow();
  });
});

describe("lecture", () => {
  it("briefingOfTheDay renvoie null si rien de prêt", async () => {
    store.latestReadyForDay.mockResolvedValue(null);
    expect(await briefingOfTheDay(ID, "briefing")).toBeNull();
  });
  it("isBriefingKind borne les valeurs", () => {
    expect(isBriefingKind("briefing")).toBe(true);
    expect(isBriefingKind("debriefing")).toBe(true);
    expect(isBriefingKind("x")).toBe(false);
  });
});
