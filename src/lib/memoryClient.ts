/**
 * KelyOS — Feature 011 (#05) · Client frontend de la mémoire sémantique (navigateur).
 *
 * Consomme le contrat GOUVERNÉ RÉEL, en LECTURE :
 *   POST /api/memory/recall → { empty, entries: MemoryEntryView[] }.
 *
 * Règles (défense en profondeur, aucune valeur inventée) :
 *   - same-origin fetch SANS header Authorization : la session démo HttpOnly ne transite
 *     que par le cookie ; aucune credential dans le code ;
 *   - vue INFORMATIVE, lecture seule : aucun enregistrement, aucune exécution ;
 *   - le contenu est déjà ASSAINI côté serveur (ni `tenantId`, ni `embedding`). Le client
 *     ne projette que les champs du contrat et normalise HORS enum de façon FAIL-FERMÉE :
 *     un `kind` inconnu retombe `note` ; une entrée malformée (score non numérique, `text`
 *     absent) est ÉCARTÉE, jamais « réparée » par invention.
 *
 * `parseMemoryRecallResponse` est une fonction PURE exportée (testable en node, sans réseau).
 */

export type MemoryKindView = "note" | "fact" | "preference" | "episode";

export interface MemoryEntryView {
  ref: string;
  kind: MemoryKindView;
  tags: string[];
  text: string;
  score: number;
  documentId: string;
  chunkIndex: number;
}

export interface MemoryRecallView {
  empty: boolean;
  entries: MemoryEntryView[];
}

/** Erreur mémoire, message non sensible, prête pour l'UI. */
export class MemoryError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "MemoryError";
    this.status = status;
  }
}

const VALID_KIND: ReadonlySet<string> = new Set<MemoryKindView>(["note", "fact", "preference", "episode"]);

/**
 * Projection SÛRE d'une réponse enveloppe de rappel. Rejette toute forme inattendue ;
 * normalise les énums HORS liste fail-fermée ; écarte toute entrée malformée ; ne
 * réintroduit jamais de champ interne (tenantId/embedding).
 */
export function parseMemoryRecallResponse(json: unknown): MemoryRecallView {
  const env = json as { ok?: boolean; data?: { entries?: unknown; empty?: unknown } };
  if (!env || env.ok !== true || !env.data || !Array.isArray(env.data.entries)) {
    throw new MemoryError("Réponse de rappel mémoire inattendue.");
  }

  const entries: MemoryEntryView[] = [];
  for (const raw of env.data.entries) {
    const e = raw as Record<string, unknown>;
    const text = typeof e.text === "string" ? e.text : null;
    const score = typeof e.score === "number" && Number.isFinite(e.score) ? e.score : null;
    const documentId = typeof e.documentId === "string" ? e.documentId : null;
    if (text === null || score === null || documentId === null) continue; // entrée malformée → écartée
    const kind = VALID_KIND.has(String(e.kind)) ? (String(e.kind) as MemoryKindView) : "note";
    const chunkIndex = Number.isInteger(e.chunkIndex) ? (e.chunkIndex as number) : 0;
    entries.push({
      ref: typeof e.ref === "string" ? e.ref : "",
      kind,
      tags: Array.isArray(e.tags) ? (e.tags as unknown[]).map((x) => String(x)) : [],
      text,
      score,
      documentId,
      chunkIndex,
    });
  }

  const empty = env.data.empty === true || entries.length === 0;
  return { empty, entries };
}

/** Rappelle les souvenirs pertinents (gouverné, tenant-isolé, lecture seule). */
export async function fetchMemoryRecall(query: string, k?: number): Promise<MemoryRecallView> {
  const body: Record<string, unknown> = { query };
  if (k != null) body.k = k;

  let res: Response;
  try {
    res = await fetch("/api/memory/recall", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new MemoryError("Le service de mémoire est injoignable.");
  }
  if (!res.ok) {
    throw new MemoryError(`Le service de mémoire a refusé la requête (HTTP ${res.status}).`, res.status);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new MemoryError("Réponse de mémoire illisible.");
  }
  return parseMemoryRecallResponse(json);
}
