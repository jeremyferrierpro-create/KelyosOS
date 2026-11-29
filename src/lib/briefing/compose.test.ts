import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * specs/070 T011 — synthèse bornée : provider mocké, aucune mémoire
 * injectée, source en échec → section nommée, spoken borné.
 */

const brainCalls: { system?: string; prompt?: string }[] = [];

vi.mock("@/lib/kernel/governed-route", () => ({
  callGovernedRoute: vi.fn(async (_id: unknown, path: string, _m: string, body?: unknown) => {
    if (path === "/api/brain/ollama") {
      const b = body as { prompt?: string; system?: string };
      brainCalls.push({ system: b?.system, prompt: b?.prompt });
      return { ok: true, status: 200, data: { text: `Section rédigée (${brainCalls.length}).` } };
    }
    return { ok: false, status: 500, error: "down" };
  }),
  governedFetch: vi.fn(),
}));

import { composeBriefing } from "./compose";
import { MAX_SPOKEN_CHARS, type BriefingFacts } from "./types";

const ID = { tenantId: "t", principalId: "p" };
const FACTS: BriefingFacts = {
  mails: [{ subject: "Devis Dupont", from: "a@b.c" }],
  notifications: "AUCUNE NOTIFICATION",
  agenda: [{ title: "Point client", start: "10:00" }],
  crm: "PIPELINE VIDE",
  erp: { erreur: "erp down" },
  atelier: "ATELIER — aucun projet",
};

describe("composeBriefing", () => {
  beforeEach(() => { brainCalls.length = 0; });

  it("briefing : 3 sections ordonnées, prompts bornés, aucun souvenir injecté", async () => {
    const out = await composeBriefing(ID, "briefing", "2026-02-01", FACTS);
    expect(out.sections.map((s) => s.key)).toEqual(["courrier", "journee", "priorite"]);
    expect(out.sections.every((s) => s.ok)).toBe(true);
    expect(out.spoken.length).toBeLessThanOrEqual(MAX_SPOKEN_CHARS);
    expect(out.anyOk).toBe(true);
    for (const c of brainCalls) {
      expect(c.prompt).not.toMatch(/souvenir|mémoire|memory/i);
      expect(c.prompt!.length).toBeLessThanOrEqual(4000);
      expect(c.system).toContain("QUE ce qui figure dans les données");
    }
    // Chaque prompt ne reçoit que les familles de sa section.
    const courrier = brainCalls[0].prompt!;
    expect(courrier).toContain("Devis Dupont");
    expect(courrier).not.toContain("Point client");
  });

  it("cerveau muet partout → anyOk false, spoken nomme l'indisponibilité", async () => {
    const { callGovernedRoute } = await import("@/lib/kernel/governed-route");
    vi.mocked(callGovernedRoute).mockResolvedValueOnce({ ok: false, status: 503, error: "cerveau down" } as never);
    // toutes les sections échouent si on mockResolvedValue global — on force via mockImplementation une fois
    vi.mocked(callGovernedRoute).mockImplementation(async (_i, path) =>
      path === "/api/brain/ollama"
        ? { ok: false, status: 503, error: "cerveau down" }
        : { ok: false, status: 500, error: "down" });
    const out = await composeBriefing(ID, "briefing", "2026-02-01", FACTS);
    expect(out.anyOk).toBe(false);
    expect(out.sections.every((s) => !s.ok)).toBe(true);
    expect(out.spoken).toContain("indisponible");
  });

  it("debriefing : sections bilan/résultats/demain", async () => {
    const out = await composeBriefing(ID, "debriefing", "2026-02-01", { ...FACTS, journee: { runs: [], approbations: [] } });
    expect(out.sections.map((s) => s.key)).toEqual(["bilan", "resultats", "demain"]);
  });
});
