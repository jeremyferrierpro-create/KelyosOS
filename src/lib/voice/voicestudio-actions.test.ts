import { describe, expect, it } from "vitest";
import {
  parseVsProposal,
  canonicalVsParams,
  vsToolFor,
  VS_TOOLS,
} from "./voicestudio-actions";

const SHA = "a".repeat(64);
const STAGE = "123e4567-e89b-42d3-a456-426614174000";

describe("parseVsProposal — clone.create", () => {
  const base = {
    action: "clone.create",
    stagingId: STAGE,
    refSha256: SHA,
    name: "Voix test",
    refText: "Bonjour, ceci est le texte de référence.",
    consentBasis: "own_voice",
    consentText: "Je consens à l'utilisation de ma voix.",
  };
  it("paramètres valides → canonicalisés", async () => {
    const p = await parseVsProposal(base);
    expect(p.action).toBe("clone.create");
    const c = canonicalVsParams(p);
    expect(c.stagingId).toBe(STAGE);
    expect(c.consentBasis).toBe("own_voice");
    expect(vsToolFor("clone.create")).toBe("voicestudio.clone.create");
  });
  it("sha256 malformé refusé", async () => {
    await expect(parseVsProposal({ ...base, refSha256: "zz" })).rejects.toThrowError(/refSha256|stagingId/);
  });
  it("consentBasis manquant refusé (clone)", async () => {
    const { consentBasis: _omit, ...rest } = base;
    await expect(parseVsProposal(rest)).rejects.toThrowError(/consentBasis/);
  });
  it("speaker_permission accepté et distinct", async () => {
    const p = await parseVsProposal({ ...base, consentBasis: "speaker_permission" });
    expect(canonicalVsParams(p).consentBasis).toBe("speaker_permission");
  });
  it("consent audio sans paire complète refusé", async () => {
    await expect(parseVsProposal({ ...base, consentStagingId: STAGE })).rejects.toThrowError(/vont ensemble/);
  });
});

describe("parseVsProposal — design.create / revoke", () => {
  it("design avec instruct", async () => {
    const p = await parseVsProposal({ action: "design.create", name: "Douce", instruct: "voix douce et calme", language: "fr" });
    expect(p.action).toBe("design.create");
    expect(canonicalVsParams(p).instruct).toBe("voix douce et calme");
  });
  it("design sans instruct ni recipe refusé", async () => {
    await expect(parseVsProposal({ action: "design.create", name: "X" })).rejects.toThrowError(/instruct/);
  });
  it("revoke exige voiceKey vs-*", async () => {
    const p = await parseVsProposal({ action: "revoke", voiceKey: "vs-e503955b" });
    expect(p.voiceKey).toBe("vs-e503955b");
    await expect(parseVsProposal({ action: "revoke", voiceKey: "nimportequoi" })).rejects.toThrowError(/voiceKey/);
  });
  it("action inconnue refusée", async () => {
    await expect(parseVsProposal({ action: "hack" })).rejects.toThrowError(/action inconnue/);
  });
});
