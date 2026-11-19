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
  canonicalVsParams,
  parseVsProposal,
  vsToolFor,
} from "@/lib/voice/voicestudio-actions";

export const dynamic = "force-dynamic";

/**
 * POST /api/voice/voicestudio/proposals — specs/067 FR-003 : une action
 * VoiceStudio devient une proposition #09 (mission + approbation
 * `pending`, argsHash kernel, TTL borné). AUCUNE exécution ici — la
 * décision reste humaine via la route #09 existante ; l'audio de clone
 * ou de consentement passe par /stage (empreinte liée, jamais le fichier).
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const params = await parseVsProposal(body ?? {});
    const tool = vsToolFor(params.action);
    const hashParams = canonicalVsParams(params);
    const hash = argsHash(tool, hashParams);
    const summary = `${tool}(${Object.entries(hashParams).filter(([k]) => k !== "action").map(([k, x]) => `${k}=${typeof x === "string" && x.length > 40 ? `${x.slice(0, 40)}…` : x}`).join(", ")})`;

    const mission = await createMission(defaultMissionStore(), auth, ctx.correlationId, {
      request: `Action vocale VoiceStudio : ${summary}`,
      idempotencyKey: `vs-${hash.slice(0, 24)}`,
    });

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");
    const approval = await approvals.ensurePendingRequest({
      tenantId: auth.tenant.id,
      missionId: mission.id,
      correlationId: ctx.correlationId,
      tool,
      argsHash: hash,
      risk: "high",
      requestedBy: auth.principal.id,
      expiresAt: new Date(Date.now() + approvalTtlMs()),
    });

    return {
      proposal: {
        intent: tool,
        action: params.action,
        summary,
        params: hashParams,
        missionId: mission.id,
        approvalId: approval.id,
        status: approval.status,
        expiresAt: approval.expiresAt,
      },
    };
  });
}
