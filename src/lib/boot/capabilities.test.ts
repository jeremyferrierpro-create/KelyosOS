import { describe, it, expect } from "vitest";
import { collectClientDiagnostics, probeLatency, CLIENT_CHECK_IDS, CLIENT_LATENCY_ID, type ClientEnv } from "./capabilities";

function env(partial: Partial<ClientEnv> = {}): ClientEnv {
  return { navigator: {}, ...partial };
}

const workingStorage = () => {
  const store = new Map<string, string>();
  return {
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
};

function byId(list: ReturnType<typeof collectClientDiagnostics>, id: string) {
  const d = list.find((x) => x.id === id);
  if (!d) throw new Error(`missing ${id}`);
  return d;
}

describe("collectClientDiagnostics", () => {
  it("retourne les six sondes attendues", () => {
    const list = collectClientDiagnostics(env());
    expect(list.map((x) => x.id).sort()).toEqual([...CLIENT_CHECK_IDS].sort());
  });

  it("webgpu ok seulement si navigator.gpu présent", () => {
    expect(byId(collectClientDiagnostics(env()), "webgpu").status).toBe("unavailable");
    expect(byId(collectClientDiagnostics(env({ navigator: { gpu: {} } })), "webgpu").status).toBe("ok");
  });

  it("voice : ok seulement si capture+synthèse+sidecar (051 : fini le double discours)", () => {
    // Avant 051 : capture+synthèse seules → "ok" pendant que l'orbe disait LOCAL INDISPONIBLE.
    // Désormais la voix LOCALE exige le sidecar sondé joignable.
    expect(byId(collectClientDiagnostics(env({ navigator: { mediaDevices: { enumerateDevices: () => {} }, speechSynthesis: {} }, ttsSidecar: true })), "voice").status).toBe("ok");
    expect(byId(collectClientDiagnostics(env({ navigator: { mediaDevices: { enumerateDevices: () => {} }, speechSynthesis: {} }, ttsSidecar: false })), "voice").status).toBe("warn");
    expect(byId(collectClientDiagnostics(env({ navigator: { mediaDevices: { enumerateDevices: () => {} }, speechSynthesis: {} } })), "voice").status).toBe("warn");
    expect(byId(collectClientDiagnostics(env({ navigator: { mediaDevices: { enumerateDevices: () => {} } } })), "voice").status).toBe("warn");
    expect(byId(collectClientDiagnostics(env()), "voice").status).toBe("unavailable");
  });

  it("051 — probeTtsSidecar : sidecar + inventaire Ollama (vraies valeurs, bouclage)", async () => {
    const { probeTtsSidecar } = await import("./capabilities");
    const ok = await probeTtsSidecar(
      (async (url: string) => {
        if (url.includes(":8765/health")) return { ok: true };
        if (url.includes(":8000/health")) return { ok: true };
        if (url.includes(":11434/api/tags")) return { ok: true, json: async () => ({ models: [{ name: "qwen3:1.7b" }, { name: "qwen3:4b" }] }) };
        return { ok: false };
      }) as never,
    );
    expect(ok.ttsSidecar).toBe(true);
    expect(ok.voiceService).toBe(true);
    expect(ok.ollamaModels).toEqual(["qwen3:1.7b", "qwen3:4b"]);
    const ko = await probeTtsSidecar((async () => { throw new Error("down"); }) as never);
    expect(ko.ttsSidecar).toBe(false);
    expect(ko.voiceService).toBe(false);
    expect(ko.ollamaModels).toEqual([]);
  });

  it("storage : ok si écriture réussit, fail si absente ou qui lance", () => {
    expect(byId(collectClientDiagnostics(env({ storage: workingStorage() })), "storage").status).toBe("ok");
    expect(byId(collectClientDiagnostics(env()), "storage").status).toBe("fail");
    const throwing = { setItem: () => { throw new Error("quota"); }, removeItem: () => {} };
    expect(byId(collectClientDiagnostics(env({ storage: throwing })), "storage").status).toBe("fail");
  });

  it("network : warn seulement si onLine === false explicite", () => {
    expect(byId(collectClientDiagnostics(env({ navigator: { onLine: true } })), "network").status).toBe("ok");
    expect(byId(collectClientDiagnostics(env({ navigator: { onLine: false } })), "network").status).toBe("warn");
    // undefined (non défini) est traité comme en ligne par défaut
    expect(byId(collectClientDiagnostics(env()), "network").status).toBe("ok");
  });

  it("secure : warn seulement si isSecureContext === false explicite", () => {
    expect(byId(collectClientDiagnostics(env({ isSecureContext: true })), "secure").status).toBe("ok");
    expect(byId(collectClientDiagnostics(env({ isSecureContext: false })), "secure").status).toBe("warn");
  });

  it("webgl : ok si hasWebGL vrai", () => {
    expect(byId(collectClientDiagnostics(env({ hasWebGL: true })), "webgl").status).toBe("ok");
    expect(byId(collectClientDiagnostics(env()), "webgl").status).toBe("unavailable");
  });

  it("aucune sonde client n'est bloquante", () => {
    for (const d of collectClientDiagnostics(env())) expect(d.blocking).toBe(false);
  });
});

describe("probeLatency (mesure réseau réelle, deps injectées)", () => {
  it("ok quand le serveur répond et que la latence est sous le seuil", async () => {
    let t = 0;
    const d = await probeLatency({
      fetchImpl: async () => ({ ok: true }),
      now: () => (t += 120), // +120 ms par appel → RTT = 120 ms
    });
    expect(d.id).toBe(CLIENT_LATENCY_ID);
    expect(d.status).toBe("ok");
    expect(d.value).toBe("120 ms");
    expect(d.blocking).toBe(false);
  });

  it("warn au-delà du seuil de confort (800 ms)", async () => {
    let t = 0;
    const d = await probeLatency({ fetchImpl: async () => ({ ok: true }), now: () => (t += 1500) });
    expect(d.status).toBe("warn");
    expect(d.value).toBe("1500 ms");
  });

  it("warn si réponse serveur dégradée (non-ok)", async () => {
    let t = 0;
    const d = await probeLatency({ fetchImpl: async () => ({ ok: false }), now: () => (t += 50) });
    expect(d.status).toBe("warn");
  });

  it("fail si le serveur est injoignable (fetch lève)", async () => {
    const d = await probeLatency({
      fetchImpl: async () => { throw new Error("net::ERR"); },
      now: () => 0,
    });
    expect(d.status).toBe("fail");
  });
});
