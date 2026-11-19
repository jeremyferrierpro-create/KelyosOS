/**
 * specs/068 FR-008 (T012) — compteurs de mémoire persistés par
 * (tenant_id, principal_id) dans `voice_memory_stats`.
 *
 * Pourquoi une table et pas un objet en mémoire : sous Turbopack, les
 * routes et `instrumentation.ts` chargent des instances de module
 * DISTINCTES (constat P1 sur la file d'extraction) — un compteur
 * process-local mentirait à la route `GET /api/voice/memory`. L'upsert
 * SQL est atomique et honnête : chaque incrément est durable.
 *
 * Toutes les fonctions sont fire-and-forget safe : un échec de
 * comptage ne doit jamais casser la mémoire ni la conversation.
 */
import { eq, and, sql } from "drizzle-orm";
import { getDb, voiceMemoryStats } from "@/lib/db";

export type MemoryStatField = "autoExtracted" | "dropped" | "consolidated";

const FIELD_COLUMN = {
  autoExtracted: voiceMemoryStats.autoExtracted,
  dropped: voiceMemoryStats.dropped,
  consolidated: voiceMemoryStats.consolidated,
} as const;

/** Incrémente un compteur (upsert atomique). Jamais d'exception. */
export async function bumpMemoryStat(
  tenantId: string, principalId: string, field: MemoryStatField, by = 1,
): Promise<void> {
  if (by === 0) return;
  try {
    const col = FIELD_COLUMN[field];
    await getDb()
      .insert(voiceMemoryStats)
      .values({ tenantId, principalId, [field]: by })
      .onConflictDoUpdate({
        target: [voiceMemoryStats.tenantId, voiceMemoryStats.principalId],
        set: { [field]: sql`${col} + ${by}`, updatedAt: new Date() },
      });
  } catch {
    // Compteur dérivé : sa perte n'affecte ni faits ni rappel.
  }
}

/** Lecture des compteurs — zéros honnêtes si aucune ligne. */
export async function getMemoryStats(
  tenantId: string, principalId: string,
): Promise<{ autoExtracted: number; dropped: number; consolidated: number }> {
  try {
    const [row] = await getDb()
      .select()
      .from(voiceMemoryStats)
      .where(and(eq(voiceMemoryStats.tenantId, tenantId), eq(voiceMemoryStats.principalId, principalId)));
    return {
      autoExtracted: row?.autoExtracted ?? 0,
      dropped: row?.dropped ?? 0,
      consolidated: row?.consolidated ?? 0,
    };
  } catch {
    return { autoExtracted: 0, dropped: 0, consolidated: 0 };
  }
}
