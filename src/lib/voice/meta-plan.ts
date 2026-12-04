/**
 * KelyOS — méta-cognition vocale bornée (specs/071, FR-003, T009).
 *
 * Détecte les demandes multi-étapes (« d'abord X puis Y », « ouvre le CRM
 * ensuite crée une note ») et les décompose en sous-buts exécutables.
 * Chaque étape est rejouée dans le pipeline vocal gouverné (intention →
 * action #09 / lecture directe) et journalisée — jamais d'exécution
 * multi-étapes sans trace.
 *
 * Pourquoi pas `planMission` (/api/planner/mission) : ses étapes sont des
 * appels d'outils d'orchestration (tool+args), pas des énoncés vocaux —
 * non traduisibles en intentions #09 sans mapping dédié. Le « planner
 * gouverné existant quand pertinent » ne l'est pas ici : la décomposition
 * déterministe + le pipeline gouverné par étape couvrent FR-003 sans
 * court-circuiter l'admission.
 *
 * Module PUR : aucune I/O, aucun état.
 */

/** Connecteurs de séquencement — déclenchent la détection. */
const SEQ_RE =
  /(?:,?\s*(?:puis|ensuite|après(?:\s+(?:cela|ça|quoi))?|et ensuite|et après|d'abord|enfin|finalement|et puis)\b[,;]?\s*)/gi;

/** Marqueurs disqualifiants : la phrase n'est pas une suite d'actions. */
const NOT_MULTISTEP_RE =
  /^(?:quel|quelle|qui|quoi|pourquoi|comment|combien|quand|où|est-ce|peux-tu me (?:dire|rappeler)|raconte)/i;

/**
 * `true` si l'énoncé enchaîne au moins deux actions reliées par un
 * connecteur de séquencement. Conservateur : une seule conjonction « et »
 * ou une virgule ne suffit pas — il faut un marqueur temporel explicite.
 */
export function detectMultiStep(text: string): boolean {
  const t = (text ?? "").trim();
  if (t.length < 12 || NOT_MULTISTEP_RE.test(t)) return false;
  const hits = t.match(SEQ_RE);
  return (hits?.length ?? 0) >= 1 && splitVoiceSteps(t).length >= 2;
}

/**
 * Découpe l'énoncé en sous-buts ordonnés (≤ 4, ≥ 4 car. chacun).
 * Les fragments trop courts ou vides sont fusionnés au précédent —
 * jamais d'étape creuse exécutée.
 */
export function splitVoiceSteps(text: string): string[] {
  const parts = (text ?? "")
    .split(SEQ_RE)
    .map((s) => s.replace(/^[,.;\s]+|[,.;\s]+$/g, "").trim())
    .filter((s) => s.length >= 4);
  if (parts.length < 2) return parts.length ? [parts[0]] : [];
  const steps: string[] = [];
  for (const p of parts) {
    const prev = steps[steps.length - 1];
    if (prev !== undefined && p.length < 8) {
      steps[steps.length - 1] = `${prev} ${p}`;
    } else {
      steps.push(p);
    }
  }
  return steps.slice(0, 4);
}
