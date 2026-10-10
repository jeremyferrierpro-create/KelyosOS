// @kelyos/router — deterministic intent router (FOUNDATION-01).
// ABSOLUTE RULE: DIRECT_ACTION / DATA_QUERY => no LLM. This module never
// touches the network and never calls a model; it only produces a decision.

import type { Intent, RouteKind, TaskClass } from "@kelyos/contracts";

export interface RouteDecision extends Intent {
  normalized: string;
}

/** Pure French normalization: fold accents, lowercase, collapse whitespace. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, " ")
    .replace(/[^a-z0-9\s+\-*/().,%?:!\u00c0-\u024f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const L4_PATTERNS: RegExp[] = [
  /\bsupprim\w*/,
  /\beffac\w*/,
  /\bdetruis?\b|\bdetruire\b/,
  /\bpaie\b|\bpayer\b|\bpaye\b|\brembourse\w*/,
  /\benvoyer?\b|\benvoie\b|\benvois\b/,
  /\bvalide\b.*\benvo/,
  /\bdeploie\b|\bdeployer\b/,
  /\becrase\w*/,
  /\bannule\b.*\bfacture\b/,
  /\bsuppression\b/,
  /\bfacture\b.*\b(envoie|paiement|payer)\b/,
];

const L0_DIRECT_PATTERNS: RegExp[] = [
  /quelle heure/,
  /heure est-il/,
  /\bheure\b.*\b(est|actuelle)\b/,
  /quel jour/,
  /date (d aujourd hui|du jour|actuelle)/,
  /\baujourd hui\b.*\b(date|jour)\b/,
  /^(calcule|combien font|additionne|convertis|quel est le resultat de)/,
  /statut (du |de )?systeme/,
  /etat du systeme/,
  /sante du systeme/,
  /^(bonjour|bonsoir|salut|hello|aide|help|liste les outils)\b/,
  /ouvre .*tableau de bord/,
  /^(teste?|ping)\b/,
];

const ARITHMETIC_ONLY = /^[\d\s+\-*/().,%]+$/;

const L0_DATA_PATTERNS: RegExp[] = [
  /\bliste\w*\b.*\b(clients?|factures?|devis|commandes?|stocks?|produits?|projets?|tickets?|fournisseurs?|paiements?)\b/,
  /\b(affiche|montre|donne|retrouve|cherche|recherche|trouve)\w*\b.*\b(clients?|factures?|devis|commandes?|stocks?|produits?|projets?|factures? impayees?|tickets?)\b/,
  /\bfactures?\b.*\b(dupont|de dupont|impayees?|client)\b/,
  /\bniveau(x)?\b.*\bstock\b/,
  /\b(solde|chiffre d affaires|ca)\b/,
];

const L1_PATTERNS: RegExp[] = [
  /\bcree\b.*\bbrouillon\b/,
  /\bcreer\b.*\bbrouillon\b/,
  /\bplanifie\b/,
  /\brappelle?-?moi\b/,
  /\brappel\b/,
  /\bbudget\b/,
  /\bprepare\b.*\b(ordre du jour|planning|reunion)\b/,
  /\bajoute\b.*\btache\b/,
  /\bworkflow\b.*\blocal\b/,
];

const L3_PATTERNS: RegExp[] = [
  /\bmodele externe\b/,
  /\bmodele cloud\b/,
  /\b(externe|cloud)\b.*\b(modele|ia|intelligence)\b/,
  /\b(gpt|claude|gemini|openrouter)\b/,
  /\bllama3\.1:8b\b/,
  /\bmodele (lourd|8b|70b)\b/,
  /\benvoie\b.*\b(cloud|externe)\b/,
];

const L2_PATTERNS: RegExp[] = [
  /\banalyse\b/,
  /\bresume\b|\bresumer\b/,
  /\bsynthese\b/,
  /\bexplique\b|\bexpliquer\b/,
  /\bgenere\b|\bgenerer\b/,
  /\bredige\b|\brediger\b/,
  /\binterprete\b/,
  /\bvision\b|\bimage\b|\bscreenshot\b|\bcapture\b/,
  /\bdocument\b.*\b(analyse|resume|synthese)\b/,
  /\bcontrat\b.*\b(resume|analyse|clause)\b/,
  /\bcode\b.*\b(genere|complete|explique)\b/,
];

const AMBIGUOUS_PATTERNS: RegExp[] = [
  /^prepare .*truc\b/,
  /^fais quelque chose\b/,
  /^(le truc de demain|prepare le truc)\b/,
  /^\s*(oui|non|peut-etre)\s*$/,
];

function matchAny(patterns: RegExp[], text: string): boolean {
  return patterns.some((p) => p.test(text));
}

/**
 * Deterministic routing. Priority: L4 (human approval) > L3 (explicit
 * external) > L0 direct/data > L1 local > L2 local AI > CLARIFY > REFUSE.
 */
export function routeIntent(rawInput: string): RouteDecision {
  const normalized = normalize(rawInput);
  const decide = (
    taskClass: TaskClass,
    kind: Intent["kind"],
    route: RouteKind,
    aiRequired: boolean,
    requiresApproval: boolean,
    confidence: number,
    reason: string,
  ): RouteDecision => ({ kind, confidence, route, taskClass, aiRequired, requiresApproval, reason, normalized });

  if (!normalized) {
    return decide("L1_LOCAL", "AMBIGUOUS", "CLARIFY", false, false, 0.4, "EMPTY_INPUT");
  }

  // L4 first: destructive / sensitive / external-effect actions need a human.
  if (matchAny(L4_PATTERNS, normalized)) {
    return decide("L4_HUMAN_APPROVAL", "SENSITIVE", "CORE_TOOL", false, true, 0.92, "SENSITIVE_ACTION_REQUIRES_APPROVAL");
  }

  // L3: explicit external AI request.
  if (matchAny(L3_PATTERNS, normalized)) {
    return decide("L3_EXTERNAL_AI", "DETERMINISTIC", "LLM_PLAN", true, false, 0.9, "EXPLICIT_EXTERNAL_AI");
  }

  // L0 direct: clock / calc / status / navigation — never a model.
  if (matchAny(L0_DIRECT_PATTERNS, normalized) || (ARITHMETIC_ONLY.test(normalized) && /\d/.test(normalized))) {
    const reason = ARITHMETIC_ONLY.test(normalized) && /\d/.test(normalized) ? "DIRECT_CALC" : "DIRECT_ACTION";
    return decide("L0_DIRECT", "DETERMINISTIC", "CORE_TOOL", false, false, 0.95, reason);
  }

  // L0 data: structured reads — SQL direct, never a model.
  if (matchAny(L0_DATA_PATTERNS, normalized)) {
    return decide("L0_DATA", "DETERMINISTIC", "CORE_TOOL", false, false, 0.9, "DATA_QUERY");
  }

  // L1 local logic: rules, budgets, drafts, reminders.
  if (matchAny(L1_PATTERNS, normalized)) {
    return decide("L1_LOCAL", "DETERMINISTIC", "CORE_TOOL", false, false, 0.85, "LOCAL_RULE");
  }

  // L2 local AI: open-ended analysis/synthesis.
  if (matchAny(L2_PATTERNS, normalized)) {
    return decide("L2_LOCAL_AI", "DETERMINISTIC", "LLM_PLAN", true, false, 0.85, "AI_REQUIRED_LOCAL");
  }

  // Ambiguous => clarify, never guess.
  if (matchAny(AMBIGUOUS_PATTERNS, normalized) || normalized.split(" ").length <= 2) {
    return decide("L1_LOCAL", "AMBIGUOUS", "CLARIFY", false, false, 0.5, "LOW_CONFIDENCE_CLARIFY");
  }

  // Out of scope => refuse explicitly.
  return decide("L1_LOCAL", "OUT_OF_SCOPE", "REFUSE", false, false, 0.6, "OUT_OF_SCOPE_REFUSE");
}
