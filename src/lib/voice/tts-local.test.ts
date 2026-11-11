import { describe, it, expect } from "vitest";
import { ttsUrl, fixWavHeader } from "./tts-local";

function wavStreaming(size = 4096): ArrayBuffer {
  // En-tête RIFF « streaming » tel que rendu par Speaches : tailles = 0xFFFFFFFF.
  const buf = new ArrayBuffer(44 + size);
  const dv = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); dv.setUint32(4, 0xffffffff, true); str(8, "WAVE");
  str(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, 24000, true); dv.setUint32(28, 48000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, "data"); dv.setUint32(40, 0xffffffff, true);
  return buf;
}

describe("tts-local — client du sidecar (aucun réseau)", () => {
  it("borne l'URL au bouclage", () => {
    expect(ttsUrl().startsWith("http://127.0.0.1")).toBe(true);
  });

  it("texte vide → rien à lire, sans réseau", async () => {
    const { speakLocal, stopLocalAudio } = await import("./tts-local");
    const status = await speakLocal("   ");
    expect(status.ok).toBe(true);
    stopLocalAudio();
  });

  it("fixWavHeader répare les tailles 0xFFFFFFFF du WAV streaming Speaches", () => {
    const src = wavStreaming(4096);
    const out = fixWavHeader(src);
    const dv = new DataView(out);
    expect(dv.getUint32(4, true)).toBe(out.byteLength - 8);
    expect(dv.getUint32(40, true)).toBe(out.byteLength - 44);
  });

  it("fixWavHeader laisse un WAV bien formé inchangé", () => {
    const buf = new ArrayBuffer(50);
    const dv = new DataView(buf);
    const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, "RIFF"); dv.setUint32(4, 42, true); str(8, "WAVE");
    str(12, "fmt "); dv.setUint32(16, 16, true);
    str(36, "data"); dv.setUint32(40, 6, true);
    expect(fixWavHeader(buf)).toBe(buf);
  });

  it("fixWavHeader ignore un buffer non-WAV", () => {
    const buf = new ArrayBuffer(64);
    expect(fixWavHeader(buf)).toBe(buf);
  });
});
