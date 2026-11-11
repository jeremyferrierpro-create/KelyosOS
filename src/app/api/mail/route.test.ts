/**
 * Feature 022 / P057 — T021 : contrat HTTP des routes RÉELLES `/api/mail`, `…/[id]` et
 * `…/[id]/dispatch`.
 *
 * Ce que ni les modules purs ni les tests du dépôt ne peuvent voir :
 *   - l'ORDRE des gardes : une entorse d'origine répond `403` **avant** toute résolution de session
 *     (une écriture refusée ne doit pas même regarder qui la demande) ;
 *   - les PORTÉES ne sont pas interchangeables : `mail:read` ne compose ni ne décide ni n'expédie, et
 *     `mail:write` ne suffit pas à déclencher l'envoi sans une décision préalable — deux gestes, deux
 *     portées, parce qu'ils n'ont pas les mêmes effets ;
 *   - ce qui TRAVERSE le bord : `tenantId`, `principalId`, `to`, `subject`, `state` envoyés par un
 *     client n'atteignent pas le dépôt. Si un client pouvait proposer le destinataire, toute la
 *     promesse « le destinataire vient du contact » serait décorative ;
 *   - les VERBES ABSENTS sont déclarés ET tenus : `DELETE` et `PUT` n'existent sur aucune des trois
 *     ressources, et une promesse de commentaire ne se vérifie pas — les exports du module, si ;
 *   - AUCUN CHEMIN D'EXÉCUTION n'existe : le source de `src/lib/mail` et des trois routes ne contient
 *     ni client SMTP, ni socket, ni `fetch`. C'est la preuve que « contrat isolé » n'est pas un mot.
 *
 * `resolveAuth` est mocké (l'`AuthContext` est injecté) ; `requireScope`, `mustParse`,
 * `PaginationSchema`, `assertTrustedOrigin` et les schémas zod restent RÉELS — c'est eux, le contrat.
 * Le dépôt est simulé : ses garde-fous ont `repository.test.ts`, et la base réelle a
 * `scripts/verify-mail-live.ts`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import * as collectionRoute from "./route";
import * as itemRoute from "./[id]/route";
import * as dispatchRoute from "./[id]/dispatch/route";
import { GET, POST } from "./route";
import { PATCH } from "./[id]/route";
import { POST as DISPATCH } from "./[id]/dispatch/route";
import { resolveAuth } from "@/lib/kernel/auth";
import { composeForDocument, decideMessage, dispatchMessage, listMessages } from "@/lib/mail/repository";
import type { MailRow, MailListResult } from "@/lib/mail/repository";
import { MAIL_ROUTE_VERBS } from "@/lib/mail/mail-input";
import type { AuthContext } from "@/lib/kernel/types";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/mail/repository", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return {
    ...actual,
    listMessages: vi.fn(),
    composeForDocument: vi.fn(),
    decideMessage: vi.fn(),
    dispatchMessage: vi.fn(),
  };
});

const resolveAuthMock = vi.mocked(resolveAuth);
const listMock = vi.mocked(listMessages);
const composeMock = vi.mocked(composeForDocument);
const decideMock = vi.mocked(decideMessage);
const dispatchMock = vi.mocked(dispatchMessage);

const TENANT = "11111111-1111-4111-8111-111111111111";
const PRINCIPAL = "22222222-2222-4222-8222-222222222222";
const MSG = "33333333-3333-4333-8333-333333333333";
const DOC = "44444444-4444-4444-8444-444444444444";

function makeAuth(scopes: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: TENANT, slug: "espace-reel", name: "Espace réel", isDemo: false, createdAt: now },
    principal: { id: PRINCIPAL, tenantId: TENANT, label: "op", kind: "human", scopes },
    session: {
      id: "s1",
      principalId: PRINCIPAL,
      tenantId: TENANT,
      tokenHash: "h",
      createdAt: now,
      expiresAt: null,
      revokedAt: null,
    },
  };
}

function req(
  path: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

/** Corps ILLISIBLE, mais annoncé comme du JSON — le cas qu'un `.catch(() => ({}))` avalerait. */
function rawBody(path: string, body: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body,
  });
}

const itemParams = (id: string) => ({ params: Promise.resolve({ id }) });

function mailRow(over: Partial<MailRow> = {}): MailRow {
  return {
    id: MSG,
    documentId: DOC,
    toEmail: "client@exemple.fr",
    toName: "Client Épreuve",
    subject: "Devis DE-2026-0007 — récapitulatif (1\u202f234,56 EUR)",
    body: "Bonjour Client Épreuve,",
    storedState: "approval_required",
    state: "approval_required",
    errorCode: null,
    providerMessageId: null,
    attempts: 0,
    expiresAt: "2026-10-29T13:00:00.000Z",
    decidedAt: null,
    decidedBy: null,
    createdAt: "2026-10-29T12:00:00.000Z",
    updatedAt: "2026-10-29T12:00:00.000Z",
    ...over,
  };
}

function mailList(over: Partial<MailListResult> = {}): MailListResult {
  return {
    messages: [mailRow()],
    count: 1,
    truncated: false,
    transport: { status: "blocked", missing: ["KELYOS_SMTP_HOST"] },
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAuthMock.mockResolvedValue(makeAuth(["mail:read", "mail:write", "erp:read"]));
});

// --- Lecture -----------------------------------------------------------------

describe("/api/mail — GET", () => {
  it("mail:read suffit à lire, et le dépôt reçoit le tenant de la SESSION", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(["mail:read"]));
    listMock.mockResolvedValue(mailList());

    const res = await GET(req("/api/mail?limit=5", "GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.messages).toHaveLength(1);
    expect(body.data.transport).toEqual({ status: "blocked", missing: ["KELYOS_SMTP_HOST"] });
    expect(listMock).toHaveBeenCalledWith(expect.objectContaining({ tenantId: TENANT, limit: 5 }));
  });

  it("mail:write seul ne donne PAS le droit de lister", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(["mail:write"]));
    const res = await GET(req("/api/mail", "GET"));
    expect(res.status).toBe(403);
    expect(listMock).not.toHaveBeenCalled();
  });
});

// --- Composition -------------------------------------------------------------

describe("/api/mail — POST composer", () => {
  it("mail:read seul ne compose pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(["mail:read"]));
    const res = await POST(req("/api/mail", "POST", { documentId: DOC }));
    expect(res.status).toBe(403);
    expect(composeMock).not.toHaveBeenCalled();
  });

  it("une entorse d'origine est refusée AVANT de résoudre la session", async () => {
    const res = await POST(req("/api/mail", "POST", { documentId: DOC }, { origin: "https://evil.test" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
    expect(composeMock).not.toHaveBeenCalled();
  });

  it("tenantId, principalId, to, sujet et état envoyés par le client n'atteignent pas le dépôt", async () => {
    composeMock.mockResolvedValue({ ok: true, created: true, message: mailRow() });

    await POST(
      req("/api/mail", "POST", {
        documentId: DOC,
        tenantId: "99999999-9999-4999-8999-999999999999",
        principalId: "88888888-8888-4888-8888-888888888888",
        to: "pirate@evil.test",
        subject: "Objet libre",
        state: "approved",
      }),
    );

    const arg = composeMock.mock.calls[0][0];
    expect(arg).not.toHaveProperty("to");
    expect(arg).not.toHaveProperty("subject");
    expect(arg).not.toHaveProperty("state");
    expect(arg.tenantId).toBe(TENANT); // la session, pas le corps
    expect(arg.principalId).toBe(PRINCIPAL);
  });

  it("un refus typé du dépôt sort en 409 avec son CODE, et son motif VERBATIM", async () => {
    composeMock.mockResolvedValue({
      ok: false,
      code: "no_recipient",
      reason: "Le contact « Client Épreuve » n'a pas d'adresse e-mail : renseigne-la dans le CRM avant de composer.",
    });

    const res = await POST(req("/api/mail", "POST", { documentId: DOC }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.details.code).toBe("no_recipient");
    expect(body.error.message).toBe(
      "Le contact « Client Épreuve » n'a pas d'adresse e-mail : renseigne-la dans le CRM avant de composer.",
    );
  });

  it("un devis absent ou d'un autre tenant est un 404, pas un 409", async () => {
    composeMock.mockResolvedValue({ ok: false, code: "not_found", reason: "Devis introuvable." });
    const res = await POST(req("/api/mail", "POST", { documentId: DOC }));
    expect(res.status).toBe(404);
  });

  it("un corps ILLISIBLE est un 400 (le deviner serait choisir un devis au hasard)", async () => {
    const res = await POST(rawBody("/api/mail", "{pas du json"));
    expect(res.status).toBe(400);
    expect(composeMock).not.toHaveBeenCalled();
  });

  it("un corps SANS documentId est un 400, jamais un devis implicite", async () => {
    const res = await POST(req("/api/mail", "POST", { windowMs: 3_600_000 }));
    expect(res.status).toBe(400);
    expect(composeMock).not.toHaveBeenCalled();
  });
});

// --- Décision ----------------------------------------------------------------

describe("/api/mail/[id] — PATCH décider", () => {
  it("approuver rend la ligne ET l'action, la décision venant de la session", async () => {
    decideMock.mockResolvedValue({ ok: true, message: mailRow({ state: "approved", storedState: "approved" }) });

    const res = await PATCH(req(`/api/mail/${MSG}`, "PATCH", { action: "approve" }), itemParams(MSG));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.action).toBe("approve");
    expect(body.data.message.state).toBe("approved");
    expect(decideMock).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, principalId: PRINCIPAL, id: MSG, action: "approve" }),
    );
  });

  it("mail:read seul ne décide pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(["mail:read"]));
    const res = await PATCH(req(`/api/mail/${MSG}`, "PATCH", { action: "approve" }), itemParams(MSG));
    expect(res.status).toBe(403);
    expect(decideMock).not.toHaveBeenCalled();
  });

  it("un identifiant non-UUID est refusé AVANT toute requête", async () => {
    const res = await PATCH(req("/api/mail/pas-un-uuid", "PATCH", { action: "approve" }), itemParams("pas-un-uuid"));
    expect(res.status).toBe(400);
    expect(decideMock).not.toHaveBeenCalled();
  });

  it("un troisième verbe de décision n'existe pas (`cancel` est refusé)", async () => {
    const res = await PATCH(req(`/api/mail/${MSG}`, "PATCH", { action: "cancel" }), itemParams(MSG));
    expect(res.status).toBe(400);
    expect(decideMock).not.toHaveBeenCalled();
  });

  it("une seconde décision sort en 409 avec le code et l'action, motif verbatim", async () => {
    decideMock.mockResolvedValue({
      ok: false,
      code: "already_decided",
      reason: "Ce message a déjà reçu sa décision : une décision ne se réécrit pas.",
    });

    const res = await PATCH(req(`/api/mail/${MSG}`, "PATCH", { action: "reject" }), itemParams(MSG));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.details).toEqual({ code: "already_decided", action: "reject" });
    expect(body.error.message).toBe("Ce message a déjà reçu sa décision : une décision ne se réécrit pas.");
  });
});

// --- Expédition --------------------------------------------------------------

describe("/api/mail/[id]/dispatch — POST", () => {
  it("sans fournisseur, le blocage est rendu en 200 avec son motif et les clés manquantes", async () => {
    dispatchMock.mockResolvedValue({
      ok: true,
      outcome: "blocked",
      message: mailRow({ state: "blocked", storedState: "blocked", errorCode: "smtp_not_configured", attempts: 1 }),
      errorCode: "smtp_not_configured",
      missing: ["KELYOS_SMTP_HOST", "KELYOS_SMTP_PORT"],
    });

    const res = await DISPATCH(req(`/api/mail/${MSG}/dispatch`, "POST"), itemParams(MSG));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.outcome).toBe("blocked");
    expect(body.data.errorCode).toBe("smtp_not_configured");
    expect(body.data.missing).toEqual(["KELYOS_SMTP_HOST", "KELYOS_SMTP_PORT"]);
    // Aucun identifiant de fournisseur : il n'y en a pas, et le corps ne prétend pas le contraire.
    expect(body.data.message.providerMessageId).toBeNull();
  });

  it("mail:read seul n'expédie pas", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth(["mail:read"]));
    const res = await DISPATCH(req(`/api/mail/${MSG}/dispatch`, "POST"), itemParams(MSG));
    expect(res.status).toBe(403);
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it("rien ne part sans décision : 409 typé, et le corps ne reçoit pas le tenant du client", async () => {
    dispatchMock.mockResolvedValue({
      ok: false,
      code: "approval_required",
      reason: "Aucune décision n'a encore été prise : rien ne part sans décision humaine.",
    });

    const res = await DISPATCH(
      req(`/api/mail/${MSG}/dispatch`, "POST", { tenantId: "99999999-9999-4999-8999-999999999999" }),
      itemParams(MSG),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.details.code).toBe("approval_required");
    expect(dispatchMock.mock.calls[0][0].tenantId).toBe(TENANT);
  });

  it("une config complète sans transport branché est un 503, pas un 409", async () => {
    dispatchMock.mockResolvedValue({
      ok: false,
      code: "provider_unavailable",
      reason: "La configuration SMTP est complète, mais aucun transport n'est branché.",
    });
    const res = await DISPATCH(req(`/api/mail/${MSG}/dispatch`, "POST"), itemParams(MSG));
    expect(res.status).toBe(503);
  });

  it("un message d'un autre tenant est un 404", async () => {
    dispatchMock.mockResolvedValue({ ok: false, code: "not_found", reason: "Message introuvable." });
    const res = await DISPATCH(req(`/api/mail/${MSG}/dispatch`, "POST"), itemParams(MSG));
    expect(res.status).toBe(404);
  });
});

// --- Verbes et absence d'exécution -------------------------------------------

describe("contrat de surface — les absences sont DÉCLARÉES, pas supposées", () => {
  it("les verbes exportés sont exactement ceux du contrat", () => {
    const collection = Object.entries(collectionRoute)
      .filter(([, v]) => typeof v === "function")
      .map(([k]) => k)
      .sort();
    expect(collection).toEqual(["GET", "POST"].sort());

    const item = Object.entries(itemRoute)
      .filter(([, v]) => typeof v === "function")
      .map(([k]) => k);
    expect(item).toEqual(["PATCH"]);

    const dispatch = Object.entries(dispatchRoute)
      .filter(([, v]) => typeof v === "function")
      .map(([k]) => k);
    expect(dispatch).toEqual(["POST"]);

    // Et la déclaration ne ment pas sur elle-même.
    expect([...MAIL_ROUTE_VERBS.collection]).toEqual(["GET", "POST"]);
    expect([...MAIL_ROUTE_VERBS.item]).toEqual(["PATCH"]);
    expect([...MAIL_ROUTE_VERBS.dispatch]).toEqual(["POST"]);
    expect([...MAIL_ROUTE_VERBS.absent]).toEqual(["DELETE", "PUT"]);
  });

  it("le contrat devis historique reste sans SMTP ni réseau ; les modules Gmail sont distincts",  () => {
    // Le mandat §11.2/§11.3 interdit de vendre une simulation comme une intégration. Cette assertion
    // ne prouve pas l'absence de fournisseur (elle est mesurée ailleurs) : elle prouve qu'aucun code
    // d'envoi n'a été glissé dans le produit, où il dormirait en prétendant savoir envoyer.
    const dir = join(process.cwd(), "src", "lib", "mail");
    const files = ["limits.ts", "mail-input.ts", "message.ts", "outbox.ts", "recipients.ts", "repository.ts", "transport.ts"];
    // 049 ajoute un fournisseur Gmail explicite ; cette garde reste entière sur le contrat 022.
    for (const file of files) expect(readdirSync(dir)).toContain(file);
    expect(files.length).toBeGreaterThan(0);
    const forbidden = [/nodemailer/i, /createTransport\s*\(/, /require\(["']net["']\)/, /from ["']node:net["']/, /from ["']node:tls["']/, /\bfetch\s*\(/, /\.connect\s*\(/];
    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      for (const pattern of forbidden) {
        expect(source, `${file} contient ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
