import { beforeEach, describe, expect, it, vi } from "vitest";

/** specs/070 T009 — collecte : source en échec → ok:false nommé, jamais de throw. */

vi.mock("@/lib/kernel/governed-route", () => ({
  governedFetch: vi.fn(async (id: { tenantId: string }, actionId: string) => {
    if (actionId === "mail.list") return { ok: true, status: 200, data: { messages: [{ subject: "Devis", from: "a@b.c" }] } };
    if (actionId === "calendar.list") return { ok: false, status: 503, error: "agenda down" };
    return { ok: true, status: 200, data: { items: [] } };
  }),
  callGovernedRoute: vi.fn(async () => ({ ok: true, status: 200, data: { projects: [{ name: "Site", stage: "generate" }] } })),
}));
vi.mock("./debriefing-extras", () => ({
  collectDebriefExtras: vi.fn(async () => ({ routineRuns: [], approvals: [] })),
}));

import { collectSources } from "./sources";

const ID = { tenantId: "t", principalId: "p" };

describe("collectSources", () => {
  beforeEach(() => vi.clearAllMocks());

  it("briefing : 6 familles, agenda en échec nommé sans throw", async () => {
    const { facts, sources } = await collectSources(ID, "briefing");
    expect(sources).toHaveLength(6);
    const agenda = sources.find((s) => s.key === "agenda")!;
    expect(agenda.ok).toBe(false);
    expect(agenda.error).toContain("agenda down");
    expect(facts.agenda).toEqual({ erreur: "agenda down" });
    expect(facts.mails).toEqual([{ subject: "Devis", from: "a@b.c" }]);
    // aucune mémoire dans les faits
    expect(JSON.stringify(facts)).not.toMatch(/souvenir/i);
  });

  it("debriefing : ajoute la famille « journee »", async () => {
    const { facts, sources } = await collectSources(ID, "debriefing");
    expect(sources.some((s) => s.key === "journee")).toBe(true);
    expect(facts.journee).toBeDefined();
  });
});
