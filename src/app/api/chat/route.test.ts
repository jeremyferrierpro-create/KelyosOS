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
import { KernelError } from "@/lib/kernel/errors";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/connectors/credentials", () => ({ readCredential: vi.fn() }));
vi.mock("@/lib/connectors/gateway", () => ({ callUpstream: vi.fn() }));

const resolveAuthMock = vi.mocked(resolveAuth);
const credMock = vi.mocked(readCredential);
const upstreamMock = vi.mocked(callUpstream);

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

  it("clé serveur absente → l'ancienne forme `{error}` 400 est préservée pour la chaîne appelante", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: false, missing: "OPENAI_API_KEY" });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("Réglages");
    expect(upstreamMock).not.toHaveBeenCalled();
  });

  it("clé SERVEUR utilisée : readCredential nomme la clé, callUpstream reçoit la valeur — jamais inverses", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: true, value: "sk-serveur-test" });
    upstreamMock.mockResolvedValue({
      ok: true,
      data: { choices: [{ message: { content: "bonjour réel" } }] },
      trace: { durationMs: 10, bytes: 20, correlationId: "c" },
    });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(200);
    // Succès DANS L'ANCIENNE FORME {text} — pas d'enveloppe (contrat § 5).
    expect(await res.json()).toEqual({ text: "bonjour réel" });
    expect(credMock).toHaveBeenCalledWith("OPENAI_API_KEY");
    expect(upstreamMock).toHaveBeenCalledTimes(1);
    const args = upstreamMock.mock.calls[0];
    expect(args[0].id).toBe("llm.openai");
    expect(args[1]).toBe("complete");
    expect(args[3]).toBe("sk-serveur-test"); // la clé passe au 4ᵉ argument de la passerelle, jamais au client
  });

  it("anthropic : le texte est extrait de content[], la forme {text} est conservée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: true, value: "sk-ant-test" });
    upstreamMock.mockResolvedValue({
      ok: true,
      data: { content: [{ text: "Salut" }, { text: " !" }] },
      trace: { durationMs: 5, bytes: 9, correlationId: "c" },
    });
    const res = await POST(req({ provider: "anthropic", system: "s", prompt: "p" }));
    expect(await res.json()).toEqual({ text: "Salut !" });
    expect(credMock).toHaveBeenCalledWith("ANTHROPIC_API_KEY");
  });

  it("panne fournisseur : ancien code préservé (504 timeout, 502 erreur), message sans clé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: true, value: "sk-serveur-test" });
    upstreamMock.mockResolvedValue({ ok: false, reason: "upstream_timeout", timeoutMs: 30000 });
    let res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(504);

    upstreamMock.mockResolvedValue({ ok: false, reason: "upstream_error", upstreamStatus: 429, message: "quota dépassé" });
    res = await POST(req({ provider: "openai", system: "s", prompt: "p" }));
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("sk-serveur-test");
  });

  it("prompt vide refusé AU SEUIL par la route, passerelle jamais atteinte", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth());
    credMock.mockResolvedValue({ ok: true, value: "sk-serveur-test" });
    const res = await POST(req({ provider: "openai", system: "s", prompt: "   " }));
    expect(res.status).toBe(400);
    expect(upstreamMock).not.toHaveBeenCalled();
  });
});
