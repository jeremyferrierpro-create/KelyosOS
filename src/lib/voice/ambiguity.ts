/**
 * KelyOS — résolution d'ambiguïté conversationnelle (specs/072 FR-005).
 *
 * Module PUR : aucune I/O. Deux rôles :
 *  - `parseAmbiguityError` : extrait les noms RÉELS des candidats d'un
 *    message d'erreur serveur (« Plusieurs projets… : A, B, C ») ;
 *  - `resolveAmbiguity` : interprète la réponse de l'utilisateur à une
 *    clarification (« le premier », « coab2 », « non ») — jamais de devinette.
 */

export type AmbiguityResolution =
  | { kind: "resolved"; value: string }
  | { kind: "clarify"; prompt: string; candidates: string[] }
  | { kind: "none" };

const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

const ORDINALS: [RegExp, number][] = [
  [/^(?:le|la|l'|les)\s*(?:premier|première|premiers|premières|1er|1re|1)\b/, 0],
  [/^(?:le|la|l'|les)\s*(?:deuxième|deuxieme|deuxième|2e|2ème|2)\b/, 1],
  [/^(?:le|la|l'|les)\s*(?:troisième|troisieme|3e|3ème|3)\b/, 2],
  [/^(?:le|la|l'|les)\s*(?:quatrième|quatrieme|4e|4ème|4)\b/, 3],
  [/^(?:le|la|l'|les)\s*(?:cinquième|cinquieme|5e|5ème|5)\b/, 4],
];

const ABANDON = /^(?:non|nan|aucun|aucune|annule?r?|laisse tomber|oublie|pas celui[- ]?l[àa])\b/i;
const AFFIRM = /^(?:oui|ouais|ok|d'accord|dac|le premier|celui[- ]?l[àa]|ça|exact)/i;

/** Extrait les candidats d'un message « Plusieurs … : A, B, C. … ». */
export function parseAmbiguityError(message: string | undefined | null): string[] {
  if (!message) return [];
  const m = message.match(/plusieurs\s+\w+[^:：]*:\s*([^\.]+)\./i);
  if (!m) return [];
  return m[1].split(",").map((s) => s.trim()).filter(Boolean).slice(0, 6);
}

/**
 * Interprète la réponse à une clarification.
 * `candidates` = noms RÉELS (jamais d'ids internes).
 */
export function resolveAmbiguity(
  candidates: readonly string[],
  utterance: string,
): AmbiguityResolution {
  if (candidates.length === 0) return { kind: "none" };
  const u = utterance.trim();
  if (!u) return { kind: "none" };

  if (ABANDON.test(u)) return { kind: "none" };

  // « le premier » / « la deuxième » / « 2 » — position dans la liste réelle.
  for (const [re, idx] of ORDINALS) {
    if (re.test(norm(u)) && idx < candidates.length) {
      return { kind: "resolved", value: candidates[idx] };
    }
  }

  const un = norm(u);
  // Match exact (casse + diacritiques insensibles).
  const exact = candidates.find((c) => norm(c) === un);
  if (exact) return { kind: "resolved", value: exact };

  // Le candidat cité dans une phrase (« prends coab2 ») — le plus long
  // gagne : « coab2 » contient « coab », seule la correspondance la plus
  // spécifique est retenue.
  const quoted = candidates
    .filter((c) => {
      const cn = norm(c);
      return cn.length >= 3 && un.includes(cn);
    })
    .sort((a, b) => norm(b).length - norm(a).length);
  if (quoted.length && (!quoted[1] || norm(quoted[1]).length < norm(quoted[0]).length)) {
    return { kind: "resolved", value: quoted[0] };
  }

  // Un seul candidat : une réponse affirmative courte le confirme.
  if (candidates.length === 1 && AFFIRM.test(u)) {
    return { kind: "resolved", value: candidates[0] };
  }

  // Sinon : re-clarification bornée avec les noms réels.
  return {
    kind: "clarify",
    prompt: `Plusieurs possibilités correspondent : ${candidates.join(", ")}. Lequel choisissez-vous ?`,
    candidates: [...candidates],
  };
}
