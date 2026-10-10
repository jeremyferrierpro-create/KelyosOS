// FOUNDATION-09 unit — REAL LOCAL MODEL PROVIDER (OLLAMA) contract plane.
// These tests exercise the REAL provider module (packages/governor/src/providers/
// ollama.ts) through an INJECTED fake transport: they prove the Ollama protocol
// contract (config, discovery states, error taxonomy, normalization, transient
// prompt, read-only boot query) WITHOUT ever touching the network (mission rule 8:
// an injected stub is a contract test, never the runtime default; here even the
// transport is faked so nothing calls Ollama). Real execution against a live
// Ollama backend is covered honestly (BLOCKED) in tests/e2e OLLAMA-REAL.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AIGateway,
  ResourceGovernor,
  OllamaProvider,
  resolveOllamaConfig,
  normalizeOllamaBaseUrl,
  describeOllamaConfig,
  queryLoadedModels,
  OLLAMA_DEFAULT_BASE_URL,
  OLLAMA_DEFAULT_TIMEOUT_MS,
} from "../../packages/governor/dist/index.js";

const CFG = { baseUrl: "http://localhost:11434", timeoutMs: 8000 };

/** A fake transport: routes each request to a responder and records every call
 *  (url + parsed body). It returns a raw OllamaTransportResult shape. */
function fakeTransport(responder) {
  const calls = [];
  const fn = async (url, init, timeoutMs) => {
    const body = init && init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init?.method, body, timeoutMs });
    return responder(url, body);
  };
  return { fn, calls };
}

function baseReq(extra = {}) {
  return {
    tenantId: "t1",
    traceId: "tr1",
    requestId: "req1",
    task: "chat",
    modelId: "lfm2.5-2.6b-q4_k_m",
    priority: "operator-plan",
    timeoutMs: 60000,
    idempotencyKey: "idem1",
    dataClass: "INTERNAL",
    ...extra,
  };
}

describe("FOUNDATION-09 Ollama provider — configuration (ENV only, fail-closed)", () => {
  it("F09-C1. defaults to the fixed loopback endpoint + timeout", () => {
    const cfg = resolveOllamaConfig({});
    assert.equal(cfg.baseUrl, OLLAMA_DEFAULT_BASE_URL);
    assert.equal(cfg.timeoutMs, OLLAMA_DEFAULT_TIMEOUT_MS);
  });

  it("F09-C2. clamps OLLAMA_TIMEOUT_MS into [1000,300000] else default", () => {
    assert.equal(resolveOllamaConfig({ OLLAMA_TIMEOUT_MS: "1500" }).timeoutMs, 1500);
    assert.equal(resolveOllamaConfig({ OLLAMA_TIMEOUT_MS: "99999999" }).timeoutMs, OLLAMA_DEFAULT_TIMEOUT_MS);
    assert.equal(resolveOllamaConfig({ OLLAMA_TIMEOUT_MS: "abc" }).timeoutMs, OLLAMA_DEFAULT_TIMEOUT_MS);
  });

  it("F09-C3. env override accepted for loopback http + remote https; trailing slash stripped", () => {
    assert.equal(resolveOllamaConfig({ OLLAMA_BASE_URL: "http://127.0.0.1:11434/" }).baseUrl, "http://127.0.0.1:11434");
    assert.equal(resolveOllamaConfig({ OLLAMA_BASE_URL: "https://ollama.example.com" }).baseUrl, "https://ollama.example.com");
  });

  it("F09-C4. rejects bad scheme / credentials / insecure remote / invalid URL (fail-closed)", () => {
    assert.throws(() => normalizeOllamaBaseUrl("ftp://localhost:11434"), /OLLAMA_CONFIG_BAD_SCHEME/);
    assert.throws(() => normalizeOllamaBaseUrl("http://user:pass@localhost:11434"), /OLLAMA_CONFIG_CREDENTIALS_FORBIDDEN/);
    assert.throws(() => normalizeOllamaBaseUrl("http://10.0.0.5:11434"), /OLLAMA_CONFIG_INSECURE_REMOTE/);
    assert.throws(() => normalizeOllamaBaseUrl("not-a-url"), /OLLAMA_CONFIG_INVALID_URL/);
  });

  it("F09-C5. describeOllamaConfig is redacted: no scheme slashes, no credentials", () => {
    const desc = describeOllamaConfig({ baseUrl: "http://user:secret@localhost:11434/v1", timeoutMs: 8000 });
    assert.match(desc, /host=localhost/);
    assert.match(desc, /timeoutMs=8000/);
    assert.ok(!desc.includes("//"), "must not leak the raw authority with credentials");
    assert.ok(!desc.includes("secret"), "must never leak credentials");
    assert.ok(!desc.includes("/v1"), "must not leak the path");
  });
});

describe("FOUNDATION-09 Ollama provider — inference contract (injected transport)", () => {
  it("F09-I1. success normalizes text + measured usage; prompt is transient passthrough", async () => {
    const { fn, calls } = fakeTransport((url) =>
      url.endsWith("/api/chat")
        ? { ok: true, status: 200, json: { message: { content: "Bonjour du modele" }, prompt_eval_count: 5, eval_count: 7 } }
        : { ok: true, status: 200, json: {} },
    );
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.infer(baseReq({ prompt: "Calcule 2+2" }));
    assert.equal(res.ok, true);
    assert.equal(res.text, "Bonjour du modele");
    assert.deepEqual(res.usage, { promptTokens: 5, completionTokens: 7, totalTokens: 12 });
    assert.match(res.outputRef, /^ollama:/);
    // The outbound body carried the real prompt (transient), the result does NOT.
    const sent = calls.find((c) => c.url.endsWith("/api/chat"));
    assert.equal(sent.body.messages[0].content, "Calcule 2+2");
    assert.equal(sent.body.stream, false);
    assert.ok(!JSON.stringify(res).includes("Calcule 2+2"), "prompt must never be echoed back");
  });

  it("F09-I2. usage stays null (UNKNOWN) when the backend measured nothing", async () => {
    const { fn } = fakeTransport(() => ({ ok: true, status: 200, json: { message: { content: "ok" } } }));
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.infer(baseReq({ prompt: "salut" }));
    assert.equal(res.ok, true);
    assert.equal(res.usage, null);
  });

  it("F09-I3. a response with no content is PROVIDER_INVALID_RESPONSE (never a fake success)", async () => {
    const { fn } = fakeTransport(() => ({ ok: true, status: 200, json: {} }));
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.infer(baseReq({ prompt: "x" }));
    assert.equal(res.ok, false);
    assert.equal(res.error, "PROVIDER_INVALID_RESPONSE");
  });

  it("F09-I4. structured error taxonomy is preserved end to end", async () => {
    const cases = [
      ["MODEL_NOT_INSTALLED", 404],
      ["PROVIDER_SERVER_ERROR", 500],
      ["PROVIDER_HTTP_ERROR", 400],
      ["PROVIDER_INVALID_JSON", 200],
      ["OLLAMA_TIMEOUT", 0],
      ["OLLAMA_UNAVAILABLE", 0],
    ];
    for (const [code, status] of cases) {
      const { fn } = fakeTransport(() => ({ ok: false, status, error: code }));
      const provider = new OllamaProvider(CFG, fn);
      const res = await provider.infer(baseReq({ prompt: "x" }));
      assert.equal(res.ok, false, `${code} must not be a success`);
      assert.equal(res.error, code);
    }
  });

  it("F09-I5. a benign ping is used only when no prompt was supplied", async () => {
    const { fn, calls } = fakeTransport(() => ({ ok: true, status: 200, json: { response: "pong", eval_count: 1 } }));
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.infer(baseReq({ prompt: "" }));
    assert.equal(res.ok, true);
    assert.equal(res.text, "pong");
    assert.match(calls[0].body.messages[0].content, /\[kelyos-ping:chat\]/);
  });
});

describe("FOUNDATION-09 Ollama provider — discovery states + lifecycle honesty", () => {
  it("F09-D1. discover returns installed names, [] for an unreachable backend", async () => {
    const ok = fakeTransport((url) =>
      url.endsWith("/api/tags") ? { ok: true, status: 200, json: { models: [{ name: "a" }, { model: "b" }] } } : { ok: true, status: 200, json: {} },
    );
    assert.deepEqual(await new OllamaProvider(CFG, ok.fn).discover(), ["a", "b"]);
    const down = fakeTransport(() => ({ ok: false, status: 0, error: "OLLAMA_UNAVAILABLE" }));
    assert.deepEqual(await new OllamaProvider(CFG, down.fn).discover(), []);
  });

  it("F09-D2. status distinguishes present / absent / unavailable", async () => {
    const { fn } = fakeTransport((url) =>
      url.endsWith("/api/tags") ? { ok: true, status: 200, json: { models: [{ name: "llama3.1:8b" }] } } : { ok: true, status: 200, json: {} },
    );
    const provider = new OllamaProvider(CFG, fn);
    assert.equal((await provider.status("llama3.1:8b")).available, true);
    assert.equal((await provider.status("ghost")).available, false);
    const down = fakeTransport(() => ({ ok: false, status: 0, error: "OLLAMA_UNAVAILABLE" }));
    const st = await new OllamaProvider(CFG, down.fn).status("x");
    assert.equal(st.available, false);
    assert.equal(st.reason, "OLLAMA_UNAVAILABLE");
  });

  it("F09-D3. load NEVER pulls: an uninstalled model is refused with no /api/generate call", async () => {
    const { fn, calls } = fakeTransport((url) =>
      url.endsWith("/api/tags") ? { ok: true, status: 200, json: { models: [] } } : { ok: true, status: 200, json: {} },
    );
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.load("not-here");
    assert.equal(res.ok, false);
    assert.equal(res.error, "MODEL_NOT_INSTALLED");
    assert.ok(!calls.some((c) => c.url.endsWith("/api/generate")), "load must not hit generate for an absent model");
  });

  it("F09-D4. load of an installed model keeps it resident via /api/generate keep_alive", async () => {
    const { fn, calls } = fakeTransport((url) => {
      if (url.endsWith("/api/tags")) return { ok: true, status: 200, json: { models: [{ name: "lfm2.5-2.6b-q4_k_m" }] } };
      return { ok: true, status: 200, json: {} };
    });
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.load("lfm2.5-2.6b-q4_k_m");
    assert.equal(res.ok, true);
    assert.equal(res.state, "LOADED");
    const gen = calls.find((c) => c.url.endsWith("/api/generate"));
    assert.equal(gen.body.keep_alive, "5m");
  });

  it("F09-D5. unload expires the resident model (keep_alive 0)", async () => {
    const { fn, calls } = fakeTransport(() => ({ ok: true, status: 200, json: {} }));
    const provider = new OllamaProvider(CFG, fn);
    const res = await provider.unload("m");
    assert.equal(res.ok, true);
    assert.equal(res.state, "RELEASED");
    assert.equal(calls.find((c) => c.url.endsWith("/api/generate")).body.keep_alive, 0);
  });

  it("F09-D6. queryLoadedModels is READ-ONLY (/api/ps): never generate/chat/load", async () => {
    const { fn, calls } = fakeTransport((url) =>
      url.endsWith("/api/ps") ? { ok: true, status: 200, json: { models: [{ name: "resident" }] } } : { ok: false, status: 0, error: "OLLAMA_UNAVAILABLE" },
    );
    const res = await queryLoadedModels(CFG, fn);
    assert.equal(res.reachable, true);
    assert.deepEqual(res.models, ["resident"]);
    assert.ok(calls.every((c) => c.url.endsWith("/api/ps")), "boot query must be read-only");
    const down = fakeTransport(() => ({ ok: false, status: 0, error: "OLLAMA_UNAVAILABLE" }));
    assert.deepEqual(await queryLoadedModels(CFG, down.fn), { reachable: false, models: [] });
  });
});

describe("FOUNDATION-09 gateway frontier — real provider wiring", () => {
  it("F09-G1. default gateway uses the REAL Ollama provider (providerId = 'ollama')", () => {
    const gateway = new AIGateway(new ResourceGovernor());
    assert.equal(gateway.providerId, "ollama");
  });

  it("F09-G2. providerId surfaces the injected provider, never a hardcoded endpoint", () => {
    const stub = { id: "ollama-stub", capabilities: ["chat"], async infer() { return { ok: true, outputRef: "x", text: "hi", usage: null }; } };
    const gateway = new AIGateway(new ResourceGovernor(), stub);
    assert.equal(gateway.providerId, "ollama-stub");
  });
});
