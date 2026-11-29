/**
 * specs/070 T014 — contrat HTTP des routes `/api/voice/briefings*`.
 * `resolveAuth` mocké (AuthContext injecté) ; gardes `requireScope`,
 * `assertTrustedOrigin`, zod et la logique dedup→409 RÉELS. Le service
 * briefing est mocké (ses tests propres vivent dans src/lib/briefing/).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { GET as listGET, POST } from "./route";
import { GET as todayGET } from "./today/route";
import { GET as detailGET } from "./[id]/route";
import { GET as pdfGET } from "./[id]/pdf/route";
import { resolveAuth } from "@/lib/kernel/auth";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));

const svc = vi.hoisted(() => ({
  generateBriefing: vi.fn(),
  listBriefingHistory: vi.fn(),
  briefingOfTheDay: vi.fn(),
  readBriefing: vi.fn(),
  isPastCutoff: vi.fn(),
  eveningCutoff: vi.fn(),
  composeOnTheFly: vi.fn(),
}));
vi.mock("@/lib/briefing/service", () => svc);
vi.mock("@/lib/briefing/pdf", () => ({ renderBriefingPdf: vi.fn(async () => Buffer.from("%PDF-1.4 fake")) }));

const resolveAuthMock = vi.mocked(resolveAuth);

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "t1", slug: "atelier", name: "Atelier", isDemo: false, createdAt: now },
    principal: { id: "p1", tenantId: "t1", label: "operateur", kind: "human", scopes },
    session: { id: "s1", principalId: "p1", tenantId: "t1", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function req(method: string, url: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3777${url}`, {
    method,
    headers: { host: "localhost", origin: "http://localhost:3777", "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const ID = "123e4567-e89b-42d3-a456-426614174000";
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceRead, SCOPE.voiceWrite]));
  svc.listBriefingHistory.mockResolvedValue([]);
  svc.briefingOfTheDay.mockResolvedValue(null);
  svc.readBriefing.mockResolvedValue(null);
  svc.isPastCutoff.mockResolvedValue(false);
  svc.generateBriefing.mockResolvedValue({ record: { id: ID, status: "ready", spoken: "Bonjour.", kind: "briefing" }, existing: false });
});

describe("GET /api/voice/briefings (historique)", () => {
  it("sans session → 401, service non appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized("Jeton requis."));
    const res = await listGET(req("GET", "/api/voice/briefings"));
    expect(res.status).toBe(401);
    expect(svc.listBriefingHistory).not.toHaveBeenCalled();
  });

  it("sans voice:read → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.missionRead]));
    const res = await listGET(req("GET", "/api/voice/briefings"));
    expect(res.status).toBe(403);
  });

  it("avec scope → historique borné retourné", async () => {
    svc.listBriefingHistory.mockResolvedValue([{ id: ID, kind: "briefing", localDate: "2026-02-01" }]);
    const res = await listGET(req("GET", "/api/voice/briefings?kind=briefing"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.briefings).toHaveLength(1);
    expect(svc.listBriefingHistory).toHaveBeenCalledWith(
      { tenantId: "t1", principalId: "p1" },
      expect.objectContaining({ kind: "briefing" }),
    );
  });
});

describe("POST /api/voice/briefings (génération)", () => {
  it("auto existant → 409 avec data.existing, jamais de doublon", async () => {
    svc.generateBriefing.mockResolvedValue({ record: { id: ID, status: "ready" }, existing: true });
    const res = await POST(req("POST", "/api/voice/briefings", { kind: "briefing" }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.details?.existing).toBe(ID);
    expect(svc.generateBriefing).toHaveBeenCalledWith(
      { tenantId: "t1", principalId: "p1" }, "briefing", { trigger: "auto" },
    );
  });

  it("force:true → trigger manual, 200", async () => {
    const res = await POST(req("POST", "/api/voice/briefings", { kind: "debriefing", force: true }));
    expect(res.status).toBe(200);
    expect(svc.generateBriefing).toHaveBeenCalledWith(
      { tenantId: "t1", principalId: "p1" }, "debriefing", { trigger: "manual" },
    );
  });

  it("kind invalide → 400/422, service non appelé", async () => {
    const res = await POST(req("POST", "/api/voice/briefings", { kind: "nope" }));
    expect([400, 422]).toContain(res.status);
    expect(svc.generateBriefing).not.toHaveBeenCalled();
  });

  it("trigger routine injecté par le client → rejeté (strict schema)", async () => {
    const res = await POST(req("POST", "/api/voice/briefings", { kind: "briefing", trigger: "routine" }));
    expect([400, 422]).toContain(res.status);
    expect(svc.generateBriefing).not.toHaveBeenCalled();
  });

  it("sans voice:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.voiceRead]));
    const res = await POST(req("POST", "/api/voice/briefings", { kind: "briefing" }));
    expect(res.status).toBe(403);
  });
});

describe("GET /api/voice/briefings/today", () => {
  it("renvoie briefing + pastCutoff", async () => {
    svc.briefingOfTheDay.mockResolvedValue({ id: ID, spoken: "Bonjour." });
    svc.isPastCutoff.mockResolvedValue(true);
    const res = await todayGET(req("GET", "/api/voice/briefings/today?kind=briefing"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.briefing.id).toBe(ID);
    expect(body.data.pastCutoff).toBe(true);
  });
});

describe("GET /api/voice/briefings/[id] et /pdf", () => {
  it("[id] inconnu → 404 (pas de fuite cross-tenant)", async () => {
    const res = await detailGET(req("GET", `/api/voice/briefings/${ID}`), params(ID));
    expect(res.status).toBe(404);
  });

  it("[id] trouvé → détail complet", async () => {
    svc.readBriefing.mockResolvedValue({ id: ID, spoken: "Bonjour.", sections: [], sources: [] });
    const res = await detailGET(req("GET", `/api/voice/briefings/${ID}`), params(ID));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.briefing.id).toBe(ID);
  });

  it("pdf → application/pdf + filename daté", async () => {
    svc.readBriefing.mockResolvedValue({ id: ID, kind: "briefing", localDate: "2026-02-01", status: "ready", spoken: "x", sections: [], sources: [] });
    const res = await pdfGET(req("GET", `/api/voice/briefings/${ID}/pdf`), params(ID));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("briefing-2026-02-01.pdf");
  });

  it("pdf sur briefing non ready → 422", async () => {
    svc.readBriefing.mockResolvedValue({ id: ID, kind: "briefing", localDate: "2026-02-01", status: "failed", spoken: "", sections: [], sources: [] });
    const res = await pdfGET(req("GET", `/api/voice/briefings/${ID}/pdf`), params(ID));
    expect(res.status).toBe(422);
  });
});
