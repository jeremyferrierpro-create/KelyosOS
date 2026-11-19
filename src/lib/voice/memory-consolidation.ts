/**
 * specs/068 FR-006 (T012) — consolidation quotidienne de la mémoire.
 *
 * Trois gestes bornés par principal (≤200 faits vivants, ≤10 principals
 * par passe) :
 *
 * 1. FUSION des quasi-doublons « variantes » : un fait dont le texte
 *    normalisé est contenu dans un autre fait vivant (ou le contient,
 *    à longueur comparable) est révoqué — on garde la forme la plus
 *    informative. `rememberFact` dédoublonne déjà le quasi-identique ;
 *    ici on attrape les variantes (« j'aime le café » ⊂ « j'aime le
 *    café le matin »).
 * 2. RÉVOCATION des faits morts depuis > TTL : un fait expiré depuis
 *    plus de 90 j sans reconduction est formellement révoqué
 *    (`revoked_at`) — il sort de l'audit « vivant » sans jamais DELETE.
 * 3. RÉORDONNANCEMENT `expires_at` sur reconduction : un fait qui a été
 *    re-mémorisé (updated_at > created_at = la dédup a touché la ligne)
 *    voit son expiry repoussée à `updated_at + TTL` — un souvenir
 *    reconfirmé survit, un souvenir jamais reconduit expire.
 *
 * L'index vectoriel suit : chaque fait révoqué perd son embedding, puis
 * `syncPrincipalEmbeddings` purge les orphelins et ré-indexe.
 *
 * Scheduler : 1ʳᵉ passe 60 s après démarrage puis toutes les 24 h,
 * fire-and-forget, jamais d'exception vers le serveur.
 */
import { and, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import { getDb, voiceMemoryFacts, type VoiceMemoryFactRow } from "@/lib/db";
import { dropFactEmbedding, syncPrincipalEmbeddings } from "./memory-embeddings";
import { bumpMemoryStat } from "./memory-stats";

const TTL_MS = 90 * 86400_000; // même TTL que rememberFact (OQ-2)
const MAX_FACTS = 200;
const MAX_PRINCIPALS_PER_RUN = 10;
/** Variante = containment du texte normalisé avec rapport ≥ 0.6. */
const VARIANT_RATIO = 0.6;

const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export interface ConsolidationResult {
  merged: number;
  revoked: number;
  renewed: number;
  scanned: number;
}

function liveWhere(tenantId: string, principalId: string) {
  return and(
    eq(voiceMemoryFacts.tenantId, tenantId),
    eq(voiceMemoryFacts.principalId, principalId),
    isNull(voiceMemoryFacts.revokedAt),
    or(isNull(voiceMemoryFacts.expiresAt), gt(voiceMemoryFacts.expiresAt, new Date())),
  );
}

/**
 * Variantes quasi-doublons parmi les faits vivants : retourne les ids à
 * révoquer. Un fait est une variante d'un autre si l'un des textes
 * normalisés contient l'autre avec un rapport de longueurs ≥ 0.6 —
 * on révoque la forme la PLUS COURTE (la plus informative est gardée).
 */
export function findVariantDupes(facts: { id: string; fact: string }[]): string[] {
  const dupes = new Set<string>();
  const sorted = [...facts].sort((a, b) => norm(b.fact).length - norm(a.fact).length);
  const kept: { id: string; n: string }[] = [];
  for (const f of sorted) {
    const n = norm(f.fact);
    const isVariant = kept.some((k) => {
      if (n === k.n) return true;
      const shorter = Math.min(n.length, k.n.length);
      const longer = Math.max(n.length, k.n.length);
      if (longer === 0 || shorter / longer < VARIANT_RATIO) return false;
      return n.includes(k.n) || k.n.includes(n);
    });
    if (isVariant) dupes.add(f.id);
    else kept.push({ id: f.id, n });
  }
  return [...dupes];
}

/** Consolide UN principal. `null` si la lecture échoue (rien n'est cassé). */
export async function consolidatePrincipal(
  tenantId: string, principalId: string, now = new Date(),
): Promise<ConsolidationResult | null> {
  const db = getDb();
  try {
    const live = await db.select().from(voiceMemoryFacts)
      .where(liveWhere(tenantId, principalId))
      .orderBy(desc(voiceMemoryFacts.updatedAt))
      .limit(MAX_FACTS);
    // Faits expirés non encore formellement révoqués (audit propre).
    const dead = await db.select({ id: voiceMemoryFacts.id, expiresAt: voiceMemoryFacts.expiresAt })
      .from(voiceMemoryFacts)
      .where(and(
        eq(voiceMemoryFacts.tenantId, tenantId),
        eq(voiceMemoryFacts.principalId, principalId),
        isNull(voiceMemoryFacts.revokedAt),
        lt(voiceMemoryFacts.expiresAt, now),
      ))
      .limit(MAX_FACTS);

    const result: ConsolidationResult = { merged: 0, revoked: 0, renewed: 0, scanned: live.length };
    const revokeIds: string[] = [];

    // 1. Fusion des variantes.
    const dupeIds = findVariantDupes(live);
    revokeIds.push(...dupeIds);
    result.merged = dupeIds.length;

    // 2. Révocation des morts depuis > TTL.
    const staleDead = dead.filter((d) => d.expiresAt && d.expiresAt.getTime() < now.getTime() - TTL_MS);
    revokeIds.push(...staleDead.map((d) => d.id));
    result.revoked = staleDead.length;

    if (revokeIds.length > 0) {
      await db.update(voiceMemoryFacts)
        .set({ revokedAt: now })
        .where(inArray(voiceMemoryFacts.id, revokeIds));
      await Promise.all(revokeIds.map((id) => dropFactEmbedding(id)));
    }

    // 3. Réordonnancement expires_at sur reconduction (updated_at > created_at).
    for (const f of live) {
      if (revokeIds.includes(f.id)) continue;
      const reconfirmed = f.updatedAt.getTime() > f.createdAt.getTime() + 5_000;
      if (!reconfirmed || !f.expiresAt) continue;
      const renewed = new Date(f.updatedAt.getTime() + TTL_MS);
      if (renewed.getTime() > f.expiresAt.getTime()) {
        await db.update(voiceMemoryFacts)
          .set({ expiresAt: renewed })
          .where(eq(voiceMemoryFacts.id, f.id));
        result.renewed += 1;
      }
    }

    // Index dérivé : purge des orphelins + rattrapage des manquants.
    await syncPrincipalEmbeddings(tenantId, principalId);

    const touched = result.merged + result.revoked + result.renewed;
    if (touched > 0) await bumpMemoryStat(tenantId, principalId, "consolidated", touched);
    return result;
  } catch {
    return null;
  }
}

/** Principals ayant au moins un fait non révoqué — borné, stable. */
async function principalsToConsolidate(): Promise<{ tenantId: string; principalId: string }[]> {
  const db = getDb();
  const rows = await db
    .select({ tenantId: voiceMemoryFacts.tenantId, principalId: voiceMemoryFacts.principalId })
    .from(voiceMemoryFacts)
    .where(isNull(voiceMemoryFacts.revokedAt))
    .groupBy(voiceMemoryFacts.tenantId, voiceMemoryFacts.principalId)
    .limit(MAX_PRINCIPALS_PER_RUN);
  return rows;
}

/** Une passe complète — bornée, jamais d'exception. */
export async function runMemoryConsolidation(): Promise<{ principals: number; results: ConsolidationResult[] }> {
  const out = { principals: 0, results: [] as ConsolidationResult[] };
  try {
    const principals = await principalsToConsolidate();
    out.principals = principals.length;
    for (const p of principals) {
      const r = await consolidatePrincipal(p.tenantId, p.principalId);
      if (r) out.results.push(r);
    }
  } catch {
    // consolidation en échec → retentée au prochain tick, jamais fatale
  }
  return out;
}

let started = false;
const DAILY_MS = 24 * 3600_000;

/** Démarre le scheduler quotidien — idempotent, non bloquant. */
export function startMemoryConsolidationScheduler(): void {
  if (started || process.env.NEXT_RUNTIME !== "nodejs") return;
  started = true;
  const tick = () => void runMemoryConsolidation().catch(() => {});
  setTimeout(tick, 60_000); // 1ʳᵉ passe 60 s après démarrage
  setInterval(tick, DAILY_MS);
}

// Ré-export pour les tests.
export type { VoiceMemoryFactRow };
