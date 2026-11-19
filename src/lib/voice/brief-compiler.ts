/**
 * Spec 060 / T022 — compilateur de brief proactif (US2, FR-007, SC-003).
 *
 * Module PUR : aucune lecture, aucune écriture, aucune date système — `asOf`
 * est injecté. Il ne DÉCIDE rien : pas d'approbation, pas d'exécution, pas de
 * relance. Son unique sortie est un contexte court et borné que la route
 * `/api/voice/brief` sert UNE fois pour énonciation vocale.
 *
 * Les faits entrants sont des notifications kernel DÉJÀ assainies par le
 * schéma (`title` ≤ 200 car., `severity`/`kind` sur listes fermées,
 * `MAX_BODY_CHARS` borné) — ce module ne recopie ni corps de document, ni
 * montant, ni adresse (même loi que `notifications/signals.ts`, FR-015).
 *
 * Zéro brief est un RÉSULTAT, pas une erreur : aucun fait urgent, ou opt-out
 * explicite, rendent `null` — l'appelant n'a alors rien à énoncer.
 */

export type BriefSeverity = "urgent" | "warning" | "info";

export interface BriefFact {
  severity: string;
  kind: string;
  title: string;
}

export interface BriefOptions {
  /** Opt-out explicite (réglages) : `false` → aucun brief, jamais imposé. */
  enabled: boolean;
  /** Borne de faits cités — au-delà, le brief dit « et N autres ». */
  maxFacts?: number;
}

export interface BriefItem {
  severity: BriefSeverity;
  kind: string;
  title: string;
}

export interface BriefResult {
  /** Jour du relevé, injecté — un brief sans date se relit faux demain. */
  asOf: string;
  factCount: number;
  /** Vrai si des faits au-delà de `maxFacts` existent : le brief le dit. */
  truncated: boolean;
  /** Les faits retenus, urgence d'abord. */
  items: BriefItem[];
  /** Phrase prête pour le TTS — courte, orale, sans jargon de schéma. */
  spoken: string;
  /** Contexte structuré pour injection dans le system prompt vocal. */
  context: string;
}

export const BRIEF_MAX_FACTS = 5;
/** Plafond de la phrase énoncée : un brief qui dépasse n'est plus un brief. */
export const BRIEF_SPOKEN_MAX_CHARS = 400;
const SEVERITY_RANK: Record<BriefSeverity, number> = { urgent: 0, warning: 1, info: 2 };

function toSeverity(s: string): BriefSeverity {
  return s === "urgent" || s === "warning" ? s : "info";
}

function clip(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one;
}

/**
 * Compile le brief. `facts` = notifications vivantes du principal
 * (urgent + warning seuls comptent — `info` n'est pas un « fait urgent »).
 */
export function compileBrief(
  facts: readonly BriefFact[],
  asOf: string,
  opts: BriefOptions,
): BriefResult | null {
  if (!opts.enabled) return null;

  const eligible = facts
    .filter((f) => f.severity === "urgent" || f.severity === "warning")
    .map((f) => ({ severity: toSeverity(f.severity), kind: f.kind, title: clip(f.title, 120) }))
    .filter((f) => f.title.length > 0)
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.title.localeCompare(b.title, "fr"));

  if (eligible.length === 0) return null;

  const maxFacts = Math.max(1, opts.maxFacts ?? BRIEF_MAX_FACTS);
  const items = eligible.slice(0, maxFacts);
  const truncated = eligible.length > items.length;
  const urgentCount = items.filter((i) => i.severity === "urgent").length;
  const warningCount = items.length - urgentCount;

  const parts: string[] = [];
  if (urgentCount > 0) parts.push(`${urgentCount} ${plural(urgentCount, "point urgent", "points urgents")}`);
  if (warningCount > 0) parts.push(`${warningCount} ${plural(warningCount, "point à surveiller", "points à surveiller")}`);
  const head = `Bonjour. Relevé du ${asOf} : ${parts.join(" et ")}`;
  const titles = items.map((i) => `- ${i.severity === "urgent" ? "Urgent" : "Attention"} : ${i.title}`);
  const tail = truncated ? `… et ${eligible.length - items.length} autre${eligible.length - items.length > 1 ? "s" : ""} dans le centre de notifications.` : "Dites par où commencer.";
  const spoken = clip(`${head}. ${titles.join(". ")}. ${tail}`, BRIEF_SPOKEN_MAX_CHARS);

  const context = [
    `Brief proactif du ${asOf} (${items.length} fait${items.length > 1 ? "s" : ""}${truncated ? `, ${eligible.length - items.length} non cité${eligible.length - items.length > 1 ? "s" : ""}` : ""}) :`,
    ...titles,
    "Ce brief est informatif : aucune action n'est approuvée ni exécutée par sa lecture.",
  ].join("\n");

  return { asOf, factCount: items.length, truncated, items, spoken, context };
}
