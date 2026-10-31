/**
 * Feature 012 (PHASE MOTEUR 06) — Context Engine : module **PUR** d'assemblage.
 *
 * Transforme des fragments DÉJÀ récupérés (par #22 `retrieve` et #05 `recallMemories`)
 * en un **contexte résolu** unifié : **fusion + déduplication** (`documentId:chunkIndex`,
 * projection mémoire privilégiée), **classement** par le score **rendu** (jamais
 * recalculé), **fenêtrage** au budget (heuristique `approxTokens` **#22 réutilisée**),
 * et **rendu** d'un `contextBlock` **subordonné** réutilisant l'encadrement
 * **DONNÉE NON FIABLE** de #22 (`CONTEXT_HEADER`/`CONTEXT_FOOTER`).
 *
 * **Aucun I/O, aucun LLM, aucune SQL, pas même `node:crypto`** (ADR-0001). Ce module
 * **n'invente aucun graphe** : l'assemblage est strictement **linéaire** (FR-011).
 * Il ne **réimplémente** aucune capacité vectorielle — la récupération reste #22/#05.
 */
import { approxTokens, ragConfig } from "@/lib/rag/config";
import { CONTEXT_HEADER, CONTEXT_FOOTER } from "@/lib/rag/context";
import type { RetrievalHit } from "@/lib/rag/types";
import type { MemoryEntry, MemoryKind } from "@/lib/memory/memory";

/** Ensemble FERMÉ des origines de fragment (V1 — pas de graphe, pas de lien inventé). */
export const CONTEXT_ORIGINS = ["document", "memory"] as const;
export type ContextOrigin = (typeof CONTEXT_ORIGINS)[number];

/** Fragment unifié, tracé, prêt pour l'assemblage. */
export interface ContextFragment {
  origin: ContextOrigin;
  text: string;
  /** Similarité RENDUE par #22/#05 (0..1) — jamais recalculée ici. */
  score: number;
  documentId: string;
  chunkIndex: number;
  /** `source` #22 (document) ou `source` mémoire encodé (mémoire) — borné à l'affichage. */
  sourceLabel: string;
  /** Présent si origine mémoire. */
  kind?: MemoryKind;
  tags?: string[];
}

export interface ContextQuery {
  /** FOURNI PAR LE SERVEUR uniquement (jamais le client). */
  tenantId: string;
  query: string;
  budgetTokens?: number;
  maxItems?: number;
  /** Restreint les origines assemblées (défaut : les deux). */
  include?: ContextOrigin[];
}

export interface ResolvedContext {
  /** Déduppliqués, classés, fenêtrés. */
  fragments: ContextFragment[];
  /** Subordonné (header/footer #22) ; `""` si `empty`. */
  contextBlock: string;
  /** Heuristique #22 (≈4 car/token) — déclarée imparfaite : borne de volume, pas mesure exacte. */
  usedTokens: number;
  /** `true` si des fragments du classement ont été écartés par le budget. */
  truncated: boolean;
  /** `true` si 0 fragment retenu (honnête, rien d'inventé). */
  empty: boolean;
}

export interface AssembleOptions {
  budgetTokens?: number;
  maxItems?: number;
  perItemMaxChars?: number;
  include?: ContextOrigin[];
}

const DEFAULT_PER_ITEM_MAX_CHARS = 1200;
const SOURCE_LABEL_MAX = 120;

/** Clé de déduplication : un même fragment physique ne doit apparaître qu'une fois. */
export function dedupKey(f: Pick<ContextFragment, "documentId" | "chunkIndex">): string {
  return `${f.documentId}:${f.chunkIndex}`;
}

/** Projette un hit #22 en fragment unifié d'origine « document ». */
export function fromRetrievalHit(h: RetrievalHit): ContextFragment {
  return {
    origin: "document",
    text: h.text,
    score: h.score,
    documentId: h.documentId,
    chunkIndex: h.chunkIndex,
    sourceLabel: h.source,
  };
}

/** Projette une entrée #05 en fragment unifié d'origine « mémoire » (kind/tags portés). */
export function fromMemoryEntry(e: MemoryEntry): ContextFragment {
  return {
    origin: "memory",
    text: e.text,
    score: e.score,
    documentId: e.documentId,
    chunkIndex: e.chunkIndex,
    sourceLabel: `memory:${e.kind}`,
    kind: e.kind,
    tags: e.tags,
  };
}

function isOrigin(v: unknown): v is ContextOrigin {
  return typeof v === "string" && (CONTEXT_ORIGINS as readonly string[]).includes(v);
}

/**
 * Assemble des fragments déjà récupérés (#22 docs + #05 mémoires) en un `ResolvedContext` :
 * fusion → dédup (mémoire privilégiée) → filtre `include` → classement score DESC (tie-break
 * clé stable) → fenêtrage budget → rendu subordonné. Déterministe, sans I/O, sans LLM.
 */
export function assembleContext(
  docs: readonly ContextFragment[],
  memories: readonly ContextFragment[],
  opts: AssembleOptions = {},
): ResolvedContext {
  const budget = opts.budgetTokens ?? ragConfig().contextBudgetTokens;
  const perItemMaxChars = opts.perItemMaxChars ?? DEFAULT_PER_ITEM_MAX_CHARS;
  const include = Array.isArray(opts.include) && opts.include.length > 0
    ? new Set<ContextOrigin>(opts.include.filter(isOrigin))
    : new Set<ContextOrigin>(CONTEXT_ORIGINS);

  // 1) Fusion + dédup par clé physique ; la projection MÉMOIRE est privilégiée (métadonnées riches).
  const byKey = new Map<string, ContextFragment>();
  for (const f of [...docs, ...memories]) {
    if (!include.has(f.origin)) continue;
    const key = dedupKey(f);
    const prev = byKey.get(key);
    if (!prev || (prev.origin !== "memory" && f.origin === "memory")) {
      byKey.set(key, f);
    }
  }

  // 2) Classement : score DESC, tie-break déterministe sur la clé (rendu reproductible).
  const ranked = [...byKey.values()].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return dedupKey(a).localeCompare(dedupKey(b));
  });

  // 3) Fenêtrage honnête : on empile tant que le budget tient ; ≥ 1 retenu si non vide ;
  //    tout écarté au-delà → `truncated` (on coupe le VOLUME, jamais la vérité d'un retenu).
  const selected: ContextFragment[] = [];
  let used = 0;
  let truncated = false;
  for (const f of ranked) {
    const body = f.text.slice(0, perItemMaxChars);
    const entry = renderEntry(f, body);
    const cost = approxTokens(entry);
    if (selected.length > 0 && used + cost > budget) {
      truncated = true;
      continue;
    }
    selected.push(f);
    used += cost;
  }
  // Si le budget a écarté au moins un fragment, `truncated` reste vrai ; sinon il est exact.

  if (selected.length === 0) {
    return { fragments: [], contextBlock: "", usedTokens: 0, truncated: false, empty: true };
  }

  // 4) Rendu subordonné : cadre #22 (mêmes constantes), une entrée par fragment retenu.
  const lines = [CONTEXT_HEADER];
  for (const f of selected) {
    lines.push(renderEntry(f, f.text.slice(0, perItemMaxChars)));
  }
  lines.push(CONTEXT_FOOTER);

  return {
    fragments: selected,
    contextBlock: lines.join("\n"),
    usedTokens: used,
    truncated,
    empty: false,
  };
}

/** Ligne de fragment (métadnée de traçabilité + texte de donnée borné). */
function renderEntry(f: ContextFragment, body: string): string {
  const label = f.sourceLabel.slice(0, SOURCE_LABEL_MAX);
  const kindTag = f.origin === "memory" && f.kind ? ` kind=${f.kind}` : "";
  const tagsTag = f.origin === "memory" && f.tags && f.tags.length > 0 ? ` tags=${f.tags.join(",")}` : "";
  return `--- [origin=${f.origin}${kindTag}${tagsTag} source=${label} doc=${f.documentId} #${f.chunkIndex} score=${f.score.toFixed(3)}]\n${body}`;
}
