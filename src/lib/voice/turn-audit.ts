/**
 * Spec 060 / T024 — audit des tours vocaux (FR-012).
 *
 * Module PUR : ce qu'un tour vocal a le droit de laisser dans le journal
 * kernel. Règles :
 *   - `kind` sur liste FERMÉE (mêmes valeurs que le CHECK de la base —
 *     `apply-*.mjs`/tests les confrontent, jamais de valeur inventée) ;
 *   - `excerpt` = transcription CLIPPÉE à 160 car. — la seule chaîne libre,
 *     bornée « au-delà du besoin » (FR-012). Jamais d'audio : ce module ne
 *     connaît même pas le concept (pas de champ blob/pièce jointe) ;
 *   - `latencyMs` ≥ 0 et bornée (une latence aberrante est une mesure
 *     corrompue, pas un fait) ;
 *   - `intent`/`decision`/`field` bornés aux longueurs des colonnes ;
 *   - un tour sans `kind` valide est REFUSÉ (`null`) — jamais d'écriture
 *     approximative dans un journal d'audit.
 */

export const VOICE_TURN_KINDS = ["utterance", "tool_call", "clarification", "consent", "error", "brief"] as const;
export type VoiceTurnKind = (typeof VOICE_TURN_KINDS)[number];

export const VOICE_TURN_EXCERPT_MAX = 160;
export const VOICE_TURN_INTENT_MAX = 80;
export const VOICE_TURN_DECISION_MAX = 24;
export const VOICE_TURN_FIELD_MAX = 64;
export const VOICE_TURN_SESSION_REF_MAX = 64;
/** Au-delà d'une heure, une « latence de tour » est une mesure corrompue — refusée, pas stockée. */
export const VOICE_TURN_LATENCY_MAX_MS = 3_600_000;

export interface VoiceTurnInput {
  kind: string;
  intent?: string | null;
  decision?: string | null;
  field?: string | null;
  /** Transcription du tour, déjà texte — bornée ici, JAMAIS audio. */
  excerpt?: string | null;
  latencyMs?: number | null;
  sessionRef?: string | null;
  seq?: number | null;
}

export interface VoiceTurnRecord {
  kind: VoiceTurnKind;
  intent: string | null;
  decision: string | null;
  field: string | null;
  excerpt: string | null;
  latencyMs: number | null;
  sessionRef: string | null;
  seq: number | null;
}

function clip(value: string | null | undefined, max: number): string | null {
  if (value === undefined || value === null) return null;
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length === 0) return null;
  return clean.length <= max ? clean : clean.slice(0, max - 1).trimEnd() + "…";
}

function isKind(k: string): k is VoiceTurnKind {
  return (VOICE_TURN_KINDS as readonly string[]).includes(k);
}

/**
 * Assainit une entrée de tour pour le journal. `null` = refus net :
 * l'appelant ne doit RIEN écrire (pas de ligne vide, pas de kind deviné).
 */
export function sanitizeVoiceTurn(input: VoiceTurnInput): VoiceTurnRecord | null {
  if (!input || typeof input.kind !== "string" || !isKind(input.kind)) return null;

  const latency =
    input.latencyMs === undefined || input.latencyMs === null
      ? null
      : Number.isFinite(input.latencyMs) && input.latencyMs >= 0 && input.latencyMs <= VOICE_TURN_LATENCY_MAX_MS
        ? Math.round(input.latencyMs)
        : null;

  const seq =
    input.seq === undefined || input.seq === null
      ? null
      : Number.isInteger(input.seq) && input.seq >= 0
        ? input.seq
        : null;

  return {
    kind: input.kind,
    intent: clip(input.intent, VOICE_TURN_INTENT_MAX),
    decision: clip(input.decision, VOICE_TURN_DECISION_MAX),
    field: clip(input.field, VOICE_TURN_FIELD_MAX),
    excerpt: clip(input.excerpt, VOICE_TURN_EXCERPT_MAX),
    latencyMs: latency,
    sessionRef: clip(input.sessionRef, VOICE_TURN_SESSION_REF_MAX),
    seq,
  };
}
