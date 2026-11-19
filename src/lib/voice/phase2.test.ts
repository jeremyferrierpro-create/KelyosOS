import { describe, expect, it } from "vitest";
import { VOICE_CATALOGUE, catalogueFor, validateVoiceParams, voiceTool } from "./catalog-voice";
import { MemoryVoiceKv, kvForget, kvList, kvPromptContext, kvRemember } from "./voice-kv";
import { buildVoiceInstructions } from "./system-prompt";

describe("catalogue vocal fermé", () => {
  it("ids uniques, statuts honnêtes", () => {
    expect(new Set(VOICE_CATALOGUE.map((t) => t.id)).size).toBe(VOICE_CATALOGUE.length);
    for (const t of VOICE_CATALOGUE) {
      expect(["local", "governed", "declared"]).toContain(t.status);
      expect(t.params.every((p) => p.name.length > 0)).toBe(true);
    }
  });

  it("web.search est governed (SERPAPI via passerelle)", () => {
    expect(voiceTool("web.search")?.status).toBe("governed");
    expect(voiceTool("web.search")?.family).toBe("recherche");
  });

  it("catalogueFor filtre par statut", () => {
    expect(catalogueFor("local").every((t) => t.status === "local")).toBe(true);
    expect(catalogueFor().length).toBe(VOICE_CATALOGUE.length);
  });
});

describe("validateVoiceParams — strict", () => {
  const search = voiceTool("web.search")!;

  it("accepte une query valide", () => {
    const r = validateVoiceParams(search, { query: "météo pamiers" });
    expect(r.ok && r.params.query).toBe("météo pamiers");
  });

  it("rejette paramètre inconnu et requis manquant", () => {
    expect(validateVoiceParams(search, { q: "x" }).ok).toBe(false);
    expect(validateVoiceParams(search, {}).ok).toBe(false);
    expect(validateVoiceParams(search, { query: "x".repeat(401) }).ok).toBe(false);
  });
});

describe("mémoire KV vocale", () => {
  it("remember/forget/list bornés", () => {
    const kv = new MemoryVoiceKv();
    kvRemember(kv, "préférence", "café sans sucre", 1000);
    kvRemember(kv, "CLIENT_DUPONT", "à relancer vendredi", 2000);
    expect(kvList(kv)).toHaveLength(2);
    expect(kvList(kv).some((l) => l.startsWith("client_dupont"))).toBe(true);
    expect(kvForget(kv, "préférence")).toBe(true);
    expect(kvForget(kv, "préférence")).toBe(false);
  });

  it("valeur vide rejetée, bornes appliquées", () => {
    const kv = new MemoryVoiceKv();
    expect(kvRemember(kv, "k", "   ", 0)).toBeNull();
    const big = kvRemember(kv, "k".repeat(100), "v".repeat(600), 0);
    expect(big && big.value.length).toBe(500);
  });

  it("éviction FIFO au-delà de 200 entrées", () => {
    const kv = new MemoryVoiceKv(3);
    for (let i = 0; i < 5; i++) kvRemember(kv, `k${i}`, `v${i}`, i);
    expect(kvList(kv)).toHaveLength(3);
    expect(kvList(kv).some((l) => l.startsWith("k0"))).toBe(false);
  });

  it("kvPromptContext injecte les faits au prompt", () => {
    const kv = new MemoryVoiceKv();
    kvRemember(kv, "ville", "Pamiers", 0);
    expect(kvPromptContext(kv)).toContain("ville : Pamiers");
    expect(kvPromptContext(new MemoryVoiceKv())).toBe("");
  });
});

describe("buildVoiceInstructions", () => {
  it("persona Kelyos + nom + date + mémoire", () => {
    const kv = new MemoryVoiceKv();
    kvRemember(kv, "rôle", "dirigeant", 0);
    const p = buildVoiceInstructions({ userName: "Jérémy", now: new Date("2026-11-14T10:00:00"), memory: kv });
    expect(p).toContain("Kelyos");
    expect(p).toContain("Jérémy");
    expect(p).toContain("samedi 14 novembre 2026");
    expect(p).toContain("rôle : dirigeant");
    expect(p.length).toBeLessThanOrEqual(6000);
  });
});
