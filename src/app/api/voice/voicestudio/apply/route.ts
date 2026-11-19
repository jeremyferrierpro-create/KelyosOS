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
  canonicalVsParams,
  parseVsProposal,
  vsToolFor,
  type VsProposalParams,
} from "@/lib/voice/voicestudio-actions";
import {
  registerExternalVoice,
  revokeExternalVoice,
  findActiveExternalVoice,
  type ConsentBasis,
  type ExternalVoiceKind,
} from "@/lib/voice/external-voices";
import {
  attestVoiceStudioProfile,
  createVoiceStudioProfile,
  deleteVoiceStudioProfile,
  getVoiceStudioProfile,
  recordVoiceStudioConsent,
  VoiceStudioError,
} from "@/lib/voice/voicestudio";
import { consumeStagedAudio } from "@/lib/voice/voicestudio-stage";
import { rememberActionFact } from "@/lib/voice/memory-store";

export const dynamic = "force-dynamic";

/**
 * POST /api/voice/voicestudio/apply — specs/067 FR-003/004/005/007 :
 * exécution d'une action VoiceStudio après approbation #09.
 *
 * `voice:write` + approbation EXACTE (tool + argsHash recalculés sur les
 * paramètres re-soumis — identiques à la proposition), nominative
 * (requestedBy = principal) et consommée atomiquement : une approbation
 * n'exécute jamais deux fois. Les audios stagés sont consommés (sha256
 * revérifié, fichier supprimé) — un staging expiré ou altéré = 422.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    assertTrustedOrigin(req);
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      throw KernelError.invalidInput("Corps JSON requis.");
    }
    const approvalId = typeof body.approvalId === "string" ? body.approvalId : "";
    if (!/^[0-9a-f-]{36}$/i.test(approvalId)) {
      throw KernelError.invalidInput("approvalId requis — aucune action sans approbation #09 liée.");
    }

    // Re-validation COMPLÈTE : l'apply re-soumet les paramètres exacts ;
    // tout écart (autre nom, autre hash audio, autre voix) change
    // l'argsHash et l'approbation est refusée.
    const params = await parseVsProposal(body);
    const tool = vsToolFor(params.action);
    const hashParams = canonicalVsParams(params);
    const hash = argsHash(tool, hashParams);

    const approvals = defaultApprovalStore();
    if (!approvals) throw KernelError.unavailable("Persistance des approbations indisponible.");
    const approval = await approvals.getForTenant(approvalId, auth.tenant.id);
    if (!approval || approval.tool !== tool || approval.argsHash !== hash) {
      throw KernelError.notFound("Approbation introuvable pour cette action.");
    }
    if (approval.requestedBy !== auth.principal.id) {
      throw KernelError.forbidden("Cette approbation appartient à un autre principal.");
    }
    const consumed = await approvals.consumeForExecution(approvalId, auth.tenant.id, new Date());
    if (!consumed) {
      throw KernelError.conflict("Approbation déjà consommée, expirée ou non approuvée — une action VoiceStudio ne s'exécute qu'une fois.");
    }

    try {
      const result = await executeVsAction(auth.tenant.id, auth.principal.id, params, approvalId);
      // specs/068 FR-005 : action VoiceStudio aboutie → fait `source:"action"`.
      void rememberActionFact(auth.tenant.id, auth.principal.id, `VoiceStudio ${params.action}`, JSON.stringify(result).slice(0, 200));
      return { ok: true, intent: tool, result };
    } catch (e) {
      if (e instanceof KernelError) throw e;
      if (e instanceof VoiceStudioError) {
        if (e.kind === "unreachable" || e.kind === "bad-config") {
          throw KernelError.unavailable(`VoiceStudio indisponible — ${e.message}`);
        }
        return NextResponse.json(
          { ok: false, error: { message: `Action VoiceStudio refusée : ${e.message}` }, intent: tool },
          { status: 422 },
        );
      }
      throw e;
    }
  });
}

/* ── Exécution par action ────────────────────────────────────────────── */

async function attestAndVerify(profileId: string, basis: ConsentBasis): Promise<void> {
  await attestVoiceStudioProfile(profileId, basis);
  const after = await getVoiceStudioProfile(profileId);
  if (!after || !(after.consentAttestedAt || after.verifiedOwnVoice || after.consentBasis)) {
    throw KernelError.unavailable("Attestation envoyée mais non confirmée par VoiceStudio — refus d'enregistrement.");
  }
}

async function executeVsAction(
  tenantId: string,
  principalId: string,
  p: VsProposalParams,
  approvalId: string,
): Promise<Record<string, unknown>> {
  const a = p.action;

  if (a === "register") {
    const profile = await getVoiceStudioProfile(String(p.profileId));
    if (!profile) throw KernelError.invalidInput(`Profil VoiceStudio introuvable : ${p.profileId}`);
    const kind: ExternalVoiceKind = profile.kind === "design" ? "design" : "clone";
    if (kind === "clone" && p.consentBasis) {
      await attestAndVerify(profile.id, p.consentBasis as ConsentBasis);
    }
    const reg = await registerExternalVoice({
      tenantId, principalId,
      profileId: profile.id,
      name: profile.name || `Voix ${profile.id}`,
      kind,
      language: profile.language,
      consentBasis: kind === "clone" ? (p.consentBasis as ConsentBasis) : null,
      consentText: typeof p.consentText === "string" ? p.consentText : null,
      approvalId,
    });
    if (!reg.ok) throw KernelError.invalidInput(reg.reason);
    return { voiceKey: reg.row.voiceKey, profileId: reg.row.profileId, name: reg.row.name, kind: reg.row.kind };
  }

  if (a === "clone.create") {
    const ref = await consumeStagedAudio(String(p.stagingId), String(p.refSha256));
    if (!ref) throw KernelError.conflict("Audio de référence expiré, déjà consommé ou hash différent — re-déposez via /stage.");
    const profile = await createVoiceStudioProfile({
      name: String(p.name),
      kind: "clone",
      refText: String(p.refText),
      language: typeof p.language === "string" ? p.language : "Auto",
      refAudio: { data: ref.data, filename: "reference.wav", contentType: ref.contentType },
    });
    await attestAndVerify(profile.id, p.consentBasis as ConsentBasis);
    if (p.consentStagingId && p.consentSha256) {
      const consent = await consumeStagedAudio(String(p.consentStagingId), String(p.consentSha256));
      if (!consent) throw KernelError.conflict("Audio de consentement expiré ou hash différent.");
      await recordVoiceStudioConsent(profile.id, typeof p.consentText === "string" ? p.consentText : "Consentement déclaré par le principal KelyOS.", {
        data: consent.data, filename: "consent.wav", contentType: consent.contentType,
      });
    }
    const reg = await registerExternalVoice({
      tenantId, principalId,
      profileId: profile.id,
      name: profile.name || String(p.name),
      kind: "clone",
      language: profile.language,
      consentBasis: p.consentBasis as ConsentBasis,
      consentText: typeof p.consentText === "string" ? p.consentText : null,
      approvalId,
    });
    if (!reg.ok) throw KernelError.invalidInput(reg.reason);
    return { voiceKey: reg.row.voiceKey, profileId: reg.row.profileId, name: reg.row.name, kind: "clone" };
  }

  if (a === "design.create") {
    const profile = await createVoiceStudioProfile({
      name: String(p.name),
      kind: "design",
      language: typeof p.language === "string" ? p.language : "Auto",
      instruct: typeof p.instruct === "string" ? p.instruct : undefined,
      designRecipe: typeof p.designRecipe === "string" ? p.designRecipe : undefined,
    });
    const reg = await registerExternalVoice({
      tenantId, principalId,
      profileId: profile.id,
      name: profile.name || String(p.name),
      kind: "design",
      language: profile.language,
      consentBasis: null,
      approvalId,
    });
    if (!reg.ok) throw KernelError.invalidInput(reg.reason);
    return { voiceKey: reg.row.voiceKey, profileId: reg.row.profileId, name: reg.row.name, kind: "design" };
  }

  // revoke — droit à l'effacement : local d'abord, distant ensuite ;
  // un échec distant est rapporté honnêtement sans annuler la révocation.
  const voiceKey = String(p.voiceKey);
  const active = await findActiveExternalVoice(tenantId, principalId, voiceKey);
  if (!active) throw KernelError.notFound("Voix externe active introuvable pour ce principal.");
  const revoked = await revokeExternalVoice(tenantId, principalId, voiceKey);
  if (!revoked) throw KernelError.notFound("Voix externe active introuvable pour ce principal.");
  const remoteDeleted = await deleteVoiceStudioProfile(revoked.profileId);
  return {
    voiceKey: revoked.voiceKey,
    profileId: revoked.profileId,
    revoked: true,
    remoteDeleted,
    detail: remoteDeleted ? "profil VoiceStudio supprimé" : "révoquée localement — suppression distante impossible (service absent ?)",
  };
}

