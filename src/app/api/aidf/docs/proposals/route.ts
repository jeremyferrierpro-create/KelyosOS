import { NextRequest } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { defaultMissionStore } from "@/lib/kernel/missionstore";
import { createMission } from "@/lib/kernel/operator";
import { defaultApprovalStore } from "@/lib/kernel/approvalstore";
import { argsHash, approvalTtlMs } from "@/lib/kernel/approval";
import { SCOPE } from "@/lib/kernel/types";
import { assertTrustedOrigin, sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import {
  AIDF_DOC_STATUSES,
  AIDF_DOC_TOOL,
  MAX_DOC_BYTES,
  isAidfDocName,
  readAidfDoc,
  type AidfDocStatus,
} from "@/lib/aidf/docs";

export const dynamic = "force-dynamic";

/**
 * POST /api/aidf/docs/proposals — specs/065 phase 3 (FR-009 / SC-007) :
 * une écriture de document `.aidf/docs/` devient une proposition #09.
 *
 * `aidf:write` + `mission:write` requis. Le corps n'est JAMAIS stocké dans
 * l'approbation : seul son `argsHash` lie la proposition au contenu exact
 * — l'apply re-soumet le corps et le hash doit correspondre (usage unique,
 * même règle que os.*). La décision reste humaine via la route #09
 * existante ; aucune écriture n'a lieu ici.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    requireScope(auth.principal, SCOPE.aidfWrite);
    c.auth = auth;

    let body: { doc?: unknown; body?: unknown; status?: unknown; validatedBy?: unknown; note?: unknown };
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const doc = typeof body.doc === "string" ? body.doc : "";
    if (!isAidfDocName(doc)) throw KernelError.invalidInput(`Document AIDF inconnu : « ${doc} »`);
    if (!readAidfDoc(doc)) throw KernelError.invalidInput(`Document absent ou illisible : ${doc}`);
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
      if (status === "VALIDATED" && typeof body.validatedBy !== "string") {
        throw KernelError.invalidInput("VALIDATED exige validatedBy (comptabilité humaine).");
      }
    }
    const validatedBy = typeof body.validatedBy === "string" ? body.validatedBy.trim().slice(0, 80) : undefined;
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : undefined;

    // Empreinte #09 : le hash lie doc + corps EXACT + statut + accountable.
    const hashParams = { doc, body: content, status: status ?? null, validatedBy: validatedBy ?? null, note: note ?? null };
    const hash = argsHash(AIDF_DOC_TOOL, hashParams);
    const summary = `aidf.doc.update(doc=${doc}${status ? `, status→${status}` : ""}, body=${content.length}car)`;

    const mission = await createMission(defaultMissionStore(), auth, ctx.correlationId, {
      request: `Écriture gouvernée document AIDF : ${summary}`,
      idempotencyKey: `aidf-${hash.slice(0, 24)}`,
    });

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");
    const approval = await approvals.ensurePendingRequest({
      tenantId: auth.tenant.id,
      missionId: mission.id,
      correlationId: ctx.correlationId,
      tool: AIDF_DOC_TOOL,
      argsHash: hash,
      risk: "high",
      requestedBy: auth.principal.id,
      expiresAt: new Date(Date.now() + approvalTtlMs()),
    });

    return {
      proposal: {
        intent: AIDF_DOC_TOOL,
        summary,
        doc,
        status: status ?? null,
        bodyLength: content.length,
        missionId: mission.id,
        approvalId: approval.id,
        approvalStatus: approval.status,
        expiresAt: approval.expiresAt,
      },
    };
  });
}
