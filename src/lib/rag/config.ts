/**
 * Feature 007 (PHASE MOTEUR 22) — configuration du RAG gouverné.
 *
 * Source de vérité de la **dimension d'embedding** appariée au modèle local
 * (ADR-0004 §2). La valeur 768 est **confirmée par mesure réelle** sur
 * `/api/embed` d'Ollama (`nomic-embed-text`) le 2026-10-28. Ce module ne lit
 * ni n'affiche jamais un `.env` : il ne consomme `process.env` que de façon
 * typée et bornée (constitution, sécurité).
 */
import { plannerConfig } from "@/lib/planner/config";

/** Dimension d'embedding du modèle local, VERROUILLÉE par mesure réelle (T001). */
export const DEFAULT_EMBED_DIM = 768;

/** Limites V1 (configurables, centralisées — pas des vérités métier, spec Assumptions). */
const DEFAULT_MAX_DOC_BYTES = 200_000; // document texte brut ≤ 200 Ko
const DEFAULT_CHUNK_TOKENS = 600; // taille cible de fragment (approximation déclarée)
const DEFAULT_CHUNK_OVERLAP_PCT = 10; // recouvrement ~10 %
const DEFAULT_TOP_K = 5; // nombre de passages retournés
const DEFAULT_CONTEXT_BUDGET_TOKENS = 1200; // budget de contexte injecté au planner

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export interface RagConfig {
  /** Modèle d'embedding = celui ratifié par la Feature 006 (réutilisé, non réécrit). */
  embedModel: string;
  /** Dimension source de vérité ; chaque vecteur est validé contre cette valeur. */
  embedDim: number;
  maxDocBytes: number;
  chunkTokens: number;
  chunkOverlapPct: number;
  topK: number;
  contextBudgetTokens: number;
}

/** Résout la configuration RAG à chaque appel (lit `process.env` typé, borné). */
export function ragConfig(): RagConfig {
  return {
    embedModel: plannerConfig().embedModel,
    embedDim: envInt("RAG_EMBED_DIM", DEFAULT_EMBED_DIM, 1, 8192),
    maxDocBytes: envInt("RAG_MAX_DOC_BYTES", DEFAULT_MAX_DOC_BYTES, 1, 2_000_000),
    chunkTokens: envInt("RAG_CHUNK_TOKENS", DEFAULT_CHUNK_TOKENS, 50, 4000),
    chunkOverlapPct: envInt("RAG_CHUNK_OVERLAP_PCT", DEFAULT_CHUNK_OVERLAP_PCT, 0, 50),
    topK: envInt("RAG_TOP_K", DEFAULT_TOP_K, 1, 50),
    contextBudgetTokens: envInt("RAG_CONTEXT_BUDGET_TOKENS", DEFAULT_CONTEXT_BUDGET_TOKENS, 100, 8000),
  };
}

/**
 * Approximation de comptage de tokens (heuristique ~4 caractères/token),
 * **explicitement déclarée** comme imparfaite (spec Edge Cases / Assumptions) :
 * aucun tokenizer exact n'est disponible pour le modèle local. Utilisée
 * uniquement pour borner la taille des fragments et du contexte.
 */
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
