import { describe, expect, it } from "vitest";
import {
  externalVoiceKey,
  parseExternalVoiceKey,
  isExternalVoiceKey,
  VOICE_KEY_RE,
} from "./external-voices";
import { voiceById, resolveVoiceId } from "./voices";

describe("externalVoiceKey — voice_key vs-<profileId>", () => {
  it("clé déterministe et réversible", () => {
    const key = externalVoiceKey("e503955b");
    expect(key).toBe("vs-e503955b");
    expect(parseExternalVoiceKey(key)).toBe("e503955b");
    expect(isExternalVoiceKey(key)).toBe(true);
  });
  it("profils complexes acceptés", () => {
    const key = externalVoiceKey("AbC_123-xyz");
    expect(VOICE_KEY_RE.test(key)).toBe(true);
    expect(parseExternalVoiceKey(key)).toBe("AbC_123-xyz");
  });
  it("malformées refusées", () => {
    for (const bad of ["vs-", "vs-ab", "vs-a b", "vS-x1", "xx-e503955b", "vs-" + "a".repeat(65)]) {
      expect(isExternalVoiceKey(bad)).toBe(false);
      expect(parseExternalVoiceKey(bad)).toBeNull();
    }
  });
});

describe("voices.ts — entrées synthétiques voicestudio", () => {
  it("voiceById conserve une voice_key vs-* valide", () => {
    const v = voiceById("vs-e503955b");
    expect(v).not.toBeNull();
    expect(v?.engine).toBe("voicestudio");
    expect(v?.id).toBe("vs-e503955b");
  });
  it("resolveVoiceId ne retombe PAS sur le défaut pour une vs-*", () => {
    expect(resolveVoiceId("vs-e503955b")).toBe("vs-e503955b");
  });
  it("voiceById refuse les vs-* malformées et les inconnues", () => {
    expect(voiceById("vs-")).toBeNull();
    expect(voiceById("inconnue")).toBeNull();
    expect(voiceById(null)).toBeNull();
  });
  it("le catalogue Piper reste intact", () => {
    expect(voiceById("kelyos")?.engine).toBe("piper");
    expect(resolveVoiceId("zzz")).toBe("kelyos");
  });
});
