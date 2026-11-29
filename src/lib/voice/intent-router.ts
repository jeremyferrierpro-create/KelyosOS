/**
 * KelyOS — couche d'intention pré-LLM (specs/071, FR-001/FR-002).
 *
 * Module PUR : classe une transcription en intention bornée AVANT tout
 * appel au LLM conversationnel. Déterministe — un lexique de motifs
 * scorés, jamais de ML non mesuré. Chaque décision est auditable :
 * `matched` nomme les motifs qui ont voté, `confidence` reflète le score.
 *
 * Fail-safe (FR-001) : une intention incertaine retombe sur
 * `conversation` — JAMAIS sur une action. Les intentions `action.*`
 * exigent un score supérieur au seuil action ; en dessous, la phrase
 * part en conversation même si des motifs action ont matché faiblement.
 */

export type VoiceIntent =
  | "control.stop"
  | "action.app"
  | "action.system"
  | "meta.briefing"
  | "meta.debriefing"
  | "meta.memory"
  | "create.content"
  | "question.knowledge"
  | "conversation";

export type VoiceRoute =
  | "local"        // contrôle local, aucune I/O (stop)
  | "catalog"      // catalogue #09 / toolcall-bridge
  | "briefing"     // artefacts briefing/débriefing (spec 070)
  | "memory"       // coffre mémoire (spec 068)
  | "brain"        // cerveau converse (/api/brain/ollama)
  | "brain-content"// cerveau avec prompt de formulation
  | "converse";    // conversation générale

export interface IntentDecision {
  intent: VoiceIntent;
  /** 0..1 — monotone du score de motifs. */
  confidence: number;
  /** Ids des motifs qui ont matché — auditabilité FR-001. */
  matched: readonly string[];
  /** Extraction légère bornée (app, query, sujet). */
  params: Record<string, string>;
  route: VoiceRoute;
}

export const VOICE_INTENTS: readonly VoiceIntent[] = [
  "control.stop",
  "action.app",
  "action.system",
  "meta.briefing",
  "meta.debriefing",
  "meta.memory",
  "create.content",
  "question.knowledge",
  "conversation",
];

/** Seuils de score (somme des poids des motifs matchés, plafonnée à 3). */
export const INTENT_THRESHOLDS = { action: 1.6, meta: 1.2, default: 0 } as const;

const MAX_PARAM_KEYS = 8;
const MAX_PARAM_VALUE = 120;

interface Motif {
  id: string;
  weight: number;
  re: RegExp;
}

/**
 * Lexique borné FR (prioritaire). Chaque intention = motifs scorés ;
 * l'ordre d'évaluation n'importe pas, le score décide — une phrase peut
 * matcher plusieurs intentions, la plus forte gagne, l'égalité → la
 * première déclarée (ordre = priorité : contrôle > action > méta >
 * création > question > conversation).
 */
const INTENT_MOTIFS: ReadonlyArray<{ intent: VoiceIntent; route: VoiceRoute; motifs: readonly Motif[] }> = [
  {
    intent: "control.stop",
    route: "local",
    motifs: [
      { id: "stop.exact", weight: 3, re: /^(?:stop|arr[êe]te|tais[- ]toi|silence|taisez[- ]vous|coupe|n[’']en parle plus|oublie ce que tu (?:dis|disais))[.!…\s]*$/i },
      { id: "stop.verb", weight: 1.4, re: /(?:arr[êe]te|stoppe|coupe|interromps|tais[- ]toi)\s+(?:de\s+parler|la parole|la r[ée]ponse|[çc]a|tout)/i },
    ],
  },
  {
    intent: "action.app",
    route: "catalog",
    motifs: [
      { id: "app.open", weight: 2, re: /^(?:ouvre|ouvrir|lance|affiche|montre|d[ée]marre)\s+(?:l['’]app(?:lication)?\s+|le\s+|la\s+|les\s+|moi\s+|nous\s+)?\S/i },
      { id: "app.close", weight: 1.8, re: /^(?:ferme|fermer|quitte|referme|cache)\s+(?:l['’]app(?:lication)?\s+|le\s+|la\s+|les\s+)?\S/i },
      { id: "app.any", weight: 1, re: /\b(?:application|logiciel|programme|fen[êe]tre|bureau)\b/i },
    ],
  },
  {
    intent: "action.system",
    route: "catalog",
    motifs: [
      { id: "sys.power", weight: 2, re: /(?:[ée]teins?|arr[êe]te|red[ée]marre|reboot|veille|suspend)[\s\S]{0,20}(?:ordinateur|machine|syst[èe]me|pc|kelyos)/i },
      { id: "sys.info", weight: 2.2, re: /(?:[ée]tat des moteurs|[ée]tat du syst[èe]me|syst[èe]me|diagnostic|sant[ée] du|version de kelyos|qui es[- ]tu|ton nom)/i },
      { id: "sys.envs", weight: 1.6, re: /environnements?\b/i },
    ],
  },
  {
    intent: "meta.briefing",
    route: "briefing",
    motifs: [
      { id: "brief.word", weight: 1.6, re: /\bbriefings?\b/i },
      { id: "brief.gen", weight: 1.2, re: /(?:refais|refaire|r[ée]g[ée]n[èe]re|nouveau|nouvelle|mets?\s*[àa]\s*jour|force|relance)[\s\S]{0,30}brief/i },
      { id: "brief.read", weight: 1, re: /(?:brief|point|r[ée]sum[ée]|actualit[ée]s?)\s+(?:du\s+jour|de\s+la\s+journ[ée]e|du\s+matin|maintenant)/i },
    ],
  },
  {
    intent: "meta.debriefing",
    route: "briefing",
    motifs: [
      { id: "debrief.word", weight: 2, re: /d[ée]brief|bilan de la (?:journ[ée]e|soir[ée]e)|r[ée]capitulatif/i },
      { id: "debrief.gen", weight: 1.2, re: /(?:fais|g[ée]n[èe]re|lance|refais|montre)[\s\S]{0,25}(?:bilan|d[ée]brief|r[ée]cap)/i },
    ],
  },
  {
    intent: "meta.memory",
    route: "memory",
    motifs: [
      // specs/072 — « note » n'est un verbe mémoire que dans « note que » :
      // « crée une note » est une action apps, pas un souvenir.
      { id: "mem.remember", weight: 2, re: /(?:(?:souviens[- ]toi|souviens toi|m[ée]morise|memorise|retiens)\s+(?:que\s+|bien\s+que\s+)?|note\s+que\s+)/i },
      { id: "mem.forget", weight: 2, re: /(?:oublie\w*|oubli)\s+(?:que\s+|le\s+|la\s+|les\s+|mon\s+|ma\s+|mes\s+)?/i },
      { id: "mem.recall", weight: 1.8, re: /(?:que sais[- ]tu|que retiens[- ]tu|rappelle[- ]moi|qu'as[- ]tu retenu|ta m[ée]moire|ce que tu (?:as |sais )?m[ée]moris[ée])/i },
    ],
  },
  {
    intent: "create.content",
    route: "brain-content",
    motifs: [
      { id: "create.verb", weight: 1.8, re: /(?:r[ée]dige|[ée]cris|cr[ée]e|cr[ée]er|compose|[ée]labore|produis|fais[- ]moi)\s+(?:un|une|le|la|moi\s+un|moi\s+une|quelques)?\s*(?:texte|document|lettre|mail|message|rapport|note|r[ée]sum[ée]|article|page|site|code|programme|script)/i },
      { id: "create.noun", weight: 1, re: /\b(?:document|lettre|rapport|article|site web|page web)\b.{0,30}(?:pour|sur|concernant|[ée]crits?)/i },
    ],
  },
  {
    intent: "question.knowledge",
    route: "catalog",
    motifs: [
      { id: "q.search", weight: 1.8, re: /(?:recherche|cherche|m[ée]t[ée]o|meteo|actualit[ée]|news|qui est|quel est|quelle est|comment|pourquoi|quand est|o[ùu] est|d[ée]finition)/i },
      { id: "q.fact", weight: 1, re: /\?\s*$/ },
    ],
  },
];

const ROUTE_OF: Record<VoiceIntent, VoiceRoute> = {
  "control.stop": "local",
  "action.app": "catalog",
  "action.system": "catalog",
  "meta.briefing": "briefing",
  "meta.debriefing": "briefing",
  "meta.memory": "memory",
  "create.content": "brain-content",
  "question.knowledge": "catalog",
  conversation: "converse",
};

const isAction = (i: VoiceIntent) => i === "action.app" || i === "action.system";
const isMeta = (i: VoiceIntent) => i.startsWith("meta.");

function confidenceOf(score: number): number {
  return Math.min(1, score / 3);
}

/** Extraction légère : premier groupe capturant après verbe+déterminants. */
function extractParams(intent: VoiceIntent, t: string): Record<string, string> {
  const params: Record<string, string> = {};
  if (intent === "action.app" || intent === "action.system") {
    const m = t.match(/(?:ouvre|ouvrir|lance|affiche|montre|d[ée]marre|ferme|fermer|quitte|referme|cache)\s+(?:l['’]app(?:lication)?\s+|le\s+|la\s+|les\s+|moi\s+|nous\s+|des\s+|des\s+|du\s+|de\s+)?(.+?)[.!?…]*$/i);
    if (m?.[1]) params.target = m[1].trim().slice(0, MAX_PARAM_VALUE);
  } else if (intent === "question.knowledge" || intent === "create.content") {
    const m = t.match(/(?:recherche|cherche|r[ée]dige|[ée]cris|cr[ée]e|compose|sur|concernant|pour)\s+(.+?)[.!?…]*$/i);
    if (m?.[1]) params.q = m[1].trim().slice(0, MAX_PARAM_VALUE);
  } else if (intent === "meta.memory") {
    const m = t.match(/(?:sur|de|[àa] propos de|concernant)\s+(.+?)[.!?…]*$/i);
    if (m?.[1]) params.subject = m[1].trim().slice(0, MAX_PARAM_VALUE);
  }
  return params;
}

/**
 * Classe un énoncé transcrit. Déterministe : même entrée → même sortie.
 * `now` est accepté pour la symétrie du contrat (non utilisé en v1 —
 * aucune intention n'est temporelle).
 */
export function classifyIntent(transcript: string, ctx?: { now?: Date }): IntentDecision {
  void ctx; // réservé aux intentions temporelles (aucune en v1 — data-model)
  const t = (transcript ?? "").trim();
  if (!t) {
    return { intent: "conversation", confidence: 0, matched: [], params: {}, route: "converse" };
  }

  // Score par intention : somme des poids des motifs matchés, plafonnée.
  const scored = INTENT_MOTIFS.map(({ intent, route, motifs }) => {
    const matched: string[] = [];
    let score = 0;
    for (const mo of motifs) {
      if (mo.re.test(t)) {
        matched.push(mo.id);
        score += mo.weight;
      }
    }
    return { intent, route, matched, score: Math.min(score, 3) };
  }).filter((s) => s.score > 0)
    // Tri : score décroissant ; égalité → ordre de déclaration (priorité).
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best) {
    return { intent: "conversation", confidence: 0, matched: [], params: {}, route: "converse" };
  }

  const confidence = confidenceOf(best.score);
  const threshold = isAction(best.intent) ? INTENT_THRESHOLDS.action
    : isMeta(best.intent) ? INTENT_THRESHOLDS.meta
    : INTENT_THRESHOLDS.default;

  // Fail-safe FR-001 : sous le seuil de sa classe → conversation.
  // Une action exige PLUS de preuve qu'une conversation : on ne devine
  // jamais une action à fort impact sur une correspondance faible.
  if (best.score < threshold) {
    return { intent: "conversation", confidence, matched: best.matched, params: {}, route: "converse" };
  }

  const params = extractParams(best.intent, t);
  const bounded: Record<string, string> = {};
  for (const [k, v] of Object.entries(params).slice(0, MAX_PARAM_KEYS)) {
    bounded[k] = v.slice(0, MAX_PARAM_VALUE);
  }

  return {
    intent: best.intent,
    confidence,
    matched: best.matched,
    params: bounded,
    route: ROUTE_OF[best.intent] ?? "converse",
  };
}
