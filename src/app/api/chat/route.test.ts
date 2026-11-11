/**
 * Feature 025 — T016 : `chat/route.test.ts` — la rupture D4 est UN FAIT TESTÉ.
 *
 *   - anonyme → `401`, et le mouchard `fetch` compte **zéro** appel sortant ;
 *   - `apiKey` dans le corps → `400`, motif écrit « la clé ne peut pas venir du navigateur »,
 *     passerelle jamais atteinte ;
 *   - clé SERVEUR utilisée : `readCredential` est appelé, le corps sortant de la route ne
 *     porte plus jamais la clé ;
 *   - succès : l'ANCIENNE forme `{text}` est préservée (contrat § 5 — seul le refus s'ajoute).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { readCredential } from "@/lib/connectors/credentials";
import { callUpstream } from "@/lib/connectors/gateway";
import { routeCompletion } from "@/lib/connectors/router";
import { KernelError } from "@/lib/kernel/errors";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/connectors/credentials", () => ({ readCredential: vi.fn() }));
vi.mock("@/lib/connectors/gateway", () => ({ callUpstream: vi.fn() }));
// Le ROUTEUR (#20) est éprouvé dans `src/lib/connectors/router.test.ts` ; ici on l'isole pour que cette route
// se juge sur SES responsabilités : session, refus `apiKey`, forme `{text}` et codes de refus rendus tels quels.
vi.mock("@/lib/connectors/router", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, routeCompletion: vi.fn() };
});
vi.mock("@/lib/connectors/route-deps", () => ({ realRouteDepsResolved: vi.fn(async () => ({})) }));

const resolveAuthMock = vi.mocked(resolveAuth);
const credMock = vi.mocked(readCredential);
const upstreamMock = vi.mocked(callUpstream);
const routeMock = vi.mocked(routeCompletion);

const TENANT = "11111111-1111-4111-8111-111111111111";

function makeAuth(): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "kelyos-jeremy", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes: ["mission:read"] },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Mouchard : le fetch GLOBAL — une sortie pendant un refus est une faute mesurable. */
let realFetch: typeof fetch;
let egressCalls: number;
beforeEach(() => {
  resolveAuthMock.mockReset();
  credMock.mockReset();
  upstreamMock.mockReset();
  routeMock.mockReset();
  // Défaut de banc : le LOCAL répond. Chaque test qui veut autre chose le dit explicitement.
  routeMock.mockResolvedValue({
    ok: true,
    provider: "local",
    model: "qwen3:1.7b",
    text: "bonjour local",
    attempts: [{ provider: "local", model: "qwen3:1.7b", outcome: "ok", status: null, durationMs: 1, detail: null }],
  });
  egressCalls = 0;
  realFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async () => {
    egressCalls += 1;
    throw new Error("fetch sortant interdit dans ce test");
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("POST /api/chat — D4 : la clé ne vient plus du navigateur", () => {
  it("anonyme → 401 du noyau, passerelle jamais appelée, mouchard à ZÉRO", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(401);
    expect(upstreamMock).not.toHaveBeenCalled();
    expect(egressCalls).toBe(0);
  });

  it("`apiKey` dans le corps → 400 au MOTIF ÉCRIT, avant même la clé serveur", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    const res = await POST(req({ provider: "openai", apiKey: "sk-du-navigateur", system: "s", prompt: "p" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: false; error: { code: string; message: string; details?: { reason?: string } } };
    expect(body.error.code).toBe("invalid_input");
    expect(body.error.message).toContain("la clé ne peut pas venir du navigateur");
    expect(body.error.details?.reason).toBe("apiKey_navigateur");
    expect(JSON.stringify(body)).not.toContain("sk-du-navigateur");
    expect(upstreamMock).not.toHaveBeenCalled();
  });

  it("clé serveur absente pour un fournisseur cloud → refus nommé `auth_failed`, avec la marche à suivre", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: false, missing: "OPENAI_API_KEY" });
    routeMock.mockResolvedValue({
      ok: false,
      code: "auth_failed",
      attempts: [],
      message: "Aucun fournisseur cloud n'a de clé serveur, et la politique interdit le local.",
    });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string; code?: string };
    expect(body.error).toContain("Réglages");
    expect(body.code).toBe("auth_failed");
    expect(upstreamMock).not.toHaveBeenCalled();
  });

  it("succès LOCAL : la forme `{text}` est conservée, et `provider`/`model` sont ADDITIFS", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    const res = await POST(req({ system: "s", prompt: "p" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { text: string; provider: string; model: string };
    // Contrat § 5 : `text` reste le champ que la chaîne appelante lit.
    expect(body.text).toBe("bonjour local");
    expect(body.provider).toBe("local");
    expect(body.model).toBe("qwen3:1.7b");
    // Aucun appel sortant : le local a répondu, le cloud n'a pas été sollicité.
    expect(egressCalls).toBe(0);
    expect(upstreamMock).not.toHaveBeenCalled();
  });

  it("sans `provider` dans le corps, la politique est `local_only` : le cloud n'est pas une option", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    await POST(req({ system: "s", prompt: "p" }));
    const options = routeMock.mock.calls[0]![2] as { policy?: string };
    expect(options.policy).toBe("local_only");
  });

  it("avec `provider`, la politique est `local_first` et l'ordre cloud est celui du fournisseur nommé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    await POST(req({ provider: "anthropic", system: "s", prompt: "p" }));
    const options = routeMock.mock.calls[0]![2] as { policy?: string; cloudOrder?: string[] };
    expect(options.policy).toBe("local_first");
    expect(options.cloudOrder).toEqual(["llm.anthropic"]);
  });

  it("une politique inconnue dans le corps n'est PAS interprétée : elle retombe sur `local_only`", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    await POST(req({ provider: "openai", policy: "cloud_first", system: "s", prompt: "p" }));
    const options = routeMock.mock.calls[0]![2] as { policy?: string };
    expect(options.policy).toBe("local_only");
  });

  it("budget cloud épuisé → 429 `budget_exceeded`, code du contrat rendu tel quel", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    routeMock.mockResolvedValue({
      ok: false,
      code: "budget_exceeded",
      attempts: [{ provider: "local", model: "qwen3:1.7b", outcome: "local_unavailable", status: null, durationMs: 1, detail: "x" }],
      message: "Budget cloud épuisé (0 appel(s) restant(s)) : aucun appel sortant supplémentaire.",
    });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(429);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe("budget_exceeded");
    expect(body.error).toContain("Budget cloud épuisé");
  });

  it("local indisponible et cloud interdit → 503 `local_unavailable`, avec la marche à suivre (Ollama)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    routeMock.mockResolvedValue({
      ok: false,
      code: "local_unavailable",
      attempts: [],
      message: "Politique `local_only` : le modèle local n'a pas répondu.",
    });
    const res = await POST(req({ system: "s", prompt: "p" }));
    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; error: string };
    expect(body.code).toBe("local_unavailable");
    expect(body.error).toContain("Ollama");
  });

  it("échec fournisseur classé → 502, message assaini, aucune clé dans le corps rendu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    routeMock.mockResolvedValue({
      ok: false,
      code: "insufficient_quota",
      attempts: [{ provider: "llm.openai", model: "gpt-4o-mini", outcome: "insufficient_quota", status: 429, durationMs: 3, detail: "no credits" }],
      message: "Aucun fournisseur n'a répondu : local=local_unavailable, llm.openai=insufficient_quota.",
    });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(502);
    const corps = JSON.stringify(await res.json());
    expect(corps).toContain("insufficient_quota");
    expect(corps).not.toContain("sk-");
  });

  it("prompt vide refusé AU SEUIL par la route, passerelle jamais atteinte", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: true, value: "sk-serveur-test" });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "   " }));
    expect(res.status).toBe(400);
    expect(upstreamMock).not.toHaveBeenCalled();
  });
});
