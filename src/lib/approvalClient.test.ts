/**
 * Feature 020 (P055) — T017 : contrats du client d'approbation.
 *
 * Trois familles, toutes mesurables :
 *  1. **URL** : les chemins construits correspondent aux dossiers de route RÉELS
 *     (vérifiés sur disque) — une URL inventée serait un 404 poli en échec opaque.
 *  2. **Parsers fail-fermés** : une projection illisible, partielle ou portant une clé
 *     interdite n'est jamais servie à moitié ; `resumed: true` est refusé parce que le
 *     contrat #09 dit que le runtime ne reprend jamais seul.
 *  3. **Enveloppe réseau** : message serveur propagé TEL QUEL (FR-017), aucun en-tête
 *     `Authorization`, `credentials: "same-origin"`, et une décision inconnue refusée
 *     LOCALEMENT avant tout appel réseau.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApprovalError,
  approvalsUrl,
  decisionUrl,
  decideApproval,
  isDecidable,
  listMissionApprovals,
  notDecidableReason,
  parseApprovalList,
  parseApprovalView,
  parseDecisionResult,
  type ApprovalView,
} from "./approvalClient";

const base: ApprovalView = {
  id: "apv_1",
  missionId: "msn_1",
  tool: "file.write",
  risk: "high",
  status: "pending",
  requestedAt: "2026-10-29T10:00:00.000Z",
  decidedAt: null,
  expiresAt: "2026-10-29T10:30:00.000Z",
};

/* ─────────────── 1. URLs : parité avec les routes réellement sur disque ─────────────── */

describe("fabrique d'URL du client d'approbation", () => {
  it("construit exactement les chemins des routes gouvernées existantes", () => {
    const id = "msn_42";
    expect(approvalsUrl(id)).toBe(`/api/missions/${id}/approvals`);
    expect(decisionUrl(id, "apv_7")).toBe(`/api/missions/${id}/approvals/apv_7/decision`);

    const root = process.cwd();
    expect(existsSync(resolve(root, "src/app/api/missions/[id]/approvals/route.ts"))).toBe(true);
    expect(existsSync(resolve(root, "src/app/api/missions/[id]/approvals/[approvalId]/decision/route.ts"))).toBe(true);
  });

  it("encode les identifiants — aucun `../` ni segment injecté", () => {
    expect(approvalsUrl("a/b")).toBe("/api/missions/a%2Fb/approvals");
    // `..` survit à l'encodage (non réservé), mais les `/` deviennent `%2F` : la demande
    // reste **un seul segment** et ne peut donc pas sortir de la route.
    const injected = decisionUrl("m", "../../x");
    expect(injected).toContain("%2F");
    expect(injected.split("/")).toHaveLength(7);
    expect(injected.startsWith("/api/missions/m/approvals/")).toBe(true);
  });
});

/* ─────────────── 2. validation fail-fermée ─────────────── */

describe("parseurs fail-fermés (aucune projection à moitié lisible)", () => {
  it("une vue complète est acceptée et reprojectée sans clé surnuméraire", () => {
    const v = parseApprovalView(base);
    expect(v).toEqual(base);
    expect(Object.keys(v!).sort()).toEqual(Object.keys(base).sort());
  });

  it("chaque champ manquant ou mal typé fait rougir le parseur", () => {
    for (const key of Object.keys(base)) {
      const broken = { ...base, [key]: undefined };
      expect(parseApprovalView(broken), `champ ${key} absent`).toBeNull();
    }
    expect(parseApprovalView({ ...base, risk: "critique" })).toBeNull();
    expect(parseApprovalView({ ...base, status: "approved_by_ai" })).toBeNull();
    expect(parseApprovalView({ ...base, id: "  " })).toBeNull();
    expect(parseApprovalView({ ...base, decidedAt: 1730000000000 })).toBeNull();
    expect(parseApprovalView(null)).toBeNull();
    expect(parseApprovalView("pending")).toBeNull();
    expect(parseApprovalView([])).toBeNull();
  });

  it("`decidedAt: null` est licite, une date ISO aussi", () => {
    expect(parseApprovalView(base)!.decidedAt).toBeNull();
    expect(parseApprovalView({ ...base, status: "approved", decidedAt: base.expiresAt })!.decidedAt).toBe(base.expiresAt);
  });

  it("une matière secrète dans la projection est refusée mécaniquement (clé interdite)", () => {
    expect(parseApprovalView({ ...base, token: "abc" })).toBeNull();
    expect(parseApprovalView({ ...base, Authorization: "Bearer …" })).toBeNull();
    // Identifiants internes : hors liste interdite mais hors vue — ils ne sortent jamais.
    expect(parseApprovalView({ ...base, tenantId: "tnt_1" })).toBeNull();
    expect(parseApprovalView({ ...base, argsHash: "deadbeef" })).not.toBeNull();
    const v = parseApprovalView({ ...base, argsHash: "deadbeef" })!;
    expect(v).not.toHaveProperty("argsHash");
  });

  it("liste : une seule ligne illisible annule TOUTE la liste (fail-fermé)", () => {
    expect(parseApprovalList({ approvals: [base, { ...base, id: "apv_2" }] })).toHaveLength(2);
    expect(parseApprovalList({ approvals: [base, { ...base, risk: "boss" }] })).toBeNull();
    expect(parseApprovalList({ approvals: "toutes" })).toBeNull();
    expect(parseApprovalList({})).toBeNull();
    expect(parseApprovalList({ approvals: [] })).toEqual([]);
  });

  it("`resumed: true` est un contrat violé, pas une information", () => {
    expect(parseDecisionResult({ approval: base, resumed: false })).toEqual({ approval: base, resumed: false });
    expect(parseDecisionResult({ approval: base, resumed: true })).toBeNull();
    expect(parseDecisionResult({ approval: base })).toBeNull();
    expect(parseDecisionResult({ approval: { ...base, status: "x" }, resumed: false })).toBeNull();
  });
});

describe("jugués purs sur une demande", () => {
  const now = "2026-10-29T10:10:00.000Z";

  it("décidable = pending ET non expirée", () => {
    expect(isDecidable(base, now)).toBe(true);
    expect(isDecidable({ ...base, status: "approved" }, now)).toBe(false);
    expect(isDecidable({ ...base, expiresAt: "2026-10-29T10:00:00.000Z" }, now)).toBe(false);
    expect(isDecidable({ ...base, expiresAt: "pas-une-date" }, now)).toBe(false);
  });

  it("le motif de non-décision est exact, sans euphémisme", () => {
    expect(notDecidableReason(base, now)).toBeNull();
    expect(notDecidableReason({ ...base, status: "denied" }, now)).toContain("déjà « denied »");
    expect(notDecidableReason({ ...base, expiresAt: "2026-10-29T10:00:00.000Z" }, now)).toContain("expiré");
  });
});

/* ─────────────── 3. appels réseau (fetch simulée) ─────────────── */

type FetchInit = { method?: string; credentials?: string; headers?: Record<string, string>; body?: string };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

let calls: Array<{ url: string; init: FetchInit | undefined }> = [];

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(impl: (url: string, init?: FetchInit) => Promise<Response> | Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: FetchInit) => {
      calls.push({ url: String(url), init });
      return impl(String(url), init);
    }),
  );
}

describe("listMissionApprovals", () => {
  it("sert les vues validées et interroge le bon chemin, sans en-tête d'autorisation", async () => {
    stubFetch(() => jsonResponse({ ok: true, data: { approvals: [base] }, correlationId: "corr-1" }));
    const rows = await listMissionApprovals("msn_1");
    expect(rows).toEqual([base]);
    expect(calls[0].url).toBe("/api/missions/msn_1/approvals");
    expect(calls[0].init?.credentials).toBe("same-origin");
    expect(calls[0].init?.headers?.Authorization ?? calls[0].init?.headers?.authorization).toBeUndefined();
  });

  it("propage le message serveur TEL QUEL et le code (FR-017)", async () => {
    stubFetch(() =>
      jsonResponse({ ok: false, error: { code: "not_found", message: "Ressource introuvable." }, correlationId: "corr-2" }, 404),
    );
    const err = await listMissionApprovals("msn_x").catch((e) => e);
    expect(err).toBeInstanceOf(ApprovalError);
    expect(err.code).toBe("not_found");
    expect(err.message).toBe("Ressource introuvable.");
    expect(err.status).toBe(404);
    expect(err.correlationId).toBe("corr-2");
  });

  it("401 sans corps exploitable → `unauthorized`, jamais un listing vide", async () => {
    stubFetch(() => jsonResponse({ ok: true, data: { approvals: [] } }, 401));
    await expect(listMissionApprovals("msn_1")).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("réponse non-JSON et réseau coupé sont deux échecs typés distincts", async () => {
    stubFetch(() => new Response("<html>gateway</html>", { status: 502 }));
    await expect(listMissionApprovals("msn_1")).rejects.toMatchObject({ code: "invalid_projection" });

    stubFetch(() => {
      throw new TypeError("failed to fetch");
    });
    await expect(listMissionApprovals("msn_1")).rejects.toMatchObject({ code: "network", status: 0 });
  });

  it("enveloppe ok mais données illisibles → échec, pas une liste partielle", async () => {
    stubFetch(() => jsonResponse({ ok: true, data: { approvals: [{ id: "apv_1" }] } }));
    await expect(listMissionApprovals("msn_1")).rejects.toMatchObject({ code: "invalid_projection" });
  });
});

describe("decideApproval", () => {
  it("une décision hors énumération est refusée AVANT tout appel réseau", async () => {
    stubFetch(() => jsonResponse({ ok: true }));
    await expect(decideApproval("m", "a", "oui" as never)).rejects.toMatchObject({ code: "invalid_decision" });
    expect(calls).toHaveLength(0);
  });

  it("POST {decision} sur l'URL de décision, et attend `resumed: false`", async () => {
    stubFetch(() => jsonResponse({ ok: true, data: { approval: { ...base, status: "approved", decidedAt: base.expiresAt }, resumed: false } }));
    const res = await decideApproval("msn_1", "apv_1", "approve");
    expect(calls[0].url).toBe("/api/missions/msn_1/approvals/apv_1/decision");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(calls[0].init!.body!)).toEqual({ decision: "approve" });
    expect(calls[0].init?.headers).toEqual({ "content-type": "application/json" });
    expect(res.approval.status).toBe("approved");
    expect(res.resumed).toBe(false);
  });

  it("un runtime qui prétend avoir repris est refusé (contrat #09)", async () => {
    stubFetch(() => jsonResponse({ ok: true, data: { approval: base, resumed: true } }));
    await expect(decideApproval("m", "a", "deny")).rejects.toMatchObject({ code: "invalid_projection" });
  });

  it("le motif du refus humain est conservé tel quel à l'écran", async () => {
    stubFetch(() =>
      jsonResponse(
        { ok: false, error: { code: "forbidden", message: "Origine non reconnue — décision refusée." }, correlationId: "c3" },
        403,
      ),
    );
    const err = await decideApproval("m", "a", "approve").catch((e) => e);
    expect(err.message).toBe("Origine non reconnue — décision refusée.");
    expect(err.status).toBe(403);
  });
});
