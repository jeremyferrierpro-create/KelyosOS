import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { getDocument } from "@/lib/erp/repository";
import { todayIsoUtc } from "@/lib/erp/schedule";
import { assertInstallmentPlan, InstallmentError, type InstallmentLineInput } from "@/lib/erp/installments";
import { PricingError } from "@/lib/pricing/refs";
import { deleteSchedule, poseInstallments, readSchedule } from "@/lib/erp/installments-store";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/erp/installments — l'échéancier GOUVERNÉ d'un document (feature 044, FR-006, SC-003).
 *
 *  GET    → `?documentId=` : les lignes, les montants **résolus**, l'état **dérivé** (`erp:read`)
 *  POST   → pose ou **régénère** le plan entier                                  (`erp:write`)
 *  DELETE → `?documentId=` : retire le plan, à condition qu'aucune ligne ne soit rapprochée (`erp:write`)
 *
 * **`PATCH` n'existe pas ici, et c'est dit** (principe VI) : une échéance n'est pas une ligne libre —
 * la loi du plan porte sur la **somme** (10 000 bps, ou les montants égaux au total). Retoucher
 * **une** ligne sans retoucher le plan entier produirait un plan dont la somme est fausse ; retoucher
 * le plan entier **est** `POST`. Un second verbe pour la même écriture serait une voie parallèle
 * (invariant 2), et la régénération porte déjà les deux gardes (total inchangé, aucune ligne
 * rapprochée) dans le `WHERE` de son verrou.
 *
 * Ce que la route **ne reçoit pas** :
 *  - le **total**. `totalCents` n'est pas un champ d'entrée : le plan est posé sur le total **relu du
 *    document** (`getDocument`), sinon un client poserait 30 % d'un montant qu'il aurait inventé. Le
 *    garde-fou du dépôt (`total_changed`) ne sert plus qu'à ce pour quoi il existe : la course entre
 *    cette lecture et le verrou ;
 *  - le **jour du jour**. Aucun `asOf` : l'état dérivé se juge sur l'horloge du serveur, à la bordure ;
 *  - le **montant résolu** d'une ligne exprimée en part : la part est écrite, le montant se relit
 *    (`installments-store`, loi de `0032` : part **XOR** montant).
 *
 * Les refus sont nommés avec le **code du module pur** (`INSTALLMENT_LINE_KIND`, `INSTALLMENT_POSITION`,
 * `SCHEDULE_SHARE_SUM`) dans l'enveloppe `422` ; l'état qui s'oppose (ligne rapprochée, total bougé
 * sous le verrou) est `409` avec ce que la base a rendu, et l'écrit d'un autre tenant est `404`.
 */
function sousEnveloppe(err: unknown): KernelError {
  if (err instanceof InstallmentError) {
    return KernelError.unprocessable(err.message, { module: "erp/installments", code: err.code, ...err.details });
  }
  if (err instanceof PricingError) {
    return KernelError.unprocessable(err.message, { module: "pricing/schedule", code: err.code, ...err.details });
  }
  if (err instanceof KernelError) return err;
  throw err;
}

function documentIdParam(req: NextRequest): string {
  const raw = req.nextUrl.searchParams.get("documentId");
  if (!raw) throw KernelError.invalidInput("Paramètre 'documentId' requis : un échéancier se lit sur un document.");
  if (!UUID_RE.test(raw)) throw KernelError.invalidInput("Identifiant de document invalide.");
  return raw;
}

/** Les six clés du plan, lues **telles quelles** : c'est le module pur qui juge un entier ou une date. */
function ligneBrute(b: Record<string, unknown>): InstallmentLineInput {
  return {
    position: b.position as number,
    label: b.label as string,
    shareBps: b.shareBps === undefined || b.shareBps === null ? null : (b.shareBps as number),
    amountCents: b.amountCents === undefined || b.amountCents === null ? null : (b.amountCents as number),
    triggerCode: b.triggerCode as string,
    dueAfterDays: b.dueAfterDays === undefined || b.dueAfterDays === null ? null : (b.dueAfterDays as number),
    dueOn: b.dueOn === undefined || b.dueOn === null ? null : (b.dueOn as string),
    sourceTermsCode: b.sourceTermsCode === undefined || b.sourceTermsCode === null ? null : (b.sourceTermsCode as string),
  };
}

function corps(req: NextRequest): Promise<Record<string, unknown>> {
  return req
    .json()
    .then((b) => (b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : undefined))
    .catch(() => undefined)
    .then((b) => {
      if (!b) throw KernelError.invalidInput("Corps JSON invalide.");
      return b;
    });
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);
    c.auth = auth;

    const documentId = documentIdParam(req);
    const schedule = await readSchedule(auth.tenant.id, documentId, todayIsoUtc());
    if (!schedule) throw KernelError.notFound("Document introuvable pour cet échéancier.");
    return schedule;
  });
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    const body = await corps(req);
    const documentId = body.documentId;
    if (typeof documentId !== "string" || !UUID_RE.test(documentId)) {
      throw KernelError.invalidInput("Identifiant de document invalide.");
    }
    const lignes = Array.isArray(body.lines) ? (body.lines as Record<string, unknown>[]).map(ligneBrute) : [];

    try {
      // La **forme** des lignes se juge avant toute lecture : une part et un montant sur la même
      // ligne, un rang répété ou un déclencheur hors liste n'ouvrent aucun appel réseau.
      assertInstallmentPlan({ lines: lignes });

      // Le total vient du document, jamais du client (invariant 3).
      const document = await getDocument(auth.tenant.id, documentId);
      if (!document) throw KernelError.notFound("Document introuvable pour cet échéancier.");

      const result = await poseInstallments(auth.tenant.id, {
        documentId,
        totalCents: document.totalCents,
        lines: lignes,
      });
      if (result.ok) {
        return { documentId: result.documentId, totalCents: result.totalCents, lines: result.lines };
      }
      if (result.reason === "not_found") throw KernelError.notFound("Document introuvable pour cet échéancier.");
      if (result.reason === "reconciled") {
        throw KernelError.conflict(result.message, { reason: "reconciled", count: result.count });
      }
      if (result.reason === "total_changed") {
        throw KernelError.conflict(result.message, { reason: "total_changed", totalCents: result.totalCents });
      }
      // `position_conflict` : le rang est jugé par l'index unique de la base, aucun chiffre n'est à rendre.
      throw KernelError.conflict(result.message, { reason: result.reason });
    } catch (err) {
      throw sousEnveloppe(err);
    }
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpWrite);
    c.auth = auth;

    const documentId = documentIdParam(req);
    try {
      const result = await deleteSchedule(auth.tenant.id, documentId);
      if (result.deleted) return { deleted: documentId, linesRemoved: result.count };
      if (result.reason === "reconciled") {
        throw KernelError.conflict(
          `${result.count} échéance(s) de ce document portent déjà un règlement : le plan se garde, il ne s'efface pas.`,
          { reason: "reconciled", count: result.count },
        );
      }
      throw KernelError.notFound("Document introuvable pour cet échéancier.");
    } catch (err) {
      throw sousEnveloppe(err);
    }
  });
}
