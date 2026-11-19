/**
 * specs/068 FR-001 — file d'extraction de faits post-tour.
 *
 * Module PUR (pas d'I/O) : la route API enqueue, le worker dequeue.
 * File bornée (256) — saturée → drop compté, jamais de blocage amont.
 * Chaque job = UN échange (question utilisateur + réponse assistant),
 * déjà borné à 2000 car. par la route.
 */
import { z } from "zod";
import { MEMORY_CATEGORIES, type MemoryCategory } from "@/lib/voice/memory-store";

export interface ExtractionJob {
  tenantId: string;
  principalId: string;
  userText: string;
  assistantText: string;
  /** true = l'échange a mobilisé une source externe (web.search, doc). */
  external: boolean;
  enqueuedAt: number;
}

/** Candidat de fait produit par le modèle — strict, borné. */
export const ExtractionCandidateSchema = z.object({
  fact: z.string().trim().min(4).max(200),
  category: z.enum(MEMORY_CATEGORIES as unknown as [MemoryCategory, ...MemoryCategory[]]),
});
export const ExtractionOutputSchema = z.object({
  facts: z.array(ExtractionCandidateSchema).max(3),
});
export type MemoryCandidate = z.infer<typeof ExtractionCandidateSchema>;

const MAX_QUEUE = 256;
const queue: ExtractionJob[] = [];

export interface ExtractionStats {
  enqueued: number;
  dropped: number;
  processed: number;
  written: number;
  deduplicated: number;
  rejectedInjection: number;
  rejectedParse: number;
  errors: number;
  pending: number;
}

const stats: ExtractionStats = {
  enqueued: 0, dropped: 0, processed: 0, written: 0,
  deduplicated: 0, rejectedInjection: 0, rejectedParse: 0,
  errors: 0, pending: 0,
};

export function getExtractionStats(): ExtractionStats {
  return { ...stats, pending: queue.length };
}

export function bumpExtractionStat(key: keyof Omit<ExtractionStats, "pending">, by = 1): void {
  stats[key] += by;
}

/** FR-001 : enqueue non bloquant — retourne false si la file est pleine. */
export function enqueueExtraction(job: ExtractionJob): boolean {
  if (queue.length >= MAX_QUEUE) {
    stats.dropped += 1;
    return false;
  }
  queue.push(job);
  stats.enqueued += 1;
  return true;
}

export function dequeueExtraction(): ExtractionJob | undefined {
  const job = queue.shift();
  if (job) stats.processed += 1;
  return job;
}

/** Test uniquement : vide la file et remet les compteurs à zéro. */
export function resetExtractionQueueForTests(): void {
  queue.length = 0;
  for (const k of Object.keys(stats) as (keyof ExtractionStats)[]) {
    if (k !== "pending") stats[k] = 0;
  }
}
