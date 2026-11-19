/**
 * KelyOS — client navigateur des actions VoiceStudio (specs/067).
 *
 * Même chaîne gouvernée que `os-launcher.ts` :
 *   POST /api/voice/voicestudio/proposals → mission + approbation #09
 *   POST …/decision                        → décision humaine approve|deny
 *   POST /api/voice/voicestudio/apply      → exécution unique (argsHash)
 *
 * L'audio (référence de clone / consentement) passe par /stage AVANT la
 * proposition — seuls stagingId + sha256 entrent dans l'argsHash.
 * fetch same-origin, cookies de session — aucun jeton manipulé.
 */

export interface VsProposal {
  missionId: string;
  approvalId: string;
  intent: string;
  action: string;
  summary: string;
  params: Record<string, unknown>;
  expiresAt: string;
}

export interface VsProfile {
  id: string;
  name: string;
  kind: string;
  language: string;
  refText: string;
  verifiedOwnVoice: boolean;
  consentBasis: string | null;
  consentAttestedAt: string | null;
  hasConsentAudio: boolean;
  voiceKey: string;
  registered: { voiceKey: string; status: string } | null;
}

export interface VsStatus {
  state: string;
  engine: string | null;
  device: string | null;
  version: string | null;
}

export interface StagedFile {
  stagingId: string;
  sha256: string;
  bytes: number;
  contentType: string;
}

export type VsClientResult = { ok: true; detail?: string } | { ok: false; reason: string };

interface Envelope {
  ok?: boolean;
  data?: Record<string, unknown>;
  error?: { message?: string };
}

async function errorMessage(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as Envelope | null;
  return body?.error?.message ?? `HTTP ${res.status}`;
}

function unwrap<T>(env: Envelope | null, key: string): T | null {
  const d = (env?.data ?? env) as Record<string, unknown> | null | undefined;
  return (d?.[key] as T | undefined) ?? null;
}

/** Inventaire des profils VoiceStudio + état d'enregistrement KelyOS. */
export async function listVoiceStudioProfiles(): Promise<{ ok: boolean; profiles?: VsProfile[]; reason?: string }> {
  try {
    const res = await fetch("/api/voice/voicestudio/profiles");
    if (!res.ok) return { ok: false, reason: await errorMessage(res) };
    const env = (await res.json()) as Envelope;
    const profiles = unwrap<VsProfile[]>(env, "profiles");
    return profiles ? { ok: true, profiles } : { ok: false, reason: "réponse sans profils" };
  } catch {
    return { ok: false, reason: "service injoignable" };
  }
}

/** Sonde du service VoiceStudio. */
export async function voiceStudioStatus(): Promise<VsStatus | null> {
  try {
    const res = await fetch("/api/voice/voicestudio/status");
    if (!res.ok) return null;
    const env = (await res.json()) as Envelope;
    const d = (env?.data ?? env) as VsStatus | undefined;
    return d?.state ? d : null;
  } catch {
    return null;
  }
}

/** Dépose un audio (référence ou consentement) — retourne l'empreinte liée à la proposition. */
export async function stageVoiceAudio(file: File): Promise<{ ok: true; staged: StagedFile } | { ok: false; reason: string }> {
  try {
    const fd = new FormData();
    fd.append("audio", file);
    const res = await fetch("/api/voice/voicestudio/stage", { method: "POST", body: fd });
    if (!res.ok) return { ok: false, reason: await errorMessage(res) };
    const env = (await res.json()) as Envelope;
    const staged = unwrap<StagedFile>(env, "staged");
    return staged?.stagingId ? { ok: true, staged } : { ok: false, reason: "staging sans identifiant" };
  } catch {
    return { ok: false, reason: "staging impossible" };
  }
}

/** Étape 1 — proposition #09 (action + paramètres validés serveur). */
export async function proposeVsAction(params: Record<string, unknown>): Promise<VsClientResult & { proposal?: VsProposal }> {
  try {
    const res = await fetch("/api/voice/voicestudio/proposals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    if (!res.ok) return { ok: false, reason: await errorMessage(res) };
    const env = (await res.json()) as Envelope;
    const p = unwrap<VsProposal>(env, "proposal");
    if (!p?.missionId || !p?.approvalId) return { ok: false, reason: "réponse kernel sans proposition" };
    return { ok: true, detail: p.summary, proposal: p };
  } catch {
    return { ok: false, reason: "kernel injoignable" };
  }
}

/** Étape 2 — décision humaine sur l'approbation #09. */
export async function decideVsAction(
  missionId: string,
  approvalId: string,
  decision: "approve" | "deny",
): Promise<VsClientResult> {
  try {
    const res = await fetch(`/api/missions/${missionId}/approvals/${approvalId}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (!res.ok) return { ok: false, reason: await errorMessage(res) };
    return { ok: true, detail: decision === "approve" ? "approuvé" : "refusé" };
  } catch {
    return { ok: false, reason: "kernel injoignable" };
  }
}

/** Étape 3 — exécution unique post-approbation (params IDENTIQUES à la proposition). */
export async function applyVsAction(approvalId: string, params: Record<string, unknown>): Promise<VsClientResult> {
  try {
    const res = await fetch("/api/voice/voicestudio/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalId, ...params }),
    });
    const env = (await res.json().catch(() => null)) as Envelope | null;
    const d = (env?.data ?? env) as { ok?: boolean; result?: Record<string, unknown>; error?: { message?: string } } | undefined;
    if (!res.ok || !d?.ok) {
      return { ok: false, reason: d?.error?.message ?? env?.error?.message ?? `HTTP ${res.status}` };
    }
    const voiceKey = typeof d.result?.voiceKey === "string" ? d.result.voiceKey : "";
    return { ok: true, detail: voiceKey || "action appliquée" };
  } catch {
    return { ok: false, reason: "application impossible" };
  }
}
