/**
 * KelyOS — journal d'échecs → priorisation des capacités (specs/064 FR-015).
 *
 * Chaque échec d'action observé (refus #09, intent `declared`/`rejected`,
 * erreur de route, exécution refusée) est consigné ICI, scopé
 * tenant (+ principal quand connu). Le journal est LU par les specs —
 * `capabilityGaps()` agrège par (kind, ref) pour classer les capacités
 * manquantes. Jamais d'auto-modification de code (spec 065 s'en charge).
 *
 borne : `ref` ≤ 120 car., `detail` ≤ 300 car. — le journal n'est pas un
 fourre-tout de logs.
 */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { capabilityFailures } from "@/lib/db/schema";

export const FAILURE_KINDS = [
  "approval_denied",   // l'utilisateur a refusé une proposition #09
  "declared_intent",   // intent du catalogue `declared` — pas encore câblé
  "rejected_intent",   // intent hors catalogue ou paramètres invalides
  "proposal_failed",   // la proposition #09 n'a pas pu être créée
  "route_error",       // une route API a répondu en échec/injoignable
  "execute_failed",    // action approuvée #09 mais exécution refusée
] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

export const FAILURE_REF_MAX = 120;
export const FAILURE_DETAIL_MAX = 300;

export interface FailureInput {
  kind: string;
  /** Intent ou route en échec (ex. "mcp.connector.call", "/api/search"). */
  ref: string;
  detail?: string;
}

export interface FailureRecord {
  kind: FailureKind;
  ref: string;
  detail: string;
}

function clip(value: string | null | undefined, max: number): string {
  if (!value) return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Assainit une entrée de journal — `null` = refus net (kind inconnu ou ref
 * vide) : jamais d'écriture approximative dans un journal d'audit.
 */
export function sanitizeFailure(input: FailureInput): FailureRecord | null {
  if (!input || typeof input.kind !== "string" || typeof input.ref !== "string") return null;
  if (!(FAILURE_KINDS as readonly string[]).includes(input.kind)) return null;
  const ref = clip(input.ref, FAILURE_REF_MAX);
  if (!ref) return null;
  return { kind: input.kind as FailureKind, ref, detail: clip(input.detail, FAILURE_DETAIL_MAX) };
}

/** Enregistre un échec — retourne false si l'entrée est invalide ou la base muette. */
export async function recordFailure(
  tenantId: string,
  principalId: string | null,
  input: FailureInput,
): Promise<boolean> {
  const f = sanitizeFailure(input);
  if (!f) return false;
  try {
    await getDb().insert(capabilityFailures).values({
      tenantId,
      principalId,
      kind: f.kind,
      ref: f.ref,
      detail: f.detail,
    });
    return true;
  } catch {
    return false; // le journal ne doit jamais casser le parcours vocal
  }
}

export interface CapabilityGap {
  kind: FailureKind;
  ref: string;
  count: number;
  lastSeen: string;
  sampleDetail: string;
}

/**
 * FR-015 — agrégation lisible par les specs : les (kind, ref) les plus
 * fréquents d'abord. `days` borne la fenêtre (défaut 90 j).
 */
export async function capabilityGaps(tenantId: string, days = 90, limit = 20): Promise<CapabilityGap[]> {
  const since = new Date(Date.now() - days * 86400_000);
  const rows = await getDb()
    .select({
      kind: capabilityFailures.kind,
      ref: capabilityFailures.ref,
      count: sql<number>`count(*)::int`,
      lastSeen: sql<Date>`max(${capabilityFailures.createdAt})`,
      sampleDetail: sql<string>`(array_agg(${capabilityFailures.detail} order by ${capabilityFailures.createdAt} desc))[1]`,
    })
    .from(capabilityFailures)
    .where(and(eq(capabilityFailures.tenantId, tenantId), gte(capabilityFailures.createdAt, since)))
    .groupBy(capabilityFailures.kind, capabilityFailures.ref)
    .orderBy(desc(sql`count(*)`))
    .limit(Math.min(limit, 100));
  return rows.map((r) => ({
    kind: r.kind as FailureKind,
    ref: r.ref,
    count: r.count,
    lastSeen: r.lastSeen instanceof Date ? r.lastSeen.toISOString() : String(r.lastSeen),
    sampleDetail: r.sampleDetail ?? "",
  }));
}
