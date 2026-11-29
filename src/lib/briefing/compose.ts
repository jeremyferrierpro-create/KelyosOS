/**
 * specs/070 (R-4) — synthèse bornée par familles de sources.
 *
 * Fini le prompt fourre-tout : chaque section reçoit UNIQUEMENT les faits
 * de sa famille + les marqueurs d'indisponibilité. Aucun souvenir mémoire
 * n'est injecté ici (les routes /api/brain/* ne reçoivent que ce prompt).
 * Une famille en erreur produit une section `ok:false` nommée — le modèle
 * ne peut pas la combler d'exemples.
 */
import { callGovernedRoute, type GovernedIdentity } from "@/lib/kernel/governed-route";
import { MAX_FACTS_CHARS, MAX_SECTIONS, MAX_SPOKEN_CHARS, type BriefingFacts, type BriefingKind, type BriefingSection, type SourceReport } from "./types";

const ANTI_INVENTION =
  "Règle anti-invention ABSOLUE : chaque phrase doit citer une donnée fournie. " +
  "Section « AUCUNE/VIDE/erreur » = dis-le, ne la remplace JAMAIS par un exemple. " +
  "Si tu ne peux rien affirmer, réponds sobrement.";

interface SectionSpec {
  key: string;
  title: string;
  /** familles de `facts` injectées dans ce prompt */
  families: string[];
  instructions: string;
}

const BRIEFING_SECTIONS: SectionSpec[] = [
  {
    key: "courrier", title: "Courrier & notifications",
    families: ["mails", "notifications"],
    instructions:
      "Mails : cite les SUJETS les plus importants/non lus (max 5), phrases courtes. " +
      "Notifications internes : signale ce qui demande une action ou une décision. ",
  },
  {
    key: "journee", title: "Agenda & priorités",
    families: ["agenda", "crm", "erp", "atelier"],
    instructions:
      "Agenda du jour (heures, titres). Si pertinent : état du pipeline commercial, " +
      "chiffres financiers marquants, avancement des projets Atelier. ",
  },
  {
    key: "priorite", title: "Priorité du jour",
    families: ["mails", "agenda", "notifications", "crm"],
    instructions:
      "UNE action concrète et comment l'atteindre (ex. « répondre au mail X avant 10h »). " +
      "Recommandation professionnelle : quoi traiter en premier et pourquoi. ",
  },
];

const DEBRIEFING_SECTIONS: SectionSpec[] = [
  {
    key: "bilan", title: "Bilan de la journée",
    families: ["agenda", "mails", "notifications", "journee"],
    instructions:
      "Ce qui s'est passé : réunions/agenda, mails traités ou en attente, notifications. ",
  },
  {
    key: "resultats", title: "Résultats & avancement",
    families: ["crm", "erp", "atelier"],
    instructions:
      "Avancement commercial (pipeline), indicateurs financiers si présents, " +
      "état des projets Atelier. ",
  },
  {
    key: "demain", title: "Pour demain",
    families: ["agenda", "mails", "notifications", "crm", "journee"],
    instructions:
      "Points à anticiper : échéances, mails non lus à traiter, actions en suspens. ",
  },
];

function factsFor(facts: BriefingFacts, families: string[]): string {
  const sub: Record<string, unknown> = {};
  for (const f of families) if (facts[f] !== undefined) sub[f] = facts[f];
  return JSON.stringify(sub).slice(0, MAX_FACTS_CHARS);
}

async function synthesizeSection(
  identity: GovernedIdentity, kind: BriefingKind, localDate: string,
  spec: SectionSpec, facts: BriefingFacts,
): Promise<BriefingSection> {
  const role = kind === "briefing" ? "briefing matinal" : "débriefing de fin de journée";
  const prompt = [
    `${role} — section « ${spec.title} » (${localDate}). Ton professionnel et percutant, comme un point avec ton chef — pas un chatbot.`,
    ANTI_INVENTION,
    spec.instructions,
    "Format oral : 2-4 phrases, zéro markdown, zéro excuse, zéro liste à puces.",
    `DONNÉES : ${factsFor(facts, spec.families)}`,
  ].join("\n").slice(0, 3900);

  const brain = await callGovernedRoute(identity, "/api/brain/ollama", "POST", {
    system:
      `Tu es Kelyos, le clone numérique de l'utilisateur. ${role} honnête. ` +
      "Tu ne mentionnes QUE ce qui figure dans les données — aucune déduction, aucun nom inventé.",
    prompt,
    role: "converse",
  });
  if (!brain.ok) {
    return { key: spec.key, title: spec.title, text: "", ok: false, error: (brain.error ?? `HTTP ${brain.status}`).slice(0, 200) };
  }
  const text = String(
    (brain.data as { text?: string; answer?: string; reply?: string })?.text
    ?? (brain.data as { answer?: string })?.answer
    ?? (brain.data as { reply?: string })?.reply ?? "",
  ).trim().slice(0, 1200);
  return text
    ? { key: spec.key, title: spec.title, text, ok: true }
    : { key: spec.key, title: spec.title, text: "", ok: false, error: "réponse vide" };
}

export interface Composed {
  sections: BriefingSection[];
  /** Texte oral final : sections jointes, borné. */
  spoken: string;
  model: string;
  anyOk: boolean;
}

/** Compose le briefing ou le débriefing — au plus MAX_SECTIONS appels bornés. */
export async function composeBriefing(
  identity: GovernedIdentity, kind: BriefingKind, localDate: string, facts: BriefingFacts,
): Promise<Composed> {
  const specs = (kind === "briefing" ? BRIEFING_SECTIONS : DEBRIEFING_SECTIONS).slice(0, MAX_SECTIONS);
  const sections: BriefingSection[] = [];
  for (const spec of specs) {
    sections.push(await synthesizeSection(identity, kind, localDate, spec, facts));
  }
  const okTexts = sections.filter((s) => s.ok && s.text).map((s) => s.text);
  const failed = sections.filter((s) => !s.ok).length;
  const spoken = (
    (okTexts.length ? okTexts.join(" ") : "")
    + (failed ? ` ${failed} section(s) indisponible(s) — sources concernées signalées dans le rapport.` : "")
  ).trim().slice(0, MAX_SPOKEN_CHARS);
  return { sections, spoken, model: "converse", anyOk: okTexts.length > 0 };
}

/** Rapport sources → résumé compact pour l'UI. */
export function sourcesSummary(sources: SourceReport[]): string {
  const down = sources.filter((s) => !s.ok).map((s) => s.label);
  return down.length ? `Sources indisponibles : ${down.join(", ")}` : "Toutes les sources sont disponibles.";
}
