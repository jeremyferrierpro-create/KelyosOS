/**
 * KelyOS — client du service local VoiceStudio (specs/067).
 *
 * VoiceStudio est une application EXTERNE (AGPL-3.0, backend Python
 * `127.0.0.1:3900`) — jamais de code ni de binaire importé : HTTP seul,
 * même frontière que les sidecars `:3780`/`:3781`. Le service ne fait
 * AUCUNE décision d'autorisation ; la gouvernance (consentement,
 * approbation #09, isolation tenant) vit dans les routes
 * `/api/voice/voicestudio/*` et `external-voices.ts`.
 *
 * Garde fail-closed : `KELYOS_VOICESTUDIO_URL` doit être loopback
 * (127.0.0.1 / localhost / ::1) — toute autre cible est refusée pour
 * empêcher un SSRF via variable d'environnement.
 */

export const VOICESTUDIO_DEFAULT_URL = "http://127.0.0.1:3900";

/** Erreur typée — `kind` permet à la route de choisir le code HTTP honnête. */
export class VoiceStudioError extends Error {
  constructor(
    public readonly kind: "unreachable" | "bad-config" | "http" | "invalid-response",
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "VoiceStudioError";
  }
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** URL de base validée — loopback uniquement, jamais de Credentials ni path. */
export function voicestudioBaseUrl(): string {
  const raw = (process.env.KELYOS_VOICESTUDIO_URL ?? VOICESTUDIO_DEFAULT_URL).trim();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new VoiceStudioError("bad-config", `KELYOS_VOICESTUDIO_URL invalide : ${raw}`);
  }
  if (u.protocol !== "http:" || !LOOPBACK_HOSTS.has(u.hostname)) {
    throw new VoiceStudioError(
      "bad-config",
      `VoiceStudio doit être loopback (http://127.0.0.1|localhost) — refusé : ${u.protocol}//${u.hostname}`,
    );
  }
  if (u.username || u.password || (u.pathname !== "/" && u.pathname !== "")) {
    throw new VoiceStudioError("bad-config", "KELYOS_VOICESTUDIO_URL : credentials et path interdits.");
  }
  return u.origin;
}

async function vsFetch(path: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${voicestudioBaseUrl()}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (e) {
    throw new VoiceStudioError("unreachable", `VoiceStudio injoignable : ${e instanceof Error ? e.message : String(e)}`);
  }
  return res;
}

async function vsJson<T>(path: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<T> {
  const res = await vsFetch(path, init, timeoutMs);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new VoiceStudioError("http", `VoiceStudio HTTP ${res.status} sur ${path} — ${detail.slice(0, 200)}`, res.status);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new VoiceStudioError("invalid-response", `Réponse JSON illisible sur ${path}`);
  }
}

/* ── Types publics (surface KelyOS, jamais le JSON brut complet) ─────── */

export interface VoiceStudioHealth {
  ok: boolean;
  engine: string;
  device: string;
  version: string;
}

export interface VoiceStudioProfile {
  id: string;
  name: string;
  kind: string;
  language: string;
  refText: string;
  verifiedOwnVoice: boolean;
  consentBasis: string | null;
  consentAttestedAt: string | null;
  hasConsentAudio: boolean;
}

export interface VoiceStudioSynthesis {
  ok: boolean;
  wav?: ArrayBuffer;
  status?: number | "unreachable" | "bad-config";
}

/* ── Sonde ───────────────────────────────────────────────────────────── */

/** GET /health — null si injoignable (honnêteté : pas de « up » supposé). */
export async function probeVoiceStudio(timeoutMs = 4000): Promise<VoiceStudioHealth | null> {
  try {
    const res = await vsFetch("/health", {}, timeoutMs);
    if (!res.ok) return null;
    const b = (await res.json()) as { status?: string; engine?: string; device?: string; version?: string };
    if (b.status !== "ok") return null;
    return {
      ok: true,
      engine: typeof b.engine === "string" ? b.engine : "unknown",
      device: typeof b.device === "string" ? b.device : "unknown",
      version: typeof b.version === "string" ? b.version : "unknown",
    };
  } catch (e) {
    if (e instanceof VoiceStudioError && e.kind === "bad-config") throw e;
    return null;
  }
}

/* ── Profils ─────────────────────────────────────────────────────────── */

interface RawProfile {
  id?: unknown;
  name?: unknown;
  kind?: unknown;
  language?: unknown;
  ref_text?: unknown;
  verified_own_voice?: unknown;
  consent_basis?: unknown;
  consent_attested_at?: unknown;
  consent_audio_path?: unknown;
}

function mapProfile(p: RawProfile): VoiceStudioProfile | null {
  if (typeof p.id !== "string" || !p.id) return null;
  return {
    id: p.id,
    name: typeof p.name === "string" ? p.name : "",
    kind: typeof p.kind === "string" ? p.kind : "clone",
    language: typeof p.language === "string" ? p.language : "Auto",
    refText: typeof p.ref_text === "string" ? p.ref_text : "",
    verifiedOwnVoice: p.verified_own_voice === 1 || p.verified_own_voice === true,
    consentBasis: typeof p.consent_basis === "string" && p.consent_basis ? p.consent_basis : null,
    consentAttestedAt: typeof p.consent_attested_at === "number" ? new Date(p.consent_attested_at * 1000).toISOString() : null,
    hasConsentAudio: typeof p.consent_audio_path === "string" && p.consent_audio_path.length > 0,
  };
}

/** GET /profiles — liste bornée et assainie. */
export async function listVoiceStudioProfiles(): Promise<VoiceStudioProfile[]> {
  const rows = await vsJson<RawProfile[]>("/profiles");
  if (!Array.isArray(rows)) throw new VoiceStudioError("invalid-response", "/profiles n'a pas rendu un tableau.");
  return rows.map(mapProfile).filter((p): p is VoiceStudioProfile => p !== null).slice(0, 200);
}

export async function getVoiceStudioProfile(profileId: string): Promise<VoiceStudioProfile | null> {
  const rows = await listVoiceStudioProfiles();
  return rows.find((p) => p.id === profileId) ?? null;
}

/* ── Création / consentement / attestation / suppression ─────────────── */

export interface CreateProfileInput {
  name: string;
  kind: "clone" | "design";
  refText?: string;
  language?: string;
  instruct?: string;
  designRecipe?: string;
  seed?: number;
  /** Audio de référence (clone) — déjà borné par la route amont. */
  refAudio?: { data: ArrayBuffer; filename: string; contentType: string };
}

/** POST /profiles (multipart) — crée un profil clone ou design. */
export async function createVoiceStudioProfile(input: CreateProfileInput): Promise<VoiceStudioProfile> {
  const fd = new FormData();
  fd.append("name", input.name);
  fd.append("kind", input.kind);
  if (input.refText) fd.append("ref_text", input.refText);
  if (input.language) fd.append("language", input.language);
  if (input.instruct) fd.append("instruct", input.instruct);
  if (input.designRecipe) fd.append("design_recipe", input.designRecipe);
  if (typeof input.seed === "number" && Number.isFinite(input.seed)) fd.append("seed", String(Math.trunc(input.seed)));
  if (input.refAudio) {
    fd.append("ref_audio", new Blob([input.refAudio.data], { type: input.refAudio.contentType || "application/octet-stream" }), input.refAudio.filename);
  }
  const created = await vsJson<RawProfile>("/profiles", { method: "POST", body: fd }, 60_000);
  const mapped = mapProfile(created);
  if (!mapped) throw new VoiceStudioError("invalid-response", "Profil créé mais réponse illisible.");
  return mapped;
}

/** POST /profiles/{id}/consent (multipart) — consent_text + consent_audio. */
export async function recordVoiceStudioConsent(
  profileId: string,
  consentText: string,
  consentAudio: { data: ArrayBuffer; filename: string; contentType: string },
): Promise<void> {
  const fd = new FormData();
  fd.append("consent_text", consentText);
  fd.append("consent_audio", new Blob([consentAudio.data], { type: consentAudio.contentType || "application/octet-stream" }), consentAudio.filename);
  const res = await vsFetch(`/profiles/${encodeURIComponent(profileId)}/consent`, { method: "POST", body: fd }, 60_000);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new VoiceStudioError("http", `Consentement refusé HTTP ${res.status} — ${detail.slice(0, 200)}`, res.status);
  }
}

export type ConsentBasis = "own_voice" | "speaker_permission";

/** POST /profiles/{id}/attestation — base légale déclarée par le principal. */
export async function attestVoiceStudioProfile(profileId: string, basis: ConsentBasis): Promise<void> {
  await vsJson<unknown>(`/profiles/${encodeURIComponent(profileId)}/attestation`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ basis }),
  });
}

/** DELETE /profiles/{id} — droit à l'effacement. true si supprimé. */
export async function deleteVoiceStudioProfile(profileId: string): Promise<boolean> {
  try {
    const res = await vsFetch(`/profiles/${encodeURIComponent(profileId)}`, { method: "DELETE" }, 30_000);
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

/* ── Synthèse ────────────────────────────────────────────────────────── */

export const VOICESTUDIO_MAX_TEXT = 2000; // miroir /api/voice/speak

/**
 * POST /v1/audio/speech — voix = profileId VoiceStudio (accepte aussi un
 * nom, mais KelyOS n'envoie que des IDs de profils enregistrés).
 * Sortie WAV PCM — même format que le sidecar Piper.
 */
export async function voiceStudioSynthesize(
  profileId: string,
  text: string,
  opts: { language?: string; speed?: number } = {},
): Promise<VoiceStudioSynthesis> {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > VOICESTUDIO_MAX_TEXT) return { ok: false };
  let res: Response;
  try {
    res = await vsFetch("/v1/audio/speech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        input: trimmed,
        voice: profileId,
        response_format: "wav",
        ...(opts.language ? { language: opts.language } : {}),
        ...(typeof opts.speed === "number" ? { speed: Math.min(4, Math.max(0.25, opts.speed)) } : {}),
      }),
    }, 180_000); // CPU : le modèle peut mettre ~1-2 min à froid
  } catch (e) {
    if (e instanceof VoiceStudioError && e.kind === "bad-config") return { ok: false, status: "bad-config" };
    return { ok: false, status: "unreachable" };
  }
  if (!res.ok) return { ok: false, status: res.status };
  const buf = await res.arrayBuffer();
  // Garde minimaliste : WAV = « RIFF » — jamais d'audio fictif.
  if (buf.byteLength < 64) return { ok: false, status: res.status };
  const head = new Uint8Array(buf.slice(0, 4));
  if (!(head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46)) {
    return { ok: false, status: res.status };
  }
  return { ok: true, wav: buf, status: res.status };
}
