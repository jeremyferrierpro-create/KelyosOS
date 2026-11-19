import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer, assertTrustedOrigin } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import { KernelError } from "@/lib/kernel/errors";
import { argsHash } from "@/lib/kernel/approval";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import {
  AIDF_DOC_STATUSES,
  AIDF_DOC_TOOL,
  MAX_DOC_BYTES,
  applyAidfDocWrite,
  isAidfDocName,
  type AidfDocStatus,
} from "@/lib/aidf/docs";
import { rememberActionFact } from "@/lib/voice/memory-store";

export const dynamic = "force-dynamic";

/**
 * POST /api/aidf/docs/apply — specs/065 phase 3 (FR-009 / SC-007) :
 * exécution d'une écriture `.aidf/docs/` après approbation #09.
 *
 * `aidf:write` requis + approbation `aidf.doc.update` EXACTE (même doc,
 * même corps — l'argsHash est recalculé sur le contenu soumis), nominative
 * (requestedBy = principal) et consommée atomiquement : une approbation
 * ne peut jamais écrire deux fois. Le statut VALIDATED exige
 * `validatedBy` — la comptabilité humaine du CLI `aidf docs status` est
 * préservée, jamais contournée.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.aidfWrite);
    c.auth = auth;

    let body: { doc?: unknown; body?: unknown; status?: unknown; validatedBy?: unknown; note?: unknown; approvalId?: unknown };
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const approvalId = typeof body.approvalId === "string" ? body.approvalId : "";
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) {
      throw KernelError.invalidInput("approvalId requis — aucune écriture sans approbation #09 liée.");
    }
    const doc = typeof body.doc === "string" ? body.doc : "";
    if (!isAidfDocName(doc)) throw KernelError.invalidInput(`Document AIDF inconnu : « ${doc} »`);
    const content = typeof body.body === "string" ? body.body : "";
    if (!content.trim()) throw KernelError.invalidInput("Corps vide — refusé");
    if (Buffer.byteLength(content, "utf8") > MAX_DOC_BYTES) {
      throw KernelError.invalidInput(`Corps > ${MAX_DOC_BYTES} octets — refusé`);
    }
    let status: AidfDocStatus | undefined;
    if (body.status !== undefined) {
      if (typeof body.status !== "string" || !(AIDF_DOC_STATUSES as readonly string[]).includes(body.status)) {
        throw KernelError.invalidInput(`Statut inconnu : « ${String(body.status)} »`);
      }
      status = body.status as AidfDocStatus;
    }
    const validatedBy = typeof body.validatedBy === "string" ? body.validatedBy.trim().slice(0, 80) : undefined;
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : undefined;

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");
    const approval = await approvals.getForTenant(approvalId, auth.tenant.id);
    const hash = argsHash(AIDF_DOC_TOOL, { doc, body: content, status: status ?? null, validatedBy: validatedBy ?? null, note: note ?? null });
    if (!approval || approval.tool !== AIDF_DOC_TOOL || approval.argsHash !== hash) {
      throw KernelError.notFound("Approbation introuvable pour cette écriture.");
    }
    if (approval.requestedBy !== auth.principal.id) {
      throw KernelError.forbidden("Cette approbation appartient à un autre principal.");
    }
    const consumed = await approvals.consumeForExecution(approvalId, auth.tenant.id, new Date());
    if (!consumed) {
      throw KernelError.conflict("Approbation déjà consommée, expirée ou non approuvée — un document ne s'écrit qu'une fois.");
    }

    const result = applyAidfDocWrite({
      doc,
      body: content,
      status,
      validatedBy,
      note,
    });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: { message: `Écriture refusée après approbation : ${result.reason}` }, intent: AIDF_DOC_TOOL },
        { status: 422 },
      );
    }
    // specs/068 FR-005 : écriture AIDF aboutie → fait `source:"action"`.
    void rememberActionFact(auth.tenant.id, auth.principal.id, `document AIDF ${doc}`, note ?? "mise à jour approuvée");
    return { ok: true, intent: AIDF_DOC_TOOL, result };
  });
}
