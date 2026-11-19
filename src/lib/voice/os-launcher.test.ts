import { afterEach, describe, expect, it, vi } from "vitest";
import { decideOsLaunch, executeOsLaunch, proposeOsAppOpen } from "./os-launcher";

const PROPOSAL = {
  missionId: "m1",
  approvalId: "a1",
  intent: "os.app.open",
  summary: "Ouvrir figma sur le poste",
  params: { app: "figma" },
  expiresAt: "2026-11-17T08:00:00Z",
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("os-launcher — chaîne #09 dock (FR-006)", () => {
  it("proposeOsAppOpen envoie intent os.app.open et parse la proposition", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true, data: { proposal: PROPOSAL } }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await proposeOsAppOpen("figma");
    expect(r.ok).toBe(true);
    expect(r.proposal?.approvalId).toBe("a1");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/voice/proposals");
    expect(JSON.parse(String(init.body))).toEqual({ intent: "os.app.open", params: { app: "figma" } });
  });

  it("proposeOsAppOpen propage le refus kernel honnêtement", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(403, { ok: false, error: { message: "portée os:execute requise" } })));
    const r = await proposeOsAppOpen("figma");
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.reason).toContain("os:execute");
  });

  it("decideOsLaunch poste la décision approve sur la route #09", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true, data: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await decideOsLaunch("m1", "a1", "approve");
    expect(r.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/missions/m1/approvals/a1/decision");
    expect(JSON.parse(String(init.body))).toEqual({ decision: "approve" });
  });

  it("executeOsLaunch n'envoie l'approbation qu'après décision (approvalId + intent + params)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true, result: { app: "figma" } }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await executeOsLaunch(PROPOSAL, "dock-os-launchers");
    expect(r.ok).toBe(true);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({
      intent: "os.app.open",
      approvalId: "a1",
      sessionRef: "dock-os-launchers",
    });
  });

  it("executeOsLaunch remonte l'erreur sidecar sans l'inventer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(502, { ok: false, error: { message: "agent OS injoignable" } })));
    const r = await executeOsLaunch(PROPOSAL, "dock-os-launchers");
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.reason).toContain("injoignable");
  });
});
