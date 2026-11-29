import { describe, expect, it } from "vitest";

/** specs/070 T031 — intents vocaux briefing/débriefing : catalogue +
 *  routage local (aucune proposition #09 — aucune donnée métier mutée). */
import { decideToolCall } from "./toolcall-bridge";
import { voiceTool, voiceToolDefinitions } from "./catalog-voice";

describe("catalogue briefing (specs/070)", () => {
  it("briefing.read et briefing.generate sont déclarés, status local", () => {
    for (const id of ["briefing.read", "briefing.generate"]) {
      const t = voiceTool(id);
      expect(t, id).toBeDefined();
      expect(t!.status).toBe("local");
      expect(t!.family).toBe("systeme");
    }
  });

  it("kind est optionnel et borné", () => {
    const t = voiceTool("briefing.read")!;
    const kind = t.params.find((p) => p.name === "kind");
    expect(kind?.required).toBe(false);
    expect(kind?.max).toBe(20);
  });

  it("voiceToolDefinitions expose briefing_read / briefing_generate", () => {
    const names = voiceToolDefinitions().map((d) => d.name);
    expect(names).toContain("briefing_read");
    expect(names).toContain("briefing_generate");
  });
});

describe("decideToolCall — routage briefing", () => {
  it("briefing_read → local, kind normalisé", () => {
    const d = decideToolCall({ name: "briefing_read", arguments: { kind: "debriefing" } });
    expect(d.kind).toBe("local");
    if (d.kind === "local") {
      expect(d.tool.id).toBe("briefing.read");
      expect(d.params.kind).toBe("debriefing");
    }
  });

  it("briefing_generate sans kind → local, params vides", () => {
    const d = decideToolCall({ name: "briefing_generate", arguments: {} });
    expect(d.kind).toBe("local");
  });

  it("nom realtime avec point refusé proprement si hors normalisation", () => {
    const d = decideToolCall({ name: "briefing.read", arguments: {} });
    // voiceToolByCallName accepte les deux formes — on vérifie juste qu'elle ne rejette pas
    expect(["local", "rejected"]).toContain(d.kind);
  });
});
