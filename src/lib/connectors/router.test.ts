/**
 * Moteur `#20` — **tests du routeur local-d'abord** (gestes A et B de l'audit des moteurs du 08/11/2026).
 *
 * Ce fichier prouve quatre choses, et chacune est un refus ou une priorité — pas une préférence :
 *  - le **local passe toujours en premier**, et il n'est **jamais** budgété (gratuit, illimité) ;
 *  - `local_only` **n'essaie jamais** le cloud, même quand le local échoue (aucune bascule silencieuse) ;
 *  - le **budget** arrête les appels cloud **avant** qu'ils partent (`budget_exceeded`), et le local continue
 *    de fonctionner quand le budget est à zéro ;
 *  - chaque échec fournisseur est **traduit** en code du contrat à partir du statut et du corps
 *    (`model_unavailable`, `insufficient_quota`, `rate_limited`, `auth_failed`), avec un message **assaini**.
 */
import { describe, expect, it, vi } from "vitest";

import {
  CLOUD_DEFAULT_MODELS,
  CLOUD_PROVIDERS,
  DEFAULT_LOCAL_MODEL,
  ROUTE_POLICIES,
  classifyUpstream,
  createBudgetLedger,
  policyFrom,
  routeCompletion,
  sanitizeUpstreamMessage,
  type RouteDeps,
} from "./router";

/** Dépendances pilotables : chaque test décide qui répond et qui échoue. */
function deps(over: Partial<RouteDeps> & { local?: string | Error; cloud?: Record<string, { status: number; body: string } | string> } = {}) {
  const appels: string[] = [];
  const d: RouteDeps = {
    localGenerate: async () => {
      appels.push("local");
      if (over.local instanceof Error) throw over.local;
      return over.local ?? "réponse locale";
    },
    cloudGenerate: async (provider) => {
      appels.push(provider);
      const res = over.cloud?.[provider];
      if (res === undefined) return { ok: false, status: 404, body: "model_not_found" };
      if (typeof res === "string") return { ok: true, text: res };
      return { ok: false, status: res.status, body: res.body };
    },
    hasCloudKey: () => true,
    now: () => 1_000,
    ...over,
  };
  return { d, appels };
}

describe("geste A — les modèles par défaut sont ceux qui répondent", () => {
  it("déclare six fournisseurs cloud dans un ordre stable, et un modèle par défaut pour chacun", () => {
    expect(CLOUD_PROVIDERS).toHaveLength(6);
    expect(new Set(CLOUD_PROVIDERS).size).toBe(6);
    for (const p of CLOUD_PROVIDERS) expect(CLOUD_DEFAULT_MODELS[p], p).toBeTruthy();
  });

  it("n'utilise PLUS les deux modèles mesurés 404 au fournisseur (gemini-2.0-flash, llama-3.1-8b-instant)", () => {
    const modeles = Object.values(CLOUD_DEFAULT_MODELS);
    expect(modeles).not.toContain("gemini-2.0-flash");
    expect(modeles).not.toContain("llama-3.1-8b-instant");
    // Les remplaçants sont ceux que la liste RÉELLEMENT servie contient (mesuré le 08/11).
    expect(CLOUD_DEFAULT_MODELS["llm.gemini"]).toBe("gemini-2.5-flash-lite");
    expect(CLOUD_DEFAULT_MODELS["llm.groq"]).toBe("openai/gpt-oss-120b");
  });

  it("le modèle local par défaut est celui qu'`ollama list` rend (qwen3:1.7b)", () => {
    expect(DEFAULT_LOCAL_MODEL).toBe("qwen3:1.7b");
  });

  it("trois politiques fermées, et aucune inconnue n'est acceptée", () => {
    expect(ROUTE_POLICIES).toEqual(["local_first", "local_only", "cloud_only"]);
    expect(policyFrom("local_first")).toBe("local_first");
    expect(policyFrom("local_only")).toBe("local_only");
    expect(policyFrom("cloud_first")).toBeNull();
    expect(policyFrom(42)).toBeNull();
  });
});

describe("geste B — le local d'abord, gratuit et illimité", () => {
  it("répond par le LOCAL et n'appelle AUCUN fournisseur cloud", async () => {
    const { d, appels } = deps({ local: "bonjour local" });
    const r = await routeCompletion("salut", d);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.provider).toBe("local");
    expect(r.text).toBe("bonjour local");
    expect(appels).toEqual(["local"]);
  });

  it("le local n'est jamais budgété : budget à ZÉRO et le local répond quand même", async () => {
    const budget = createBudgetLedger({ maxCalls: 0, windowMs: 60_000 });
    const { d } = deps({ local: "local gratuit" });
    const r = await routeCompletion("salut", d, { budget });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.provider).toBe("local");
  });

  it("`local_only` n'essaie JAMAIS le cloud, même quand le local échoue", async () => {
    const { d, appels } = deps({ local: new Error("connexion refusée") });
    const r = await routeCompletion("salut", d, { policy: "local_only" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("local_unavailable");
    expect(appels).toEqual(["local"]);
    expect(r.message).toContain("local_only");
  });

  it("`cloud_only` ne sollicite pas le local", async () => {
    const { d, appels } = deps({ cloud: { "llm.gemini": "réponse cloud" } });
    const r = await routeCompletion("salut", d, { policy: "cloud_only" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.provider).toBe("llm.gemini");
    expect(appels).toEqual(["llm.gemini"]);
  });

  it("une réponse locale VIDE n'est pas un succès : c'est `local_unavailable`, et le repli s'applique", async () => {
    const { d, appels } = deps({ local: "   ", cloud: { "llm.gemini": "réponse cloud" } });
    const r = await routeCompletion("salut", d);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.provider).toBe("llm.gemini");
    expect(appels).toEqual(["local", "llm.gemini"]);
  });
});

describe("geste B — le repli cloud est ordonné, borné et nommé", () => {
  it("local en échec → repli dans l'ORDRE déclaré, et le premier qui répond gagne", async () => {
    const { d, appels } = deps({
      local: new Error("ollama absent"),
      cloud: { "llm.gemini": { status: 404, body: "model_not_found" }, "llm.groq": "réponse groq" },
    });
    const r = await routeCompletion("salut", d);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.provider).toBe("llm.groq");
    expect(appels).toEqual(["local", "llm.gemini", "llm.groq"]);
    expect(r.attempts.map((a) => `${a.provider}:${a.outcome}`)).toEqual([
      "local:local_unavailable",
      "llm.gemini:model_unavailable",
      "llm.groq:ok",
    ]);
  });

  it("un fournisseur SANS clé serveur est sauté, jamais sollicité", async () => {
    const { d, appels } = deps({ local: new Error("x"), cloud: { "llm.groq": "groq" } });
    const avecCle = { ...d, hasCloudKey: (p: string) => p === "llm.groq" };
    const r = await routeCompletion("salut", avecCle);
    expect(r.ok).toBe(true);
    expect(appels).toEqual(["local", "llm.groq"]);
  });

  it("tous les fournisseurs en échec → le DERNIER code est rendu, et toutes les tentatives sont nommées", async () => {
    const { d } = deps({
      local: new Error("x"),
      cloud: {
        "llm.gemini": { status: 404, body: "model_not_found" },
        "llm.groq": { status: 429, body: "rate limit" },
        "llm.openrouter": { status: 402, body: "no credits" },
        "llm.openai": { status: 429, body: "insufficient_quota" },
        "llm.anthropic": { status: 400, body: "credit balance is too low" },
        "llm.xai": { status: 400, body: "Incorrect API key provided" },
      },
    });
    const r = await routeCompletion("salut", d);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.attempts).toHaveLength(7); // 1 local + 6 cloud
    expect(r.attempts.map((a) => a.outcome)).toEqual([
      "local_unavailable",
      "model_unavailable",
      "rate_limited",
      "insufficient_quota",
      "insufficient_quota",
      "insufficient_quota",
      "auth_failed",
    ]);
    expect(r.message).toContain("llm.xai=auth_failed");
  });

  it("BUDGET : le cloud s'arrête AVANT l'appel quand le plafond est atteint", async () => {
    const budget = createBudgetLedger({ maxCalls: 1, windowMs: 60_000 });
    const { d, appels } = deps({
      local: new Error("x"),
      cloud: { "llm.gemini": { status: 429, body: "rate" }, "llm.groq": "jamais atteint" },
    });
    const r = await routeCompletion("salut", d, { budget });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("budget_exceeded");
    // Un seul appel cloud a été fait ; le second n'est PAS parti.
    expect(appels).toEqual(["local", "llm.gemini"]);
    expect(r.message).toContain("Budget cloud épuisé");
  });

  it("le budget se recompte après la fenêtre (horloge injectée)", async () => {
    let t = 0;
    const budget = createBudgetLedger({ maxCalls: 1, windowMs: 1_000 });
    const d: RouteDeps = {
      localGenerate: async () => {
        throw new Error("x");
      },
      cloudGenerate: async () => ({ ok: true, text: "ok" }),
      hasCloudKey: () => true,
      now: () => t,
    };
    const r1 = await routeCompletion("a", d, { budget });
    expect(r1.ok).toBe(true);
    expect(budget.remaining(0)).toBe(0);
    t = 2_000; // fenêtre dépassée
    expect(budget.remaining(t)).toBe(1);
    const r2 = await routeCompletion("b", d, { budget });
    expect(r2.ok).toBe(true);
  });

  it("aucune clé cloud du tout → refus nommé, et le local est quand même tenté d'abord", async () => {
    const { d } = deps({ local: new Error("x") });
    const sansCle = { ...d, hasCloudKey: () => false };
    const r = await routeCompletion("salut", sansCle);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("local_unavailable");
    expect(r.message).toContain("aucun fournisseur cloud n'a de clé");
  });

  it("un prompt vide ne fait AUCUN appel", async () => {
    const { d, appels } = deps();
    const r = await routeCompletion("   ", d);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("policy_refused");
    expect(appels).toEqual([]);
  });
});

describe("geste B — traduction des échecs fournisseur (statut + corps, jamais un pari)", () => {
  it.each([
    [401, "", "auth_failed"],
    [403, "", "auth_failed"],
    [402, "", "insufficient_quota"],
    [429, "you have no credits remaining", "insufficient_quota"],
    [429, "rate limit exceeded", "rate_limited"],
    [404, "model_not_found", "model_unavailable"],
    [400, "model is no longer available", "model_unavailable"],
    [400, "credit balance is too low", "insufficient_quota"],
    [400, "Incorrect API key provided", "auth_failed"],
    [504, "", "upstream_timeout"],
    [500, "", "upstream_error"],
  ] as const)("statut %s + corps « %s » → %s", (status, body, attendu) => {
    expect(classifyUpstream(status, body)).toBe(attendu);
  });

  it("assainit un message fournisseur : ni URL, ni clé, ni multi-ligne", () => {
    const brut = "Error: key sk-abc123456789 invalid at https://api.openai.com/v1\nplus de détail";
    const propre = sanitizeUpstreamMessage(brut);
    expect(propre).not.toContain("https://");
    expect(propre).not.toContain("sk-abc123456789");
    expect(propre).not.toContain("\n");
    expect(propre).toContain("[URL]");
    expect(propre).toContain("[CLÉ]");
  });

  it("un message assaini est BORNÉ (jamais un corps entier recopié)", () => {
    expect(sanitizeUpstreamMessage("x".repeat(5_000)).length).toBeLessThanOrEqual(220);
  });

  it("une exception de transport est un `upstream_error` nommé, jamais un crash", async () => {
    const { d } = deps({ local: new Error("x") });
    const casse: RouteDeps = {
      ...d,
      cloudGenerate: vi.fn(async () => {
        throw new Error("ECONNRESET");
      }),
    };
    const r = await routeCompletion("salut", casse);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("upstream_error");
    expect(r.attempts.at(-1)?.detail).toContain("ECONNRESET");
  });
});
