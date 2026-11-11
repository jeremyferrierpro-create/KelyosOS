/**
 * Feature 044 (P068 / C-123) T028 — contrat HTTP de `/api/erp/installments`.
 *
 * Les quatre refus exigés par la case : **401** sans session, **403** sans portée, **422** pour une
 * somme qui ne fait pas 10 000 bps ou une ligne qui porte **et** une part **et** un montant, **409**
 * pour une échéance déjà rapprochée.
 *
 * Le test le plus important n'est pas un numéro : c'est que **le total ne vient pas du client**.
 * Un corps qui porterait `totalCents` doit être ignoré au profit du total **relu du document** —
 * sinon « 30 % » se calcule sur un montant inventé par celui qui pose le plan, et l'égalité
 * « la somme des échéances **est** le total » devient une déclaration.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { DELETE, GET, POST } from "./route";
import { resolveAuth } from "@/lib/kernel/auth";
import { getDocument } from "@/lib/erp/repository";
import { deleteSchedule, poseInstallments, readSchedule } from "@/lib/erp/installments-store";
import { PricingError } from "@/lib/pricing/refs";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";
import type { DocumentRow } from "@/lib/erp/repository";
import type { DocumentSchedule, InstallmentRow } from "@/lib/erp/installments-store";

vi.mock("@/lib/kernel/auth", async (orig) => {
  const actual = (await orig()) as unknown as Record<string, unknown>;
  return { ...actual, resolveAuth: vi.fn() };
});
vi.mock("@/lib/kernel/store", () => ({ defaultStore: () => ({}) }));
vi.mock("@/lib/erp/repository", () => ({ getDocument: vi.fn() }));
vi.mock("@/lib/erp/installments-store", () => ({
  readSchedule: vi.fn(),
  poseInstallments: vi.fn(),
  deleteSchedule: vi.fn(),
}));

const resolveAuthMock = vi.mocked(resolveAuth);
const documentMock = vi.mocked(getDocument);
const readMock = vi.mocked(readSchedule);
const poseMock = vi.mocked(poseInstallments);
const deleteMock = vi.mocked(deleteSchedule);

const TENANT = "tA";
const DOC = "44444444-4444-4444-8444-444444444444";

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

function facture(sur: Record<string, unknown> = {}): DocumentRow {
  return {
    id: DOC,
    kind: "invoice",
    number: "FA-2026-0001",
    status: "sent",
    currency: "EUR",
    contactId: "6",
    contactName: "Acme",
    projectId: null,
    sourceQuoteId: null,
    issuedOn: "2026-10-01",
    dueOn: "2026-10-31",
    paymentTermDays: 30,
    subtotalCents: 10000,
    taxCents: 0,
    totalCents: 10000,
    lineCount: 1,
    paidCents: 0,
    notes: null,
    createdAt: "2026-10-01T08:00:00.000Z",
    updatedAt: "2026-10-01T08:00:00.000Z",
    ...sur,
  } as unknown as DocumentRow;
}

function ligne(sur: Partial<InstallmentRow> = {}): InstallmentRow {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    documentId: DOC,
    label: "Acompte",
    position: 1,
    shareBps: 6000,
    amountCents: null,
    triggerCode: "date",
    dueAfterDays: null,
    dueOn: "2026-11-15",
    sourceTermsCode: null,
    ...sur,
  };
}

const part = (position: number, label: string, shareBps: number, dueOn: string) => ({
  position,
  label,
  shareBps,
  triggerCode: "date",
  dueOn,
});

function req(method: string, search = "", body?: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/erp/installments${search}`, {
    method,
    headers: {
      host: "localhost",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

beforeEach(() => {
  resolveAuthMock.mockReset();
  documentMock.mockReset();
  readMock.mockReset();
  poseMock.mockReset();
  deleteMock.mockReset();
});

describe("GET /api/erp/installments", () => {
  it("REFUS 1 — sans session → 401, et le dépôt n'est pas appelé", async () => {
    resolveAuthMock.mockRejectedValue(KernelError.unauthorized());
    expect((await GET(req("GET", `?documentId=${DOC}`))).status).toBe(401);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("REFUS 2 — erp:write seul ne suffit pas à lire → 403", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await GET(req("GET", `?documentId=${DOC}`))).status).toBe(403);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("un échéancier se lit SUR UN DOCUMENT : `documentId` manquant ou illisible → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await GET(req("GET"))).status).toBe(400);
    expect((await GET(req("GET", "?documentId=pas-un-uuid"))).status).toBe(400);
    expect(readMock).not.toHaveBeenCalled();
  });

  it("nominal : l'état dérivé est celui du dépôt, et le jour courant vient du SERVEUR", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    const schedule = {
      document: { id: DOC, number: "FA-2026-0001", kind: "invoice", status: "sent", currency: "EUR", totalCents: 10000, paidCents: 0 },
      lines: [],
      schedule: null,
      asOf: "2026-11-03",
      anchorNote: "Aucun échéancier posé.",
    } as unknown as DocumentSchedule;
    readMock.mockResolvedValue(schedule);

    const res = await GET(req("GET", `?documentId=${DOC}&asOf=1999-01-01`));
    expect(res.status).toBe(200);
    expect((await res.json()).data.anchorNote).toBe("Aucun échéancier posé.");
    expect(readMock.mock.calls[0][0]).toBe(TENANT);
    expect(readMock.mock.calls[0][1]).toBe(DOC);
    // Le client ne fixe pas « aujourd'hui » : le troisième argument est la date du serveur, pas 1999.
    expect(readMock.mock.calls[0][2]).not.toBe("1999-01-01");
    expect(readMock.mock.calls[0][2]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("document absent ou voisin → 404, et les deux se ressemblent", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    readMock.mockResolvedValue(null);
    expect((await GET(req("GET", `?documentId=${DOC}`))).status).toBe(404);
  });
});

describe("POST /api/erp/installments — poser ou régénérer le plan", () => {
  it("cross-site → 403 avant même de résoudre l'identité", async () => {
    const res = await POST(req("POST", "", { documentId: DOC, lines: [] }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(resolveAuthMock).not.toHaveBeenCalled();
  });

  it("REFUS 2 — sans erp:write → 403, aucune écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpRead]));
    expect((await POST(req("POST", "", { documentId: DOC, lines: [part(1, "Acompte", 10000, "2026-11-15")] }))).status).toBe(403);
    expect(poseMock).not.toHaveBeenCalled();
  });

  it("REFUS 3 — part ET montant sur la même ligne → 422, jugé AVANT toute lecture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    // Aucun mock ici : c'est le VRAI module pur qui juge, et c'est ce qu'on veut prouver.
    const res = await POST(
      req("POST", "", { documentId: DOC, lines: [{ position: 1, label: "Acompte", shareBps: 6000, amountCents: 6000, triggerCode: "date", dueOn: "2026-11-15" }] }),
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.details.code).toBe("INSTALLMENT_LINE_KIND");
    expect(json.error.details.contrainte).toBe("erp_document_installments_kind_chk");
    // La forme est jugée par le module pur, avant la lecture du document : aucune I/O n'a été ouverte.
    expect(documentMock).not.toHaveBeenCalled();
    expect(poseMock).not.toHaveBeenCalled();
  });

  it("déclencheur hors liste → 422 `INSTALLMENT_TRIGGER_UNKNOWN`, jugé sur la même loi, avant I/O", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(
      req("POST", "", { documentId: DOC, lines: [{ ...part(1, "Acompte", 10000, "2026-11-15"), triggerCode: "quand_je_veux" }] }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.code).toBe("INSTALLMENT_TRIGGER_UNKNOWN");
    expect(documentMock).not.toHaveBeenCalled();
  });

  it("REFUS 3 — somme des parts ≠ 10 000 bps → 422 avec le code de `pricing/schedule`", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(facture());
    poseMock.mockRejectedValue(
      new PricingError("SCHEDULE_SHARE_SUM", "les parts d'un échéancier font exactement 10 000 bps", {
        somme_bps: 9000,
        attendu: 10000,
      }),
    );

    const res = await POST(
      req("POST", "", { documentId: DOC, lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 3000, "2026-12-15")] }),
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.details.code).toBe("SCHEDULE_SHARE_SUM");
    expect(json.error.message).toContain("SCHEDULE_SHARE_SUM");
  });

  it("deux lignes au même rang → 422 `INSTALLMENT_POSITION`, avant toute écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    const res = await POST(
      req("POST", "", { documentId: DOC, lines: [part(1, "A", 6000, "2026-11-15"), part(1, "B", 4000, "2026-12-15")] }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.details.code).toBe("INSTALLMENT_POSITION");
  });

  it("LE TOTAL VIENT DU DOCUMENT LU, pas du corps : `totalCents` envoyé est ignoré", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(facture({ totalCents: 10000 }));
    poseMock.mockResolvedValue({ ok: true, documentId: DOC, totalCents: 10000, lines: [ligne()] });

    const res = await POST(
      req("POST", "", { documentId: DOC, totalCents: 999999999, tenantId: "t-etranger", lines: [part(1, "Acompte", 10000, "2026-11-15")] }),
    );
    expect(res.status).toBe(200);
    const [tenantArg, input] = poseMock.mock.calls[0];
    expect(tenantArg).toBe(TENANT);
    expect(input.totalCents).toBe(10000);
    expect(input.totalCents).not.toBe(999999999);
  });

  it("document absent ou voisin : 404, et AUCUNE pose tentée", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(null);
    const res = await POST(req("POST", "", { documentId: DOC, lines: [part(1, "Acompte", 10000, "2026-11-15")] }));
    expect(res.status).toBe(404);
    expect(poseMock).not.toHaveBeenCalled();
  });

  it("REFUS 4 — une échéance déjà rapprochée → 409 avec le compte RÉELLEMENT en base", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(facture());
    poseMock.mockResolvedValue({
      ok: false,
      reason: "reconciled",
      count: 2,
      message: "2 échéance(s) de ce document portent déjà un règlement : un plan rapproché ne se réécrit pas.",
    });

    const res = await POST(
      req("POST", "", { documentId: DOC, lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 4000, "2026-12-15")] }),
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.details.reason).toBe("reconciled");
    expect(json.error.details.count).toBe(2);
  });

  it("total bougé sous le verrou → 409 `total_changed` avec le total relu", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(facture());
    poseMock.mockResolvedValue({
      ok: false,
      reason: "total_changed",
      totalCents: 12000,
      message: "Le total du document a changé (relu : 12000 centimes).",
    });
    const res = await POST(req("POST", "", { documentId: DOC, lines: [part(1, "Acompte", 10000, "2026-11-15")] }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.totalCents).toBe(12000);
  });

  it("rang en conflit avec une pose concurrente (`23505`) → 409 nommé", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(facture());
    poseMock.mockResolvedValue({ ok: false, reason: "position_conflict", message: "Deux échéances au même rang." });
    const res = await POST(req("POST", "", { documentId: DOC, lines: [part(1, "Acompte", 10000, "2026-11-15")] }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.reason).toBe("position_conflict");
  });

  it("un plan sans ligne est refusé par le module, pas par la route : 422", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    documentMock.mockResolvedValue(facture());
    poseMock.mockRejectedValue(new PricingError("SCHEDULE_SHARE_SUM", "un échéancier sans ligne n'est pas un échéancier", { lignes: 0 }));
    const res = await POST(req("POST", "", { documentId: DOC, lines: [] }));
    expect(res.status).toBe(422);
  });

  it("corps non JSON → 400 avant toute écriture", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await POST(req("POST", ""))).status).toBe(400);
    expect(poseMock).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/erp/installments", () => {
  it("sans documentId → 400", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    expect((await DELETE(req("DELETE"))).status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("nominal → le nombre de lignes réellement retirées", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue({ deleted: true, count: 3 });
    const res = await DELETE(req("DELETE", `?documentId=${DOC}`));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.linesRemoved).toBe(3);
    expect(deleteMock.mock.calls[0][0]).toBe(TENANT);
  });

  it("REFUS 4 — le plan porte un encaissement → 409 : le retrait ne défait pas un règlement", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "reconciled", count: 1 });
    const res = await DELETE(req("DELETE", `?documentId=${DOC}`));
    expect(res.status).toBe(409);
    expect((await res.json()).error.details.count).toBe(1);
  });

  it("document absent ou voisin → 404", async () => {
    resolveAuthMock.mockResolvedValue(makeAuth([SCOPE.erpWrite]));
    deleteMock.mockResolvedValue({ deleted: false, reason: "not_found" });
    expect((await DELETE(req("DELETE", `?documentId=${DOC}`))).status).toBe(404);
  });
});

describe("Gardes structurelles de la voie", () => {
  const source = readFileSync("src/app/api/erp/installments/route.ts", "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^[\t ]*\/\/.*$/gm, " ");

  it("pas de PATCH : une régénération est la POST, un second verbe serait une voie parallèle", () => {
    expect(source).not.toMatch(/export async function PATCH/);
    expect(source.match(/export async function (GET|POST|DELETE)/g)?.length).toBe(3);
    expect(source.match(/runGuarded\(/g)?.length).toBe(3);
    expect(source.match(/requireScope\(/g)?.length).toBe(3);
    expect(source.match(/SCOPE\.erpRead/g)?.length).toBe(1);
    expect(source.match(/SCOPE\.erpWrite/g)?.length).toBe(2);
  });

  it("le corps ne fournit JAMAIS le total, ni une file d'envoi, ni un réveil", () => {
    expect(source).not.toMatch(/body\.totalCents/);
    expect(source).not.toMatch(/kernel_mail_outbox|mailOutboxId/);
    expect(source).not.toMatch(/setInterval|setTimeout|cron\(|\bfetch\(/);
    expect(source).not.toMatch(/body\.asOf|query\.asOf/);
  });
});
