import { afterEach, describe, expect, it, vi } from "vitest";
import { transcribeWav } from "./stt-client";
import { KernelError } from "@/lib/kernel/errors";

const WAV = new ArrayBuffer(64);

function stubFetchOk(text = "bonjour") {
  const spy = vi.fn(async () =>
    new Response(JSON.stringify({ text }), { status: 200, headers: { "content-type": "application/json" } }),
  );
  vi.stubGlobal("fetch", spy);
  return spy;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("transcribeWav — backend par défaut VoiceStudio", () => {
  it("poste sur /v1/audio/transcriptions de VoiceStudio (:3900) avec model whisper-1", async () => {
    const spy = stubFetchOk("salut");
    const text = await transcribeWav(WAV);
    expect(text).toBe("salut");
    const [url, init] = spy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:3900/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-1");
    expect(form.get("language")).toBe("fr");
  });

  it("KELYOS_STT_URL remplace le backend (boucle loopback only)", async () => {
    vi.stubEnv("KELYOS_STT_URL", "http://127.0.0.1:8001");
    const spy = stubFetchOk();
    await transcribeWav(WAV);
    expect((spy.mock.calls[0] as unknown as [string])[0]).toBe("http://127.0.0.1:8001/v1/audio/transcriptions");
  });

  it("KELYOS_STT_URL non-loopback refusé (SSRF)", async () => {
    vi.stubEnv("KELYOS_STT_URL", "http://example.com:8001");
    stubFetchOk();
    await expect(transcribeWav(WAV)).rejects.toSatisfy(
      (e) => e instanceof KernelError && /loopback/.test(e.message),
    );
  });

  it("KELYOS_STT_MODEL surcharge le modèle", async () => {
    vi.stubEnv("KELYOS_STT_MODEL", "faster-whisper");
    const spy = stubFetchOk();
    await transcribeWav(WAV);
    const form = (spy.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.get("model")).toBe("faster-whisper");
  });

  it("HTTP non-2xx → KernelError unavailable (pas de repli silencieux)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("err", { status: 503 })));
    await expect(transcribeWav(WAV)).rejects.toSatisfy(
      (e) => e instanceof KernelError && e.code === "unavailable",
    );
  });

  it("réponse sans texte → chaîne vide", async () => {
    stubFetchOk("");
    await expect(transcribeWav(WAV)).resolves.toBe("");
  });
});
