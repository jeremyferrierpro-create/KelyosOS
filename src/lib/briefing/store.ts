/**
 * specs/070 — dépôt SQL des artefacts briefing/débriefing.
 *
 * Isolation (constitution III) : TOUT accès porte (tenant_id,
 * principal_id) dans le WHERE — un briefing d'un autre principal est
 * structurellement introuvable → 404, jamais 403.
 *
 * Dédup auto : l'index partiel `voice_briefings_auto_dedup` garantit UN
 * SEUL trigger='auto' par (tenant, principal, kind, local_date), même en
 * course — la violation d'unicité est traduite en « existe déjà ».
 */
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured, voiceBriefings, type VoiceBriefingRow } from "@/lib/db";
import { KernelError } from "@/lib/kernel/errors";
import { isUniqueViolation } from "@/lib/db/pg-error";
import { localDateString } from "./dates";
import type { BriefingFacts, BriefingKind, BriefingRecord, BriefingSection, BriefingTrigger, SourceReport } from "./types";
import { MAX_FACTS_CHARS } from "./types";

export interface BriefingIdentity {
  tenantId: string;
  principalId: string;
}

function db() {
  if (!isDatabaseConfigured()) {
    throw KernelError.unavailable("Briefing indisponible : DATABASE_URL absent de la configuration serveur.");
  }
  return getDb();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertBriefingId(value: unknown): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw KernelError.invalidInput("Identifiant de briefing invalide.");
  }
  return value;
}

function iso(d: Date | string | null | undefined): string | undefined {
  if (!d) return undefined;
  return d instanceof Date ? d.toISOString() : String(d);
}

/** Borne `facts` sérialisé — au-delà on stocke un marqueur, pas un dump. */
function boundFacts(facts: BriefingFacts): Record<string, unknown> {
  const json = JSON.stringify(facts);
  if (json.length <= MAX_FACTS_CHARS) return facts;
  return { _truncated: true, size: json.length };
}

export function toRecord(row: VoiceBriefingRow): BriefingRecord {
  return {
    id: row.id,
    kind: row.kind as BriefingKind,
    localDate: row.localDate,
    trigger: row.triggerKind as BriefingTrigger,
    version: row.version,
    status: row.status as BriefingRecord["status"],
    spoken: row.spoken,
    facts: (row.facts ?? {}) as BriefingFacts,
    sections: (row.sections ?? []) as BriefingSection[],
    sources: (row.sources ?? []) as SourceReport[],
    model: row.model,
    error: row.error ?? undefined,
    createdAt: iso(row.createdAt) ?? "",
    finishedAt: iso(row.finishedAt),
  };
}

/** Métadonnées pour les listes (spoken tronqué, pas de facts/sections). */
export function toSummary(row: VoiceBriefingRow) {
  const rec = toRecord(row);
  return {
    id: rec.id, kind: rec.kind, localDate: rec.localDate, trigger: rec.trigger,
    version: rec.version, status: rec.status, model: rec.model,
    error: rec.error, createdAt: rec.createdAt, finishedAt: rec.finishedAt,
    spoken: rec.spoken.slice(0, 280),
  };
}

/** Réconcilie les `generating` orphelins (crash) en `failed` — visible, pas de rejeu. */
export async function reconcileStale(identity: BriefingIdentity): Promise<void> {
  await db()
    .update(voiceBriefings)
    .set({ status: "failed", error: "génération interrompue", finishedAt: new Date() })
    .where(and(
      eq(voiceBriefings.tenantId, identity.tenantId),
      eq(voiceBriefings.principalId, identity.principalId),
      eq(voiceBriefings.status, "generating"),
      sql`${voiceBriefings.createdAt} < now() - interval '10 minutes'`,
    ));
}

export async function findAutoForDay(
  identity: BriefingIdentity, kind: BriefingKind, localDate: string,
): Promise<VoiceBriefingRow | null> {
  const rows = await db()
    .select()
    .from(voiceBriefings)
    .where(and(
      eq(voiceBriefings.tenantId, identity.tenantId),
      eq(voiceBriefings.principalId, identity.principalId),
      eq(voiceBriefings.kind, kind),
      eq(voiceBriefings.localDate, localDate),
      eq(voiceBriefings.triggerKind, "auto"),
    ))
    .limit(1);
  return rows[0] ?? null;
}

/** Dernier artefact `ready` du jour (tous triggers) pour l'overlay/GET today. */
export async function latestReadyForDay(
  identity: BriefingIdentity, kind: BriefingKind, localDate = localDateString(),
): Promise<VoiceBriefingRow | null> {
  const rows = await db()
    .select()
    .from(voiceBriefings)
    .where(and(
      eq(voiceBriefings.tenantId, identity.tenantId),
      eq(voiceBriefings.principalId, identity.principalId),
      eq(voiceBriefings.kind, kind),
      eq(voiceBriefings.localDate, localDate),
      eq(voiceBriefings.status, "ready"),
    ))
    .orderBy(desc(voiceBriefings.version), desc(voiceBriefings.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function getBriefing(identity: BriefingIdentity, id: string): Promise<VoiceBriefingRow | null> {
  const rows = await db()
    .select()
    .from(voiceBriefings)
    .where(and(
      eq(voiceBriefings.id, id),
      eq(voiceBriefings.tenantId, identity.tenantId),
      eq(voiceBriefings.principalId, identity.principalId),
    ))
    .limit(1);
  return rows[0] ?? null;
}

export interface InsertResult {
  row: VoiceBriefingRow;
  /** true si la contrainte auto-dedup a renvoyé l'existant (pas de doublon). */
  existing: boolean;
}

/** Insère un artefact `generating`. `auto` → dédup par contrainte SQL. */
export async function insertGenerating(
  identity: BriefingIdentity,
  kind: BriefingKind,
  localDate: string,
  triggerKind: BriefingTrigger,
): Promise<InsertResult> {
  const d = db();
  if (triggerKind === "auto") {
    const existing = await findAutoForDay(identity, kind, localDate);
    if (existing) return { row: existing, existing: true };
  }
  // data-model : auto = toujours 1 (contrainte d'unicité) ; manual/routine
  // incrémentent max(version)+1 pour (tenant, principal, kind, local_date).
  let version = 1;
  if (triggerKind !== "auto") {
    const versionRows = await d
      .select({ v: sql<number>`coalesce(max(${voiceBriefings.version}), 0)` })
      .from(voiceBriefings)
      .where(and(
        eq(voiceBriefings.tenantId, identity.tenantId),
        eq(voiceBriefings.principalId, identity.principalId),
        eq(voiceBriefings.kind, kind),
        eq(voiceBriefings.localDate, localDate),
      ));
    version = Number(versionRows[0]?.v ?? 0) + 1;
  }
  try {
    const rows = await d
      .insert(voiceBriefings)
      .values({
        tenantId: identity.tenantId,
        principalId: identity.principalId,
        kind,
        localDate,
        triggerKind,
        version,
        status: "generating",
        facts: {},
        sections: [],
        spoken: "",
        sources: [],
      })
      .returning();
    return { row: rows[0], existing: false };
  } catch (e) {
    if (triggerKind === "auto" && isUniqueViolation(e)) {
      const existing = await findAutoForDay(identity, kind, localDate);
      if (existing) return { row: existing, existing: true };
    }
    throw e;
  }
}

export async function finishBriefing(
  id: string,
  patch: {
    status: "ready" | "failed";
    facts?: BriefingFacts;
    sections?: BriefingSection[];
    spoken?: string;
    model?: string;
    sources?: SourceReport[];
    error?: string;
  },
): Promise<void> {
  await db()
    .update(voiceBriefings)
    .set({
      status: patch.status,
      facts: boundFacts(patch.facts ?? {}),
      sections: patch.sections ?? [],
      spoken: (patch.spoken ?? "").slice(0, 4000),
      model: patch.model ?? "",
      sources: patch.sources ?? [],
      error: patch.error?.slice(0, 500) ?? null,
      finishedAt: new Date(),
    })
    .where(eq(voiceBriefings.id, id));
}

export interface ListFilter {
  from: string;
  to: string;
  kind?: BriefingKind;
  limit?: number;
}

export async function listBriefings(
  identity: BriefingIdentity, filter: ListFilter,
): Promise<VoiceBriefingRow[]> {
  const conds = [
    eq(voiceBriefings.tenantId, identity.tenantId),
    eq(voiceBriefings.principalId, identity.principalId),
    gte(voiceBriefings.localDate, filter.from),
    lte(voiceBriefings.localDate, filter.to),
  ];
  if (filter.kind) conds.push(eq(voiceBriefings.kind, filter.kind));
  return db()
    .select()
    .from(voiceBriefings)
    .where(and(...conds))
    .orderBy(desc(voiceBriefings.localDate), desc(voiceBriefings.version))
    .limit(Math.min(filter.limit ?? 100, 100));
}
