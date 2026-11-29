/**
 * specs/079 — catalogue de skills documentaires DÉCLARATIF.
 *
 * Distinct de `/api/skills` (index AIDF d'exécution) : ici ce sont des
 * RÈGLES RÉDACTIONNELLES injectées dans les prompts doc — données
 * versionnées dans le dépôt, validées zod au chargement (R-5).
 * Le format accueille déjà la famille `ui-ux` (spec 080) sans refonte.
 */
import { z } from "zod";

const docSkillSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+$/),
  family: z.enum(["redaction", "gabarit", "metier", "ui-ux"]),
  title: z.string().min(3).max(120),
  /** Règles injectées dans le prompt — bornées, jamais de code. */
  body: z.string().min(20).max(2_000),
  /** Chemins de docs concernés ; `"*"` = tous les documents LLM. */
  appliesTo: z.array(z.string().min(1).max(120)).min(1),
});

export type DocSkill = z.infer<typeof docSkillSchema>;

export const DOC_SKILLS: readonly DocSkill[] = [
  {
    id: "redaction.regles-claires",
    family: "redaction",
    title: "Rédaction claire et actionnable",
    body:
      "Rédige en français, phrases courtes. Chaque affirmation est vérifiable : " +
      "préfère les critères mesurables aux adjectifs. Pas de jargon sans définition, " +
      "pas de promesse non couverte par le brief. Structure chaque section en " +
      "sous-parties `###` quand elle dépasse 3 paragraphes.",
    appliesTo: ["*"],
  },
  {
    id: "redaction.honnetete",
    family: "redaction",
    title: "Honnêteté documentaire",
    body:
      "Ne présente jamais comme décidé ce qui est une hypothèse : marque les " +
      "hypothèses `[HYPOTHÈSE]`, les points ouverts `[À CONFIRMER]`. Un document " +
      "qui ignore ses incertitudes est un document qui ment.",
    appliesTo: ["*"],
  },
  {
    id: "gabarit.cdc",
    family: "gabarit",
    title: "Gabarit CDC professionnel",
    body:
      "Le CDC suit l'ordre : vision → périmètre → acteurs → parcours → " +
      "fonctionnel détaillé → données → interfaces → règles → intégrations → " +
      "sécurité → performance → charte → contraintes → planning → recette. " +
      "Chaque fonctionnalité a un identifiant F-### et des critères " +
      "d'acceptation testables.",
    appliesTo: ["docs/cdc.md", "docs/spec.md"],
  },
  {
    id: "metier.devis",
    family: "metier",
    title: "Devis indicatif, jamais contractuel",
    body:
      "Le devis est autonome et indicatif : fourchettes de jours et de budget, " +
      "aucun montant ferme, aucune référence client, aucune clause contractuelle. " +
      "Le périmètre exclu est listé explicitement.",
    appliesTo: ["docs/devis.md"],
  },
] as const;

// Validation zod au chargement — un skill invalide casse le module,
// jamais un prompt silencieusement appauvri.
for (const skill of DOC_SKILLS) docSkillSchema.parse(skill);

/** Skills applicables à un chemin de doc (`"*"` inclus). */
export function skillsForDoc(docPath: string): DocSkill[] {
  return DOC_SKILLS.filter((s) => s.appliesTo.includes("*") || s.appliesTo.includes(docPath));
}

const PROMPT_BLOCK_MAX = 4_000;

/**
 * Bloc `<skills>` borné injecté dans le prompt. Les skills les plus
 * spécifiques (chemin exact) passent avant les génériques (`*`) ;
 * le tout est tronqué à PROMPT_BLOCK_MAX — le prompt reste borné.
 */
export function skillsPromptBlock(docPath: string): string {
  const specific = DOC_SKILLS.filter((s) => s.appliesTo.includes(docPath) && !s.appliesTo.includes("*"));
  const generic = DOC_SKILLS.filter((s) => s.appliesTo.includes("*"));
  const parts: string[] = [];
  let used = 0;
  for (const s of [...specific, ...generic]) {
    const chunk = `[${s.id}] ${s.title} : ${s.body}`;
    if (used + chunk.length + 1 > PROMPT_BLOCK_MAX) break;
    parts.push(chunk);
    used += chunk.length + 1;
  }
  return parts.length ? `<skills>\n${parts.join("\n")}\n</skills>` : "";
}
