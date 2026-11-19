/**
 * KelyOS — registre des voix externes VoiceStudio (specs/067 FR-002).
 *
 * Table `voice_external_voices` : une ligne par (tenant, provider,
 * profileId) — isolation stricte, jamais de voix partagée entre tenants
 * ni principals. `voice_key` (« vs-<profileId> ») est l'identifiant
 * public côté /api/voice/speak et /api/voice/library.
 *
 * Une voix `revoked` ne synthétise plus (findActiveVoice*) et son profil
 * distant est supprimé par la route apply — droit à l'effacement.
 */
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { voiceExternalVoices, type VoiceExternalVoiceRow } from "@/lib/db/schema";

export const EXTERNAL_VOICE_PROVIDER = "voicestudio";
export const VOICE_KEY_PREFIX = "vs-";
export const VOICE_KEY_RE = /^vs-[A-Za-z0-9_-]{4,64}$/;
export const CONSENT_BASES = ["own_voice", "speaker_permission"] as const;
export type ConsentBasis = (typeof CONSENT_BASES)[number];
export const VOICE_KINDS = ["clone", "design"] as const;
export type ExternalVoiceKind = (typeof VOICE_KINDS)[number];

/** Identifiant public KelyOS d'un profil VoiceStudio — déterministe. */
export function externalVoiceKey(profileId: string): string {
  return `${VOICE_KEY_PREFIX}${profileId}`;
}

/** Extrait le profileId d'une voice_key — null si malformée. */
export function parseExternalVoiceKey(voice: string): string | null {
  if (!VOICE_KEY_RE.test(voice)) return null;
  return voice.slice(VOICE_KEY_PREFIX.length);
}

export function isExternalVoiceKey(voice: string): boolean {
  return VOICE_KEY_RE.test(voice);
}

export interface RegisterVoiceInput {
  tenantId: string;
  principalId: string;
  profileId: string;
  name: string;
  kind: ExternalVoiceKind;
  language?: string;
  consentBasis?: ConsentBasis | null;
  consentText?: string | null;
  approvalId?: string | null;
}

export type RegisterResult =
  | { ok: true; row: VoiceExternalVoiceRow }
  | { ok: false; reason: string };

/**
 * Enregistre (ou réactive) une voix externe. Idempotent par
 * (tenant, provider, profileId) : une ligne `revoked` existante est
 * réactivée avec les NOUVELLES données de consentement — jamais
 * d'héritage d'une révocation.
 */
export async function registerExternalVoice(input: RegisterVoiceInput): Promise<RegisterResult> {
  const name = input.name.trim();
  if (!name || name.length > 120) return { ok: false, reason: "Nom de voix invalide (1-120 car.)." };
  if (!input.profileId || input.profileId.length > 64) return { ok: false, reason: "profileId invalide." };
  if (!(VOICE_KINDS as readonly string[]).includes(input.kind)) return { ok: false, reason: "kind invalide (clone|design)." };
  const basis = input.consentBasis ?? null;
  if (basis !== null && !(CONSENT_BASES as readonly string[]).includes(basis)) {
    return { ok: false, reason: "consentBasis invalide." };
  }
  if (input.kind === "clone" && basis === null) {
    return { ok: false, reason: "Un clone exige une base de consentement (own_voice|speaker_permission)." };
  }
  try {
    const db = getDb();
    const existing = await db
      .select()
      .from(voiceExternalVoices)
      .where(and(
        eq(voiceExternalVoices.tenantId, input.tenantId),
        eq(voiceExternalVoices.provider, EXTERNAL_VOICE_PROVIDER),
        eq(voiceExternalVoices.profileId, input.profileId),
      ))
      .limit(1);
    const values = {
      tenantId: input.tenantId,
      principalId: input.principalId,
      provider: EXTERNAL_VOICE_PROVIDER,
      voiceKey: externalVoiceKey(input.profileId),
      profileId: input.profileId,
      name,
      kind: input.kind,
      language: (input.language ?? "Auto").slice(0, 16),
      consentBasis: basis,
      consentText: input.consentText ? input.consentText.slice(0, 500) : null,
      status: "active",
      approvalId: input.approvalId ?? null,
      revokedAt: null,
    };
    if (existing.length > 0) {
      const row = existing[0];
      const [updated] = await db
        .update(voiceExternalVoices)
        .set({ ...values, createdAt: row.createdAt })
        .where(eq(voiceExternalVoices.id, row.id))
        .returning();
      return { ok: true, row: updated };
    }
    const [row] = await db.insert(voiceExternalVoices).values(values).returning();
    return { ok: true, row };
  } catch (e) {
    return { ok: false, reason: `Registre indisponible : ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Voix active par voice_key — tenant + principal stricts. */
export async function findActiveExternalVoice(
  tenantId: string,
  principalId: string,
  voiceKey: string,
): Promise<VoiceExternalVoiceRow | null> {
  if (!isExternalVoiceKey(voiceKey)) return null;
  const rows = await getDb()
    .select()
    .from(voiceExternalVoices)
    .where(and(
      eq(voiceExternalVoices.tenantId, tenantId),
      eq(voiceExternalVoices.principalId, principalId),
      eq(voiceExternalVoices.voiceKey, voiceKey),
      eq(voiceExternalVoices.status, "active"),
    ))
    .limit(1);
  return rows[0] ?? null;
}

/** Toutes les voix du principal (actives + révoquées récentes pour l'UI). */
export async function listExternalVoices(
  tenantId: string,
  principalId: string,
): Promise<VoiceExternalVoiceRow[]> {
  return getDb()
    .select()
    .from(voiceExternalVoices)
    .where(and(
      eq(voiceExternalVoices.tenantId, tenantId),
      eq(voiceExternalVoices.principalId, principalId),
    ))
    .orderBy(voiceExternalVoices.createdAt);
}

/** Marque une voix révoquée — retourne la ligne ou null si introuvable. */
export async function revokeExternalVoice(
  tenantId: string,
  principalId: string,
  voiceKey: string,
): Promise<VoiceExternalVoiceRow | null> {
  if (!isExternalVoiceKey(voiceKey)) return null;
  const rows = await getDb()
    .select()
    .from(voiceExternalVoices)
    .where(and(
      eq(voiceExternalVoices.tenantId, tenantId),
      eq(voiceExternalVoices.principalId, principalId),
      eq(voiceExternalVoices.voiceKey, voiceKey),
      eq(voiceExternalVoices.status, "active"),
    ))
    .limit(1);
  if (rows.length === 0) return null;
  const [updated] = await getDb()
    .update(voiceExternalVoices)
    .set({ status: "revoked", revokedAt: new Date() })
    .where(eq(voiceExternalVoices.id, rows[0].id))
    .returning();
  return updated ?? null;
}
