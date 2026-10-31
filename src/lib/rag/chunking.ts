/**
 * Feature 007 (PHASE MOTEUR 22) — chunking **déterministe**.
 *
 * Normalise le texte (NFC, blancs pliés) puis le découpe en fragments
 * reproductibles par fenêtre de mots avec recouvrement. Le comptage repose sur
 * l'**approximation déclarée** `approxTokens` (aucun tokenizer exact pour le
 * modèle local — spec Edge Cases). Garantie : même entrée → mêmes fragments
 * (testable), progression stricte (pas de boucle infinie), couverture totale.
 */
import { approxTokens } from "./config";

export interface ChunkParams {
  chunkTokens: number;
  chunkOverlapPct: number;
}

/** Normalise : composition unicode NFC, blanc plié en un seul espace, trim. */
export function normalize(text: string): string {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

/**
 * Découpe `text` en fragments déterministes. Retourne `[]` pour un contenu vide
 * ou non exploitable (l'appelant traduit cela en issue `empty`).
 */
export function chunk(text: string, params: ChunkParams): { chunkIndex: number; text: string; approxTokens: number }[] {
  const normalized = normalize(text);
  if (!normalized) return [];

  const targetChars = Math.max(1, params.chunkTokens * 4); // inverse de approxTokens (~4 car/token)
  const overlapChars = Math.floor((targetChars * Math.min(50, Math.max(0, params.chunkOverlapPct))) / 100);
  const words = normalized.split(" ");

  const out: { chunkIndex: number; text: string; approxTokens: number }[] = [];
  let i = 0;
  let idx = 0;

  while (i < words.length) {
    const piece: string[] = [];
    let len = 0;
    let j = i;
    while (j < words.length && (len === 0 || len + words[j].length + 1 <= targetChars)) {
      piece.push(words[j]);
      len += piece.length === 1 ? words[j].length : words[j].length + 1;
      j++;
    }
    const textJoined = piece.join(" ");
    out.push({ chunkIndex: idx++, text: textJoined, approxTokens: approxTokens(textJoined) });

    if (j >= words.length) break;

    // Recouvrement : on re-prend les mots de fin dont le cumul ≈ overlapChars,
    // tout en garantissant une avance STRICTE (i_new > i) pour la terminaison.
    let back = 0;
    let backChars = 0;
    let k = j - 1;
    while (k > i && backChars + words[k].length + 1 <= overlapChars) {
      backChars += words[k].length + 1;
      back++;
      k--;
    }
    i = Math.max(i + 1, j - back);
  }

  return out;
}
