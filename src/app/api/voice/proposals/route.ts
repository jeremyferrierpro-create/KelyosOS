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
import { validateVoiceParams, voiceToolByCallName } from "@/lib/voice/catalog-voice";
import { evaluateOsAction, OS_INTENT_CLASS } from "@/lib/voice/os-policy";
import { proposalFingerprint } from "@/lib/voice/toolcall-bridge";

export const dynamic = "force-dynamic";

/**
 * POST /api/voice/proposals — spec 060 phase 2 (T021) : une action vocale
 * `governed` devient une VRAIE proposition #09.
 *
 * Chaîne : intent du catalogue fermé → mission kernel (idempotente par
 * empreinte) → demande d'approbation `pending` (risk=high, argsHash kernel,
 * TTL borné). La décision reste au endpoint existant
 * `POST /api/missions/:id/approvals/:approvalId/decision` — consentement
 * HUMAIN, jamais automatisé. Aucune exécution n'a lieu ici.
 *
 * Isolation : tenant/principal viennent de `resolveAuth` (session), jamais
 * du corps. `intent`/`params` re-validés contre le catalogue fermé — un
 * intent `local`/`declared` ou inconnu est refusé 400.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.missionWrite);
    c.auth = auth;

    let body: { intent?: unknown; params?: unknown };
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const intentName = typeof body.intent === "string" ? body.intent : "";
    const tool = voiceToolByCallName(intentName) ?? voiceToolByCallName(intentName.replace(/\./g, "_"));
    if (!tool || tool.status !== "governed") {
      throw KernelError.invalidInput(`Intention non gouvernée ou hors catalogue : ${intentName}`);
    }
    const rawParams = body.params && typeof body.params === "object" && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};
    const v = validateVoiceParams(tool, rawParams);
    if (!v.ok) throw KernelError.invalidInput(v.reason);

    // T030 — intents `os.*` : portée dédiée `os:execute` (parler n'est pas
    // piloter le poste) + deny-list absolue jugée ICI, avant même la
    // proposition #09 : un chemin credentials ou une app shell ne devient
    // jamais une demande d'approbation.
    let requiresReinforced = false;
    if (OS_INTENT_CLASS[tool.id]) {
      requireScope(auth.principal, SCOPE.osExecute);
      const verdict = evaluateOsAction(tool, v.params);
      if (!verdict.ok) throw KernelError.invalidInput(verdict.reason ?? "action OS refusée");
      // T032 — la classe `type` (injection UI) exige la confirmation renforcée :
      // le client l'annonce et exige un second consentement explicite.
      requiresReinforced = verdict.requiresReinforcedConfirmation === true;
    }

    const fingerprint = proposalFingerprint(tool.id, v.params);
    const summary = `${tool.id}(${Object.entries(v.params).map(([k, x]) => `${k}=${x}`).join(", ")})`;

    // Mission kernel idempotente : même empreinte → même mission (rejeu sûr).
    const mission = await createMission(
      defaultMissionStore(),
      auth,
      ctx.correlationId,
      {
        request: `Action vocale gouvernée : ${summary}`,
        idempotencyKey: `voice-${fingerprint}`,
      },
    );

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");

    const approval = await approvals.ensurePendingRequest({
      tenantId: auth.tenant.id,
      missionId: mission.id,
      correlationId: ctx.correlationId,
      tool: tool.id,
      argsHash: argsHash(tool.id, v.params),
      risk: "high",
      requestedBy: auth.principal.id,
      expiresAt: new Date(Date.now() + approvalTtlMs()),
    });

    return {
      proposal: {
        fingerprint,
        intent: tool.id,
        summary,
        params: v.params,
        missionId: mission.id,
        approvalId: approval.id,
        status: approval.status,
        expiresAt: approval.expiresAt,
        requiresReinforcedConfirmation: requiresReinforced,
      },
    };
  });
}
