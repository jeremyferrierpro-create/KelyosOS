/**
 * Feature 044 (P068 / C-123) T027 — contrat HTTP de `/api/crm/followups`.
 *
 * Quatre refus sont exigés par la case et sont joués ici : **401** sans session, **403** sans
 * portée, **422** pour une valeur hors liste fermée, **409** pour une clôture double.
 *
 * Le refus qui compte n'est pas le numéro, c'est **ce que la réponse rend** : sur `already_closed`,
 * les faits affichés sont ceux **lus en base** par le dépôt (résultat, jour, auteur), pas ceux que
 * le client envoyait — sinon deux onglets pourraient se renvoyer mutuellement leur propre version.
 *
 * Le test de **non-écritures** est aussi important que celui des écritures : la route ne doit
 * **aucune** prise sur le jour courant (pas d'`asOf`), **aucune** sur la file d'envoi (invariant 4),
 * **aucune** sur l'auteur (invariant 3, `decided_by` vient du principal).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { DELETE, GET, PATCH, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import {
  closeFollowup,
  deleteFollowup,
  listFollowups,
  scheduleFollowup,
  type FollowupRow,
  type FollowupView,
} from "@/lib/crm/followups-store";
import { FollowupError, type FollowupDueState } from "@/lib/crm/followups";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/crm/followups-store", () => ({
  listFollowups: vi.fn(),
  scheduleFollowup: vi.fn(),
  closeFollowup: vi.fn(),
  deleteFollowup: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listFollowups);
const scheduleMock = vi.mocked(scheduleFollowup);
const closeMock = vi.mocked(closeFollowup);
const deleteMock = vi.mocked(deleteFollowup);

const TENANT = "tA";
const DEAL = "11111111-1111-4111-8111-111111111111";
const RELANCE = "22222222-2222-4222-8222-222222222222";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: "pA", tenantId: TENANT, label: "op", kind: "human", scopes },
    session: {
      id: "s1",
      principalId: "pA",
      tenantId: TENANT,
      tokenHash: "h",
      createdAt: now,
      expiresAt: null,
      revokedAt: null,
    },
  };
}

/** Ce que la voie d'écriture rend : la **ligne** lue en base, sans état dérivé. */
function ligne(sur: Partial<FollowupRow> = {}): FollowupRow {
  return {
    id: RELANCE,
    dealId: DEAL,
    channel: "mail",
    dueOn: "2026-02-10",
    templateCode: "relance_devis",
    title: "Relancer le devis 2026-004",
    notes: null,
    completedOn: null,
    result: null,
    decidedBy: null,
    mailOutboxId: null,
    createdAt: "2026-02-01T09:00:00.000Z",
    updatedAt: "2026-02-01T09:00:00.000Z",
    ...sur,
  };
}

/**
 * Ce que la voie de lecture rend : la ligne **plus** l'état que le dépôt a dérivé. La distinction
 * des deux montures est le test : si `dueState` apparaissait sur une écriture, la route aurait
 * fabriqué un état que la base ne stocke pas.
 */
function vue(sur: { dueState: FollowupDueState } & Partial<FollowupRow>): FollowupView {
  return { ...ligne(sur), dueState: sur.dueState };
}

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/crm/followups${search}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const programme = {
  dealId: DEAL,
  channel: "mail",
  dueOn: "2026-02-10",
  templateCode: "relance_devis",
  title: "Relancer le devis 2026-004",
};

beforeEach(() => {
  resolveAuthMock.mockReset();
  listMock.mockReset();
  scheduleMock.mockReset();
  closeMock.mockReset();
  deleteMock.mockReset();
});

describe("GET /api/crm/followups", () => {
  it("REFUS 1 — sans session → 401, et le dépôt n'est pas appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    const res = await GET(req("GET"));
    expect(res.status).toBe(401);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("REFUS 2 — crm:write seul ne suffit pas à lire → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    expect((await GET(req("GET"))).status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("nominal : le tenant de la session en premier, l'état DÉRIVÉ tel que le dépôt l'a rendu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    listMock.mockResolvedValue([
      vue({ dueState: "scheduled" }),
      vue({ dueState: "overdue", id: "33333333-3333-4333-8333-333333333333" }),
    ]);

    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.count).toBe(2);
    expect(json.data.limit).toBe(50);
    expect(json.data.truncated).toBe(false);
    expect(json.data.followups.map((f: { dueState: string }) => f.dueState)).toEqual(["scheduled", "overdue"]);
    expect(listMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("?dealId= non-UUID est refusé avant toute instruction (400)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    expect((await GET(req("GET", "?dealId=pas-un-uuid"))).status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it("openOnly est DIT, pas deviné : une autre valeur que vrai/faux est une faute de frappe (400)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    expect((await GET(req("GET", "?openOnly=oui"))).status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();

    listMock.mockResolvedValue([]);
    await GET(req("GET", "?openOnly=true"));
    expect(listMock.mock.calls[0][1]).toMatchObject({ openOnly: true });
  });

  it("le CLIENT ne fixe pas le jour courant : `asOf` ne voyage pas jusqu'au dépôt", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    listMock.mockResolvedValue([]);
    await GET(req("GET", "?asOf=1999-01-01&today=1999-01-01&limit=5"));
    const options = listMock.mock.calls[0][1] as Record<string, unknown>;
    expect(options).not.toHaveProperty("asOf");
    expect(options).not.toHaveProperty("today");
    expect(options.limit).toBe(5);
  });
});

describe("POST /api/crm/followups — programmer", () => {
  it("cross-site → 403 avant même de résoudre l'identité", async () => {
    const res = await POST(req("POST", "", programme, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("REFUS 2 — sans crm:write → 403, aucune écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    expect((await POST(req("POST", "", programme))).status).toBe(403);
    expect(scheduleMock).not.toHaveBeenCalled();
  });

  it("nominal : tenant et auteur viennent de la session, pas du corps", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead, SCOPE.crmWrite]));
    scheduleMock.mockResolvedValue({ ok: true, followup: ligne() });

    const res = await POST(
      req("POST", "", { ...programme, tenantId: "t-etranger", decidedBy: "quelqu-un-d-autre", completedOn: "2026-02-01" }),
    );
    expect(res.status).toBe(200);
    const [tenantArg, , auteurArg] = scheduleMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(auteurArg).toBe("pA");
    expect((await res.json()).data.followup.dueState).toBeUndefined();
  });

  it("REFUS 3 — canal hors liste fermée → 422 avec le CODE du module dans l'enveloppe", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    scheduleMock.mockImplementation(() => {
      throw new FollowupError("FOLLOWUP_CHANNEL_UNKNOWN", "canal de relance hors liste : mail, tel", {
        champ: "channel",
        recu: "sms",
        contrainte: "crm_followups_channel_chk",
      });
    });

    const res = await POST(req("POST", "", { ...programme, channel: "sms" }));
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("unprocessable");
    expect(json.error.details.code).toBe("FOLLOWUP_CHANNEL_UNKNOWN");
    expect(json.error.details.contrainte).toBe("crm_followups_channel_chk");
    expect(json.error.message).toContain("FOLLOWUP_CHANNEL_UNKNOWN");
  });

  it("résultat hors liste → 422 `FOLLOWUP_RESULT_UNKNOWN` (la valeur n'existe pas, le verbe non plus)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    scheduleMock.mockImplementation(() => {
      throw new FollowupError("FOLLOWUP_RESULT_UNKNOWN", "résultat de relance hors liste", { champ: "result" });
    });
    const res = await POST(req("POST", "", { ...programme, result: "gagne" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.code).toBe("FOLLOWUP_RESULT_UNKNOWN");
  });

  it("jour attendu illisible → 422 `FOLLOWUP_DUE_DATE_INVALID`", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    scheduleMock.mockImplementation(() => {
      throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "le jour attendu est un `AAAA-MM-JJ` réel", {
        champ: "due_on",
        recu: "10/02/2026",
      });
    });
    expect((await POST(req("POST", "", { ...programme, dueOn: "10/02/2026" }))).status).toBe(422);
  });

  it("affaire absente ou voisine → 404, et les deux se ressemblent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    scheduleMock.mockResolvedValue({ ok: false, reason: "not_found" });
    const res = await POST(req("POST", "", programme));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("not_found");
  });

  it("corps non JSON → 400 avant toute écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    const res = await POST(req("POST", "", undefined, { "content-type": "application/json" }));
    expect(res.status).toBe(400);
    expect(scheduleMock).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/crm/followups?id= — clôturer (un seul geste fait foi)", () => {
  it("sans id → 400 ; id non-UUID → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    expect((await PATCH(req("PATCH", "", { result: "answered" }))).status).toBe(400);
    expect((await PATCH(req("PATCH", "?id=pas-un-uuid", { result: "answered" }))).status).toBe(400);
    expect(closeMock).not.toHaveBeenCalled();
  });

  it("REFUS 2 — sans crm:write → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmRead]));
    expect((await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "answered" }))).status).toBe(403);
    expect(closeMock).not.toHaveBeenCalled();
  });

  it("nominal : le quatrième argument est le principal authentifié", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    closeMock.mockResolvedValue({ ok: true, followup: ligne({ result: "answered", completedOn: "2026-02-11" }) });

    const res = await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "answered", decidedBy: "un-nom-du-corps" }));
    expect(res.status).toBe(200);
    expect(closeMock.mock.calls[0][1]).toBe(RELANCE);
    expect(closeMock.mock.calls[0][3]).toBe("pA");
  });

  it("REFUS 4 — clôture double → 409, et la réponse porte les faits LUS EN BASE", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    closeMock.mockResolvedValue({
      ok: false,
      reason: "already_closed",
      result: "no_answer",
      completedOn: "2026-02-12",
      decidedBy: "pB",
    });

    const res = await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "answered" }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.reason).toBe("already_closed");
    // Ce que l'écran affiche est ce que la base dit : le second geste ne gagne pas.
    expect(json.error.details.result).toBe("no_answer");
    expect(json.error.details.completedOn).toBe("2026-02-12");
    expect(json.error.details.decidedBy).toBe("pB");
  });

  it("clôture antérieure au jour attendu → 409 avec l'écart MESURÉ", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    closeMock.mockResolvedValue({
      ok: false,
      reason: "closed_before_due",
      dueOn: "2026-02-18",
      completedOn: "2026-02-11",
      joursAvant: 7,
    });

    const res = await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "answered", completedOn: "2026-02-11" }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.reason).toBe("closed_before_due");
    expect(json.error.details.joursAvant).toBe(7);
  });

  it("relance absente ou voisine → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    closeMock.mockResolvedValue({ ok: false, reason: "not_found" });
    expect((await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "answered" }))).status).toBe(404);
  });

  it("résultat hors liste → 422 nommé depuis le module pur, pas un 500", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    closeMock.mockImplementation(() => {
      throw new FollowupError("FOLLOWUP_RESULT_UNKNOWN", "résultat de relance hors liste", {
        champ: "result",
        recu: "envoye",
        contrainte: "crm_followups_result_chk",
      });
    });
    const res = await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "envoye" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.code).toBe("FOLLOWUP_RESULT_UNKNOWN");
  });

  it("une erreur qui n'est ni du noyau ni du module remonte telle quelle (fail closed)", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    closeMock.mockRejectedValue(new Error("inattendu"));
    const res = await PATCH(req("PATCH", `?id=${RELANCE}`, { result: "answered" }));
    expect(res.status).toBe(500);
  });
});

describe("DELETE /api/crm/followups?id=", () => {
  it("sans id → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    expect((await DELETE(req("DELETE"))).status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("nominal → {deleted}, tenant en premier", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue({ deleted: true });
    const res = await DELETE(req("DELETE", `?id=${RELANCE}`));
    expect(res.status).toBe(200);
    expect((await res.json()).data.deleted).toBe(RELANCE);
    expect(deleteMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("relance close entre-temps → 409 : le geste humain ne s'efface pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "closed_protected", result: "refused" });
    const res = await DELETE(req("DELETE", `?id=${RELANCE}`));
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.result).toBe("refused");
  });

  it("absente ou voisine → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.crmWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "not_found" });
    expect((await DELETE(req("DELETE", `?id=${RELANCE}`))).status).toBe(404);
  });
});

describe("Gardes structurelles de la voie", () => {
  // Les commentaires sont retirés avant de juger : une phrase d'interdiction n'est pas un appel
  // (précédent mesuré 043 T017 et T026).
  const source = readFileSync("src/app/api/crm/followups/route.ts", "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^[\t ]*\/\/.*$/gm, " ");

  it("aucun verbe ne nomme la file d'envoi ni un planificateur (invariants 4 et SC-002)", () => {
    expect(source).not.toMatch(/kernel_mail_outbox/);
    expect(source).not.toMatch(/mailOutboxId\s*[:=]/);
    expect(source).not.toMatch(/setInterval|setTimeout|cron\(/);
    expect(source).not.toMatch(/\bfetch\(/);
  });

  it("quatre verbes gouvernés, deux portées, et `runGuarded` sur chaque voie", () => {
    expect(source).toMatch(/export async function GET/);
    expect(source).toMatch(/export async function POST/);
    expect(source).toMatch(/export async function PATCH/);
    expect(source).toMatch(/export async function DELETE/);
    expect(source.match(/runGuarded\(/g)?.length).toBe(4);
    expect(source.match(/requireScope\(/g)?.length).toBe(4);
    expect(source.match(/SCOPE\.crmRead/g)?.length).toBe(1);
    expect(source.match(/SCOPE\.crmWrite/g)?.length).toBe(3);
    expect(source).toMatch(/assertTrustedOrigin\(req\)/);
    // GET ne change rien : le seul verbe sans garde d'origine.
    expect(source.indexOf("requireScope(auth.principal, SCOPE.crmRead)")).toBeLessThan(
      source.indexOf("assertTrustedOrigin(req)"),
    );
  });
});
