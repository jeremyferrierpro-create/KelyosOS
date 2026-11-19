/**
 * KelyOS — coffre mémoire vocal persistant (specs/064 FR-001..006).
 *
 * Isolation stricte : TOUTE lecture/écriture est scopée
 * (tenant_id, principal_id) — le principal vient de la session
 * authentifiée, jamais du corps de requête.
 *
 * - remember : dédoublonné (même fait normalisé → updated_at, pas de doublon)
 * - list/recall : faits non révoqués, non expirés
 * - forget : révocation douce (auditable) — jamais de DELETE
 * - sensitive : n'entre qu'avec un approvalId #09 (validé par la route)
 */
import { and, desc, eq, isNull, or, gt } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { voiceMemoryFacts, type VoiceMemoryFactRow } from "@/lib/db/schema";
import {
  dropFactEmbedding,
  embedQuery,
  indexFact,
  searchSemanticFacts,
  syncPrincipalEmbeddings,
  type EmbedDeps,
} from "./memory-embeddings";
import { rankRecallFacts, SEMANTIC_MIN_SCORE } from "./memory-recall";
import type { Embedder } from "@/lib/rag/ingest";

export const MEMORY_CATEGORIES = ["fait", "preference", "projet", "contact", "contrainte"] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export type MemoryTrust = "trusted" | "untrusted";

export interface MemoryFact {
  id: string;
  category: MemoryCategory;
  fact: string;
  sensitive: boolean;
  source: string;
  trust: MemoryTrust;
  createdAt: string;
  updatedAt: string;
}

function toFact(r: VoiceMemoryFactRow): MemoryFact {
  return {
    id: r.id,
    category: r.category as MemoryCategory,
    fact: r.fact,
    sensitive: r.sensitive,
    source: r.source,
    trust: (r.trust === "untrusted" ? "untrusted" : "trusted") as MemoryTrust,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

const live = (tenantId: string, principalId: string) =>
  and(
    eq(voiceMemoryFacts.tenantId, tenantId),
    eq(voiceMemoryFacts.principalId, principalId),
    isNull(voiceMemoryFacts.revokedAt),
    or(isNull(voiceMemoryFacts.expiresAt), gt(voiceMemoryFacts.expiresAt, new Date())),
  );

/** FR-001/004 : mémorise — dédoublonné sur (tenant, principal, fait normalisé). */
export async function rememberFact(
  tenantId: string, principalId: string,
  input: { fact: string; category: MemoryCategory; sensitive?: boolean; approvalId?: string; source?: string; trust?: MemoryTrust },
  deps: EmbedDeps = {},
): Promise<{ fact: MemoryFact; deduplicated: boolean }> {
  const fact = input.fact.trim().slice(0, 500);
  const db = getDb();
  // Dédup NORMALISÉ (accents/casse/espaces) : comparaison en JS sur les
  // faits vivants bornés — plus fiable que lower() SQL seul.
  const liveRows = await db.select().from(voiceMemoryFacts).where(live(tenantId, principalId)).limit(200);
  const existing = liveRows.find((r) => norm(r.fact) === norm(fact));
  if (existing) {
    const [updated] = await db
      .update(voiceMemoryFacts)
      .set({ updatedAt: new Date(), category: input.category, sensitive: input.sensitive ?? existing.sensitive })
      .where(eq(voiceMemoryFacts.id, existing.id))
      .returning();
    return { fact: toFact(updated), deduplicated: true };
  }
  const [inserted] = await db
    .insert(voiceMemoryFacts)
    .values({
      tenantId, principalId, fact, category: input.category,
      sensitive: input.sensitive ?? false,
      approvalId: input.approvalId ?? null,
      source: input.source ?? "voice",
      trust: input.trust ?? "trusted",
      // OQ-2 : TTL 90 jours par défaut.
      expiresAt: new Date(Date.now() + 90 * 86400_000),
    })
    .returning();
  // specs/068 P2 (T010) : index vectoriel immédiat du nouveau fait. Index
  // DÉRIVÉ — un échec d'embedding ne fait jamais échouer la mémorisation ;
  // le sync paresseux du rappel rattrapera. Le chemin dédoublonné ne
  // ré-indexe pas : le texte du fait est inchangé.
  await indexFact(tenantId, principalId, { id: inserted.id, fact: inserted.fact }, deps).catch(() => false);
  return { fact: toFact(inserted), deduplicated: false };
}

/** FR-002 : liste les faits vivants, plus récents d'abord. */
export async function listFacts(tenantId: string, principalId: string, limit = 50): Promise<MemoryFact[]> {
  const rows = await getDb()
    .select()
    .from(voiceMemoryFacts)
    .where(live(tenantId, principalId))
    .orderBy(desc(voiceMemoryFacts.updatedAt))
    .limit(Math.min(limit, 200));
  return rows.map(toFact);
}

/** Mots-outils français exclus du rappel — sinon « pour/avec/dans »
 *  matchent n'importe quel fait et le modèle récite des souvenirs
 *  sans rapport (boucle d'hallucination constatée en audit). */
const RECALL_STOPWORDS = new Set([
  "pour", "avec", "dans", "sur", "est", "sont", "une", "des", "les", "aux",
  "par", "pas", "plus", "tout", "tous", "toute", "toutes", "faire", "fais",
  "peux", "peut", "veux", "veut", "dois", "doit", "suis", "etes", "être",
  "avoir", "comme", "comment", "pourquoi", "quand", "quel", "quelle", "quoi",
  "qui", "que", "dont", "où", "nous", "vous", "ils", "elles", "mon", "mes",
  "ton", "tes", "son", "ses", "notre", "votre", "leur", "leurs", "ceci",
  "cela", "cette", "ces", "ses", "aussi", "alors", "donc", "mais", "ou",
  "car", "ni", "si", "oui", "non", "encore", "déjà", "ici", "là", "très",
]);

/** Nombre de hits sémantiques candidats injectés dans le score hybride. */
const SEMANTIC_TOP_K = 50;
/** Intervalle minimal entre deux resyncs paresseux d'index par principal. */
const SYNC_MIN_INTERVAL_MS = 60_000;
/**
 * Coupe-circuit de la voie sémantique : après un échec d'embed/recherche,
 * on saute l'appel pendant EMBED_CIRCUIT_MS — sinon chaque rappel vocal
 * paierait le timeout d'embedding (~10 s) avant de retomber en lexical.
 * Process-wide (l'indisponibilité Ollama est globale, pas par principal).
 */
const EMBED_CIRCUIT_MS = 60_000;
let embedCircuitOpenUntil = 0;

export type SemanticSearchFn = (args: {
  tenantId: string;
  principalId: string;
  vector: number[];
  k: number;
}) => Promise<{ fact: MemoryFact; score: number }[] | null>;
export type SyncIndexFn = (tenantId: string, principalId: string) => Promise<unknown>;

/**
 * Dépendances du rappel hybride (injectables pour les tests) :
 * - `embedder` : `null` désactive la voie sémantique (fallback lexical pur) ;
 * - `semanticSearch` : `null` idem ; `undefined` = recherche DB réelle ;
 * - `syncIndex` : `null` désactive la resync paresseuse ; `undefined` = réelle.
 */
export interface RecallDeps {
  embedder?: Embedder | null;
  semanticSearch?: SemanticSearchFn | null;
  syncIndex?: SyncIndexFn | null;
}

const defaultSemanticSearch: SemanticSearchFn = async (args) => {
  const hits = await searchSemanticFacts(args);
  return hits?.map((h) => ({ fact: toFact(h.fact), score: h.score })) ?? null;
};

const lastSyncAt = new Map<string, number>();

/** Resync paresseux borné : rattrape les faits créés pendant une panne
 *  d'embedding ou indexés avec un autre modèle. Fire-and-forget, throttlé
 *  par principal — jamais dans le chemin critique du rappel. */
function maybeSyncIndex(tenantId: string, principalId: string, deps: RecallDeps): void {
  // `null` est propagé tel quel : EmbedDeps.embedder accepte null pour
  // désactiver l'embed — `?? undefined` le perdrait et réveillerait le
  // provider réel (bug corrigé : la désactivation doit être hermétique).
  const sync = deps.syncIndex === undefined
    ? (t: string, p: string) => syncPrincipalEmbeddings(t, p, { embedder: deps.embedder })
    : deps.syncIndex;
  if (!sync) return;
  const key = `${tenantId}:${principalId}`;
  const now = Date.now();
  if (now - (lastSyncAt.get(key) ?? 0) < SYNC_MIN_INTERVAL_MS) return;
  if (lastSyncAt.size > 500) lastSyncAt.clear();
  lastSyncAt.set(key, now);
  void Promise.resolve()
    .then(() => sync(tenantId, principalId))
    .catch(() => {});
}

/** Rappel hybride (specs/068 FR-004, T009) : score = 0.6·cosinus + 0.4·lexical
 *  normalisé. Inclut un fait s'il franchit la porte lexicale historique OU le
 *  plancher sémantique ; `untrusted` est exclu comme avant. Si l'embedding ou
 *  le magasin vectoriel est indisponible, le score sémantique vaut 0 partout
 *  et le résultat est identique au rappel purement lexical (fallback). */
export async function recallFacts(
  tenantId: string, principalId: string, query: string, limit = 10, deps: RecallDeps = {},
): Promise<MemoryFact[]> {
  const q = norm(query);
  if (!q) return [];
  const rows = await listFacts(tenantId, principalId, 200);
  // specs/068 FR-002 : les faits non fiables (sources externes) n'entrent
  // JAMAIS dans le rappel — listFacts (UI) les montre, recall les ignore.
  const trusted = rows.filter((f) => f.trust !== "untrusted");
  const terms = q.split(" ").filter((w) => w.length > 2 && !RECALL_STOPWORDS.has(w));
  if (!terms.length) return [];
  const minScore = terms.length > 1 ? 2 : 1;

  const lexScore = new Map<string, number>();
  for (const f of trusted) {
    lexScore.set(f.id, terms.reduce((s, w) => s + (norm(f.fact).includes(w) ? 1 : 0), 0));
  }

  // Voie sémantique : embed la requête brute (meilleure saisie pour le
  // modèle) puis recherche vectorielle scopée (tenant, principal) en SQL.
  const semScore = new Map<string, number>();
  if (deps.semanticSearch !== null && Date.now() >= embedCircuitOpenUntil) {
    // `deps.embedder` passé TEL QUEL : `null` désactive l'embed (embedTexts
    // retourne null → fallback lexical), `undefined` = provider réel.
    const qvec = await embedQuery(query.trim(), { embedder: deps.embedder });
    if (qvec) {
      const search = deps.semanticSearch ?? defaultSemanticSearch;
      const hits = await search({ tenantId, principalId, vector: qvec, k: SEMANTIC_TOP_K }).catch(() => null);
      if (hits === null) {
        embedCircuitOpenUntil = Date.now() + EMBED_CIRCUIT_MS;
      } else {
        for (const h of hits) {
          // Garde-fou : seuls des faits trusted du scope peuvent être notés —
          // le SQL l'exige déjà, la re-vérification borne toute régression.
          if (h.score >= SEMANTIC_MIN_SCORE && lexScore.has(h.fact.id)) {
            semScore.set(h.fact.id, Math.max(semScore.get(h.fact.id) ?? 0, h.score));
          }
        }
      }
    } else if (deps.embedder !== null) {
      // Provider en échec (timeout/injoignable) → coupe-circuit ; un
      // embedder explicitement `null` est une désactivation volontaire,
      // pas une panne — pas de circuit.
      embedCircuitOpenUntil = Date.now() + EMBED_CIRCUIT_MS;
    }
  }

  maybeSyncIndex(tenantId, principalId, deps);

  return rankRecallFacts(
    trusted.map((f) => ({ fact: f, id: f.id, lexicalScore: lexScore.get(f.id) ?? 0 })),
    { termCount: terms.length, minLexical: minScore, semanticScores: semScore, limit },
  );
}

/**
 * specs/068 FR-005 (T011) — post-hook des exécutions gouvernées ABOUTIES :
 * « <action> exécutée le <date> — <résumé borné> » en `source:"action"`.
 * À n'appeler QUE sur succès avéré — les refus/échecs vivent dans
 * `capability_failures`, jamais dans la mémoire. Fire-and-forget : un
 * échec de mémorisation ne doit jamais casser une action déjà faite.
 */
export async function rememberActionFact(
  tenantId: string, principalId: string, action: string, summary: string,
): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const fact = `${action} exécutée le ${day} — ${summary}`
    .replace(/\s+/g, " ").trim().slice(0, 500);
  if (fact.length < 8) return;
  await rememberFact(tenantId, principalId, {
    fact, category: "fait", source: "action", trust: "trusted",
  }).catch(() => null);
}

/** FR-003 : oubli = révocation douce (deleted_at-equivalent), jamais DELETE. */
export async function forgetFact(tenantId: string, principalId: string, idOrMatch: string): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select()
    .from(voiceMemoryFacts)
    .where(live(tenantId, principalId))
    .limit(200);
  const target = rows.find((r) => r.id === idOrMatch)
    ?? rows.find((r) => norm(r.fact).includes(norm(idOrMatch)) || norm(idOrMatch).includes(norm(r.fact)));
  if (!target) return false;
  await db.update(voiceMemoryFacts).set({ revokedAt: new Date() }).where(eq(voiceMemoryFacts.id, target.id));
  // specs/068 P2 (T010) : l'index vectoriel ne doit pas conserver un fait
  // révoqué. Dérivé — l'échec est sans effet (le JOIN du search exclut
  // déjà les faits révoqués).
  await dropFactEmbedding(target.id);
  return true;
}
