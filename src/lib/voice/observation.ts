/**
 * KelyOS — détection de corrections observées (specs/064 FR-014, T010).
 *
 * Module PUR : à partir d'une utterance, extrait le FAIT que l'utilisateur
 * vient de corriger (« non, je voulais dire X », « je t'ai déjà dit X »,
 * « corrige : X », « en fait je préfère X »). Le résultat ne devient un
 * souvenir QU'APRÈS proposition #09 — jamais d'apprentissage silencieux.
 *
 * Volontairement étroit : seuls les marqueurs de correction explicites
 * comptent. Une phrase ordinaire ne doit jamais déclencher une proposition.
 */

export type ObservationCategory = "fait" | "preference";

export interface ObservationCandidate {
  /** Contenu corrigé, borné — ce qui sera proposé à la mémorisation. */
  fact: string;
  category: ObservationCategory;
}

const OBSERVE_MIN = 8;
const OBSERVE_MAX = 500;

const PREFERENCE_MARK = /^(?:j'aime|je préfère|je déteste|mon équipe préfère|j'adore|je veux)\b/i;
// Non ancré : « non, je préfère … » porte le marqueur dans le segment corrigé.
const PREFERENCE_ANYWHERE = /(?:j'aime|je préfère|je déteste|mon équipe préfère|j'adore)\b/i;

const CORRECTION_RES: RegExp[] = [
  // « je t'ai déjà dit/expliqué/précisé que … »
  /\bje t'ai déjà (?:dit|expliqué|précisé|rappelé)\b[,:]?\s*(?:que\s+|de\s+)?(.+)/i,
  // « non, je voulais dire … », « nan en fait c'est … », « non plutôt … »
  /\b(?:non|nan)\b[,.!]?\s+(?:je (?:voulais|veux|parlais|dis|demande|préfère)|en fait|plut[oô]t)\b[,:]?\s*(.+)/i,
  // « corrige : … », « corrige que … », « rectifie … »
  /\b(?:corrige[rz]?|rectifie[rz]?)\b\s*:?\s*(?:que\s+|de dire\s+|en disant\s+)?(.+)/i,
  // « en fait je voulais/préfère … » (exige un marqueur de volonté —
  // « en fait c'est normal » ne déclenche rien)
  /\ben fait\b[,:]?\s+(?:je (?:voulais|veux|préfère|demande)|c'est plut[oô]t)\b[,:]?\s*(.+)/i,
];

function cleanFact(raw: string): string {
  return raw.replace(/[.!?]+$/, "").replace(/\s+/g, " ").trim().slice(0, OBSERVE_MAX);
}

/**
 * Extrait un candidat d'observation depuis une utterance — `null` si la
 * phrase n'est pas une correction explicite. Le `fact` retourné est le
 * contenu corrigé (jamais le marqueur), catégorie `preference` si le
 * contenu corrigé exprime une préférence.
 */
export function extractObservation(text: string): ObservationCandidate | null {
  const t = text.trim();
  if (t.length < OBSERVE_MIN) return null;
  for (const re of CORRECTION_RES) {
    const m = t.match(re);
    if (!m?.[1]) continue;
    const fact = cleanFact(m[1]);
    if (fact.length < OBSERVE_MIN) continue;
    return { fact, category: PREFERENCE_MARK.test(fact) || PREFERENCE_ANYWHERE.test(m[0]) ? "preference" : "fait" };
  }
  return null;
}

/** Seuil de corrections similaires avant proposition #09 (spec : « X 3 fois »). */
export const OBSERVE_THRESHOLD = 2;
