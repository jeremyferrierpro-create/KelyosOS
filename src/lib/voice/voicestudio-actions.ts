/**
 * KelyOS — actions gouvernées VoiceStudio (specs/067 FR-003/004/005).
 *
 * Validation + canonicalisation PARTAGÉES entre
 * `/api/voice/voicestudio/proposals` et `/apply` : les paramètres
 * normalisés ici sont ce que l'argsHash lie — la proposition et l'apply
 * doivent produire des `canonicalVsParams` identiques, sinon le hash
 * diffère et l'approbation est refusée (usage unique, rien d'approché).
 */
import { KernelError } from "@/lib/kernel/errors";
import { CONSENT_BASES, VOICE_KEY_RE } from "@/lib/voice/external-voices";
import { getVoiceStudioProfile } from "@/lib/voice/voicestudio";

export const VS_TOOLS = {
  register: "voicestudio.register",
  "clone.create": "voicestudio.clone.create",
  "design.create": "voicestudio.design.create",
  revoke: "voicestudio.revoke",
} as const;
export type VsAction = keyof typeof VS_TOOLS;
export const VS_ACTIONS = Object.keys(VS_TOOLS) as VsAction[];

const SHA256_RE = /^[0-9a-f]{64}$/;
const STAGE_ID_RE = /^[0-9a-f-]{36}$/;
const PROFILE_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const LANGUAGE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$|^Auto$/;

export interface VsProposalParams {
  action: VsAction;
  profileId?: string;
  consentBasis?: string | null;
  consentText?: string | null;
  stagingId?: string;
  refSha256?: string;
  name?: string;
  refText?: string;
  language?: string;
  instruct?: string;
  designRecipe?: string;
  consentStagingId?: string;
  consentSha256?: string;
  voiceKey?: string;
}

function str(v: unknown, max: number): string | undefined {
  if (v === undefined || v === null || typeof v !== "string") return undefined;
  const t = v.trim();
  return t && t.length <= max ? t : undefined;
}

/**
 * Validation + canonicalisation — `register` vérifie EN LECTURE que le
 * profil VoiceStudio existe et en déduit `kind` (clone ⇒ basis exigée).
 * Toute violation = KernelError.invalidInput (400), jamais de proposal.
 */
export async function parseVsProposal(body: Record<string, unknown>): Promise<VsProposalParams> {
  const action = typeof body.action === "string" ? body.action : "";
  if (!(VS_ACTIONS as string[]).includes(action)) {
    throw KernelError.invalidInput(`action inconnue : « ${action} » (${VS_ACTIONS.join(", ")})`);
  }
  const a = action as VsAction;

  if (a === "register") {
    const profileId = str(body.profileId, 64);
    if (!profileId || !PROFILE_ID_RE.test(profileId)) throw KernelError.invalidInput("profileId VoiceStudio requis.");
    const profile = await getVoiceStudioProfile(profileId);
    if (!profile) throw KernelError.invalidInput(`Profil VoiceStudio introuvable : ${profileId}`);
    let consentBasis: string | null = null;
    if (profile.kind !== "design") {
      const basis = str(body.consentBasis, 24);
      if (!basis || !(CONSENT_BASES as readonly string[]).includes(basis)) {
        throw KernelError.invalidInput("Un clone exige consentBasis = own_voice|speaker_permission.");
      }
      consentBasis = basis;
    }
    return { action: a, profileId, consentBasis, consentText: str(body.consentText, 500) ?? null };
  }

  if (a === "clone.create") {
    const stagingId = str(body.stagingId, 36);
    const refSha256 = str(body.refSha256, 64);
    if (!stagingId || !STAGE_ID_RE.test(stagingId) || !refSha256 || !SHA256_RE.test(refSha256)) {
      throw KernelError.invalidInput("stagingId + refSha256 (sha256 de l'audio stagé) requis — déposez d'abord via /stage.");
    }
    const name = str(body.name, 120);
    if (!name) throw KernelError.invalidInput("name requis (1-120 car.).");
    const refText = str(body.refText, 500);
    if (!refText) throw KernelError.invalidInput("refText requis — le texte exact prononcé dans l'audio de référence.");
    const basis = str(body.consentBasis, 24);
    if (!basis || !(CONSENT_BASES as readonly string[]).includes(basis)) {
      throw KernelError.invalidInput("Un clone exige consentBasis = own_voice|speaker_permission.");
    }
    const language = str(body.language, 16);
    if (language && !LANGUAGE_RE.test(language)) throw KernelError.invalidInput("language invalide (ex. fr, Auto).");
    const consentStagingId = str(body.consentStagingId, 36);
    const consentSha256 = str(body.consentSha256, 64);
    if ((consentStagingId && !STAGE_ID_RE.test(consentStagingId)) || (consentSha256 && !SHA256_RE.test(consentSha256))) {
      throw KernelError.invalidInput("consentStagingId/consentSha256 malformés.");
    }
    if ((consentStagingId === undefined) !== (consentSha256 === undefined)) {
      throw KernelError.invalidInput("consentStagingId et consentSha256 vont ensemble.");
    }
    return {
      action: a,
      stagingId, refSha256, name, refText,
      consentBasis: basis,
      consentText: str(body.consentText, 500) ?? null,
      ...(language ? { language } : {}),
      ...(consentStagingId ? { consentStagingId, consentSha256 } : {}),
    };
  }

  if (a === "design.create") {
    const name = str(body.name, 120);
    if (!name) throw KernelError.invalidInput("name requis (1-120 car.).");
    const instruct = str(body.instruct, 500);
    const designRecipe = str(body.designRecipe, 1000);
    if (!instruct && !designRecipe) throw KernelError.invalidInput("instruct ou designRecipe requis pour un design.");
    const language = str(body.language, 16);
    if (language && !LANGUAGE_RE.test(language)) throw KernelError.invalidInput("language invalide (ex. fr, Auto).");
    return { action: a, name, ...(instruct ? { instruct } : {}), ...(designRecipe ? { designRecipe } : {}), ...(language ? { language } : {}) };
  }

  const voiceKey = str(body.voiceKey, 80);
  if (!voiceKey || !VOICE_KEY_RE.test(voiceKey)) throw KernelError.invalidInput("voiceKey « vs-… » requis.");
  return { action: a, voiceKey };
}

/** Paramètres canoniques pour l'argsHash — mêmes clés à la proposition et à l'apply. */
export function canonicalVsParams(p: VsProposalParams): Record<string, unknown> {
  const out: Record<string, unknown> = { action: p.action };
  for (const k of ["profileId", "consentBasis", "consentText", "stagingId", "refSha256", "name", "refText", "language", "instruct", "designRecipe", "consentStagingId", "consentSha256", "voiceKey"] as const) {
    if (p[k] !== undefined) out[k] = p[k];
  }
  return out;
}

export function vsToolFor(action: VsAction): string {
  return VS_TOOLS[action];
}
