/**
 * Mots d'arrêt vocaux (specs/057 FR-004) — reconnaissance LOCALE, jamais de LLM.
 * Une prise de parole qui n'est QU'UNE demande d'arrêt coupe la lecture en cours.
 * La correspondance est normalisée (accents, casse, espaces) et bornée : une
 * phrase longue contenant « stop » n'est PAS une interruption.
 */

const STOP_PHRASES = [
  "stop",
  "tais toi",
  "tais-toi",
  "silence",
  "chut",
  "arrête",
  "arrete",
  "attends",
  "coupe",
  "ferme-la",
  "ferme la",
  "la ferme",
] as const;

/** Normalise : minuscules, sans accents, sans ponctuation de bord, espaces simples. */
export function normalizeUtterance(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zàâäéèêëîïôöùûüç' -]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Vrai si l'énoncé ENTIER est une demande d'arrêt (borné à 4 mots). */
export function isStopCommand(text: string): boolean {
  const norm = normalizeUtterance(text);
  if (!norm || norm.split(" ").length > 4) return false;
  return STOP_PHRASES.some((p) => norm === normalizeUtterance(p));
}
