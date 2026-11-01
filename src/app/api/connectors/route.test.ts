/**
 * Feature 025 — T011 : contrat HTTP de la route RÉELLE `/api/connectors`.
 *
 * Ce que ces tests figent, dans l'ordre où la route applique ses gardes :
 *   - sans session → `401` du noyau, passerelle jamais appelée (donc 0 fetch sortant) ;
 *   - la LISTE relève de `connector:read` : `mission:read` ou `company:read` ne donnent
 *     pas à l'inventorier ;
 *   - l'exécution passe par le SERVICE (c'est lui qui tient les gardes kind→portée,
 *     blocked-avant-fetch, bornes) — la route ne réinvente aucun refus ;
 *   - les corps et codes du contrat § 2 : `blocked` → 503 exact, refus de politique → 403
 *     verbatim du noyau avec le MOTIF dans `details.reason`, `url` fourni → 400, erreurs
 *     de sortie → 504/413/502 typés ;
 *   - une entorse d'origine sur POST est refusée AVANT toute résolution de session.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { listConnectors, runConnector } from "@/lib/connectors/service";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/connectors/service", () => ({
  listConnectors: vi.fn(),
  runConnector: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listConnectors);
const runMock = vi.mocked(runConnector);

const TENANT = "11111111-1111-4111-8111-111111111111";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "kelyos-jeremy", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId: "pA", tenantId: TENANT, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(method: string, body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/connectors", {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Mouchard global : AUCUN fetch ne doit partir d'ici sur les chemins de refus. */
let realFetch: typeof fetch;
beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  runMock.mockReset();
  realFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async () => {
    throw new Error("fetch sortant interdit dans ce test");
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("GET /api/connectors — garde de liste (contrat § 1)", () => {
  it("sans session → 401 du noyau, service jamais appelé, 0 fetch sortant", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("les portées des domaines voisins ne donnent pas l'inventaire", async () => {
    for (const scopes of [[SCOPE.missionRead], [SCOPE.companyRead], ["connector:write"]]) {
      resolveAuthMock.mockResolvedValue(makeAuth(scopes));
      const res = await GET(req("GET"));
      expect(res.status, scopes.join("+")).toBe(403);
    }
    expect(listMock).not.toHaveBeenCalled();
  });

  it("avec connector:read → la liste serveur, À LA RACINE dans la forme du contrat § 1", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    listMock.mockResolvedValue({
      connectors: [
        { id: "llm.gemini", kind: "operator", label: "Complétion (Gemini)", state: "blocked", missing: ["GEMINI_API_KEY"], ops: ["models", "complete"] },
        { id: "llm.openai", kind: "product", label: "Assistant (OpenAI)", state: "reserved", ops: ["complete"] },
      ],
      generatedAt: "2026-11-01T12:00:00.000Z",
    });
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    // Contrat § 1 : la liste est rendue à la racine, sans enveloppe noyau.
    const body = (await res.json()) as {
      connectors: { id: string; state: string; missing?: string[] }[];
      generatedAt: string;
    };
    expect(body.connectors[0].state).toBe("blocked");
    expect(body.connectors[0].missing).toEqual(["GEMINI_API_KEY"]);
    expect(body.connectors[1].state).toBe("reserved");
  });
});

describe("POST /api/connectors — corps et codes du contrat § 2", () => {
  it("entorse d'origine → 403 AVANT toute résolution de session (CSRF complémentaire)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    const res = await POST(req("POST", { id: "llm.gemini", op: "models" }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(runMock).not.toHaveBeenCalled();
  });

  it("sans session → 401, passerelle jamais appelée, 0 fetch sortant", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton d'accès requis."));
    const res = await POST(req("POST", { id: "llm.gemini", op: "models" }));
    expect(res.status).toBe(401);
    expect(runMock).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("succès → 200 `{status:'ok', id, op, data, trace}` (contrat § 2.1)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    runMock.mockResolvedValue({
      ok: true,
      data: { models: [] },
      trace: { durationMs: 412, bytes: 18321, correlationId: "corr-x" },
    });
    const res = await POST(req("POST", { id: "llm.gemini", op: "models" }));
    expect(res.status).toBe(200);
    // Contrat § 2.1 : la forme du succès est À LA RACINE (NextResponse brut, pas l'enveloppe).
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "ok", id: "llm.gemini", op: "models" });
    expect(body.trace).toMatchObject({ durationMs: 412, bytes: 18321, correlationId: "corr-x" });
  });

  it("clé absente → 503 `{status:'blocked', missing, retryable:false}`, message qui dit « aucune requête émise » (§ 2.2)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    runMock.mockResolvedValue({ ok: false, reason: "blocked", missing: ["GEMINI_API_KEY"], retryable: false });
    const res = await POST(req("POST", { id: "llm.gemini", op: "models" }));
    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "blocked", id: "llm.gemini", missing: ["GEMINI_API_KEY"], retryable: false });
    expect(String(body.message)).toContain("Aucune requête n'a été émise");
  });

  it("refus de politique → 403 verbatim du noyau, MOTIF nommé dans details.reason (§ 2.3)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    for (const reason of ["connector_unknown", "op_unknown", "mode_mutant", "product_reserved", "forbidden_operator_scope"] as const) {
      runMock.mockResolvedValue({ ok: false, reason });
      const res = await POST(req("POST", { id: "llm.gemini", op: "models" }));
      expect(res.status, reason).toBe(403);
      const body = (await res.json()) as { ok: false; error: { code: string; details?: { reason?: string } } };
      expect(body.error.code, reason).toBe("forbidden");
      expect(body.error.details?.reason, reason).toBe(reason);
    }
  });

  it("`url` fourni dans params → 400 invalid_request, clés nommées sans valeur (§ 2.4, cas 5)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    runMock.mockResolvedValue({ ok: false, reason: "forbidden_keys", keys: ["url"] });
    const res = await POST(req("POST", { id: "search.serpapi", op: "search", params: { q: "ok", url: "https://evil" } }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: false; error: { code: string; details: Record<string, unknown> } };
    expect(body.error.code).toBe("invalid_input");
    expect(body.error.details.code).toBe("invalid_request");
    expect(body.error.details.keys).toEqual(["url"]);
    expect(JSON.stringify(body)).not.toContain("https://evil");
  });

  it("`id`/`op` absents → 400 au seuil, service jamais appelé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    for (const body of [{ op: "models" }, { id: "llm.gemini" }]) {
      const res = await POST(req("POST", body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(runMock).not.toHaveBeenCalled();
  });

  it("erreur du fournisseur → 502 avec upstreamStatus et message assaini (§ 2.5)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    runMock.mockResolvedValue({ ok: false, reason: "upstream_error", upstreamStatus: 429, message: "quota dépassé" });
    const res = await POST(req("POST", { id: "search.serpapi", op: "search", params: { q: "x" } }));
    expect(res.status).toBe(502);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "error", code: "upstream_error", upstreamStatus: 429 });
  });

  it("délai dépassé → 504 avec timeoutMs (§ 2.5, cas 8)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    runMock.mockResolvedValue({ ok: false, reason: "upstream_timeout", timeoutMs: 8000 });
    const res = await POST(req("POST", { id: "search.serpapi", op: "search", params: { q: "x" } }));
    expect(res.status).toBe(504);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "error", code: "upstream_timeout", timeoutMs: 8000 });
  });

  it("réponse trop grande → 413, AUCUN corps partiel (§ 2.5, cas 7)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.connectorRead]));
    runMock.mockResolvedValue({ ok: false, reason: "upstream_too_large", maxBytes: 262144 });
    const res = await POST(req("POST", { id: "search.serpapi", op: "search", params: { q: "x" } }));
    expect(res.status).toBe(413);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: "error", code: "upstream_too_large", maxBytes: 262144 });
    expect(body).not.toHaveProperty("data");
  });

  it("la portée de l'appelant est transmise au service — c'est lui qui tient kind→portée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    runMock.mockResolvedValue({ ok: false, reason: "forbidden_operator_scope" });
    const res = await POST(req("POST", { id: "llm.gemini", op: "models" }));
    expect(res.status).toBe(403);
    expect(runMock).toHaveBeenCalledTimes(1);
    const options = runMock.mock.calls[0]?.[3] as { scopes: string[] };
    expect(options.scopes).toEqual([SCOPE.missionRead]);
  });
});
