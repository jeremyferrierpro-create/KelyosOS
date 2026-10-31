/**
 * Feature 011 (PHASE MOTEUR 05) — Memory / Second Brain : module PUR.
 *
 * Abstraction « souvenir » au-dessus du RAG #22 : encode/décode la sémantique
 * mémoire (type + empreinte de contenu + étiquettes) dans le champ `source` du
 * magasin vectoriel #22, et projette des hits en entrées de mémoire typées.
 *
 * **Aucun I/O, aucune SQL, aucun LLM** (ADR-0001) — seule `node:crypto` pour
 * l'empreinte de contenu (clé d'idempotence). Ce module ne **réimplémente**
 * JAMAIS chunking/embedding/retrieval : c'est le rôle de `memory-service.ts`,
 * qui délègue intégralement à #22 (`ingestDocument`/`retrieve`).
 */
import { createHash } from "node:crypto";

/** Ensemble FERMÉ de types de souvenir (V1). */
export const MEMORY_KINDS = ["note", "fact", "preference", "episode"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** Préfixe marquant qu'un `source` RAG est une mémoire #05 (vs document usuel). */
export const MEMORY_SOURCE_PREFIX = "kelyos-memory:v1";

/** Un souvenir est COURT : cap distincte de la limite d'ingestion #22 (documents). */
export const MEMORY_MAX_CONTENT_BYTES = 8_000;

/** Bornes d'étiquettes (déterminisme d'empreinte + surface d'encode bornée). */
const MAX_TAGS = 8;
const MAX_TAG_LEN = 24;

export interface RememberInput {
  content: string;
  kind?: MemoryKind;
  tags?: string[];
}

/** Projection d'un hit #22 en entrée de mémoire typée (rendue au client). */
export interface MemoryEntry {
  ref: string;
  kind: MemoryKind;
  tags: string[];
  text: string;
  score: number;
  documentId: string;
  chunkIndex: number;
}

export interface MemoryRecall {
  entries: MemoryEntry[];
  empty: boolean;
}

export interface RememberResult {
  memoryId: string;
  ref: string;
  kind: MemoryKind;
  tags: string[];
  chunksPersisted: number;
  embeddingModel: string;
  embeddingDimension: number;
}

export interface DecodedMemorySource {
  kind: MemoryKind;
  ref: string;
  tags: string[];
}

/** Trim + effondrement des blancs — base stable de l'empreinte de contenu. */
export function normalizeMemoryContent(content: string): string {
  return (content ?? "").replace(/\s+/g, " ").trim();
}

function byteLength(s: string): number {
  return typeof Buffer !== "undefined" ? Buffer.byteLength(s, "utf8") : s.length;
}

/**
 * Empreinte de contenu = clé d'idempotence déterministe (SHA-256 hex, préfixe 12).
 * Mêmes signaux normalisés → même `ref` ; contenu altéré → `ref` différent.
 * Ce n'EST PAS une signature à clé ni un GUID client.
 */
export function deriveMemoryRef(content: string): string {
  return createHash("sha256").update(normalizeMemoryContent(content), "utf8").digest("hex").slice(0, 12);
}

/** Nettoie une étiquette : minuscule, `[a-z0-9_-]`, bornée. Retourne "" si vide. */
export function sanitizeTag(tag: string): string {
  const cleaned = (tag ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_TAG_LEN);
  return cleaned;
}

/** Assainit une liste d'étiquettes : nettoyage, suppression des vides, dédup, tri. */
export function sanitizeTags(tags?: readonly string[]): string[] {
  if (!Array.isArray(tags)) return [];
  const out = new Set<string>();
  for (const t of tags) {
    const s = sanitizeTag(t);
    if (s) out.add(s);
  }
  return [...out].sort().slice(0, MAX_TAGS);
}

export function isMemoryKind(kind: unknown): kind is MemoryKind {
  return typeof kind === "string" && (MEMORY_KINDS as readonly string[]).includes(kind);
}

/**
 * Encode la sémantique mémoire dans le champ `source` RAG (#22), de façon
 * déterministe et réversible : `kelyos-memory:v1|kind=<k>|ref=<r>|tags=<csv>`.
 */
export function encodeMemorySource(args: { kind: MemoryKind; ref: string; tags: readonly string[] }): string {
  const tags = sanitizeTags(args.tags).join(",");
  return `${MEMORY_SOURCE_PREFIX}|kind=${args.kind}|ref=${args.ref}|tags=${tags}`;
}

/**
 * Décode un `source` RAG en sémantique mémoire. **Fail-soft** : un `source` qui
 * ne porte PAS le préfixe mémoire (document usuel #22) est traité comme une note
 * sans métadonnée (`kind:"note"`, `ref:""`, `tags:[]`) — JAMAIS d'invention.
 */
export function decodeMemorySource(source: string): DecodedMemorySource {
  const fallback: DecodedMemorySource = { kind: "note", ref: "", tags: [] };
  if (typeof source !== "string" || !source.startsWith(`${MEMORY_SOURCE_PREFIX}|`)) return fallback;

  const parts = source.split("|").slice(1); // ["kind=..", "ref=..", "tags=.."]
  let kind: MemoryKind = "note";
  let ref = "";
  let tags: string[] = [];
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    const key = p.slice(0, eq);
    const val = p.slice(eq + 1);
    if (key === "kind" && isMemoryKind(val)) kind = val;
    else if (key === "ref") ref = val;
    else if (key === "tags") tags = val ? val.split(",").filter(Boolean) : [];
  }
  return { kind, ref, tags };
}
