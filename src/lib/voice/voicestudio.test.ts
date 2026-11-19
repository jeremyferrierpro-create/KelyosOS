import { afterEach, describe, expect, it, vi } from "vitest";
import {
  voicestudioBaseUrl,
  voiceStudioSynthesize,
  VoiceStudioError,
  VOICESTUDIO_MAX_TEXT,
} from "./voicestudio";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("voicestudioBaseUrl — garde loopback", () => {
  it("défaut loopback", () => {
    vi.stubEnv("KELYOS_VOICESTUDIO_URL", "");
    delete process.env.KELYOS_VOICESTUDIO_URL;
    expect(voicestudioBaseUrl()).toBe("http://127.0.0.1:3900");
  });
  it("localhost et [::1] acceptés", () => {
    vi.stubEnv("KELYOS_VOICESTUDIO_URL", "http://localhost:3900");
    expect(voicestudioBaseUrl()).toBe("http://localhost:3900");
    vi.stubEnv("KELYOS_VOICESTUDIO_URL", "http://[::1]:3900");
    expect(voicestudioBaseUrl()).toBe("http://[::1]:3900");
  });
  it("hôte distant refusé (SSRF)", () => {
    vi.stubEnv("KELYOS_VOICESTUDIO_URL", "http://example.com:3900");
    expect(() => voicestudioBaseUrl()).toThrowError(VoiceStudioError);
    try { voicestudioBaseUrl(); } catch (e) { expect((e as VoiceStudioError).kind).toBe("bad-config"); }
  });
  it("https et credentials refusés", () => {
    vi.stubEnv("KELYOS_VOICESTUDIO_URL", "https://127.0.0.1:3900");
    expect(() => voicestudioBaseUrl()).toThrowError(VoiceStudioError);
    vi.stubEnv("KELYOS_VOICESTUDIO_URL", "http://user:pass@127.0.0.1:3900");
    expect(() => voicestudioBaseUrl()).toThrowError(VoiceStudioError);
  });
});

describe("voiceStudioSynthesize — gardes", () => {
  it("texte vide ou trop long → ok:false sans réseau", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    expect((await voiceStudioSynthesize("p1", "   ")).ok).toBe(false);
    expect((await voiceStudioSynthesize("p1", "x".repeat(VOICESTUDIO_MAX_TEXT + 1))).ok).toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
  it("backend injoignable → status unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));
    const r = await voiceStudioSynthesize("p1", "bonjour");
    expect(r).toEqual({ ok: false, status: "unreachable" });
  });
  it("HTTP 500 → status propagé", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("boom", { status: 500 })));
    const r = await voiceStudioSynthesize("p1", "bonjour");
    expect(r.ok).toBe(false);
    expect(r.status).toBe(500);
  });
  it("WAV valide → ok + contenu", async () => {
    const wav = new Uint8Array(100);
    wav.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(wav, { status: 200, headers: { "content-type": "audio/wav" } })));
    const r = await voiceStudioSynthesize("e503955b", "bonjour", { language: "fr", speed: 1 });
    expect(r.ok).toBe(true);
    expect(r.wav?.byteLength).toBe(100);
    const [, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(body.voice).toBe("e503955b");
    expect(body.response_format).toBe("wav");
    expect(body.language).toBe("fr");
  });
  it("réponse non-WAV → refus honnête", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array(200), { status: 200 })));
    const r = await voiceStudioSynthesize("p1", "bonjour");
    expect(r.ok).toBe(false);
  });
});
