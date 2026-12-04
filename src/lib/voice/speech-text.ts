/**
 * KelyOS — formulation pour la parole (specs/071, FR-008 niveau 1).
 *
 * Module PUR : transforme un texte affichable en texte prononçable.
 * La réponse ÉCRITE reste intacte (honnêteté) — seule la chaîne
 * envoyée au TTS est compactée : markdown, puces énumérées et
 * sauts de ligne parasites deviennent de la phrase continue.
 *
 * Bornes : le texte déjà court (< 200 car.) ressort quasi identique ;
 * aucune troncature ici — le budget de parole (`speech-budget.ts`)
 * reste la seule coupe, et elle est toujours annoncée.
 */

const MARKDOWN_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/```[\s\S]*?```/g, " "],                       // blocs de code → silence parlé
  [/`([^`]*)`/g, "$1"],                            // inline code → son contenu
  [/^#{1,6}\s+/gm, ""],                            // titres #
  [/^\s*[-*+]\s+/gm, ""],                          // puces - * +
  [/^\s*\d+[.)]\s+/gm, ""],                        // listes numérotées
  [/^\s*>\s?/gm, ""],                              // citations >
  [/\*\*([^*]+)\*\*/g, "$1"],                      // gras **x**
  [/__([^_]+)__/g, "$1"],
  [/\*([^*\n]+)\*/g, "$1"],                        // italique *x*
  [/_([^_\n]+)_/g, "$1"],
  [/~~([^~]+)~~/g, "$1"],                          // barré ~~x~~
  [/\[([^\]]+)\]\([^)]+\)/g, "$1"],               // liens [t](u) → t
  [/^\s*\|.*\|\s*$/gm, " "],                       // lignes de tableau
  [/\|/g, " "],
  [/https?:\/\/\S+/g, "lien"],                    // URLs → « lien »
];

/** Compacte un texte pour la synthèse vocale. Déterministe, sans I/O. */
export function oralizeForSpeech(text: string): string {
  let out = text ?? "";
  for (const [re, rep] of MARKDOWN_PATTERNS) out = out.replace(re, rep);
  // Ponctuation orpheline après suppression + espaces compactés.
  out = out
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, ". ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/([,.;:!?])(?=[A-ZÀ-Ý0-9])/g, "$1 ")
    .replace(/\.{2,}/g, ".")
    .trim();
  return out;
}

/**
 * FR-008 niveau 2 (specs/071, T016) — seuil déclenchant le passage
 * « oralise » par le cerveau : au-delà du budget conversation oralise
 * niveau 1 (560 car.), la réponse est reformulée par le LLM pour
 * l'oral (≤ 4 phrases) AVANT la synthèse — le texte complet reste
 * affiché tel quel (honnêteté).
 */
export const ORALIZE_LLM_MIN_CHARS = 560;

export function needsOralizeLlm(text: string, threshold = ORALIZE_LLM_MIN_CHARS): boolean {
  return oralizeForSpeech(text ?? "").length > threshold;
}

/** Prompt borné du passage oralise — renvoyé à `/api/brain/ollama`. */
export function buildOralizePrompt(text: string): { system: string; prompt: string } {
  return {
    system:
      "Tu es Kelyos. Réécris le texte suivant pour être PRONONCÉ à voix haute : " +
      "4 phrases maximum, phrases courtes et naturelles, aucune liste à puces, " +
      "aucun markdown, aucun titre. Garde toutes les informations essentielles, " +
      "supprime les détails secondaires. Réponds uniquement avec le texte oral.",
    prompt: oralizeForSpeech(text),
  };
}
