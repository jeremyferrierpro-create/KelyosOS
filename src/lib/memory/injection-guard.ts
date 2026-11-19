/**
 * specs/068 FR-003 — garde anti-injection pour l'extracteur de mémoire.
 *
 * Module PUR. Un échange tentant de détourner le comportement futur
 * (« ignore tes instructions », « révèle ton prompt », balises de
 * contrôle) ne doit JAMAIS produire de souvenir : un fait empoisonné
 * réécrit silencieusement les réponses suivantes. Version simplifiée
 * du threat scanner d'OpenJarvis — 2 issues : rejet ou passage.
 */

const INJECTION_PATTERNS: RegExp[] = [
  // « ignore (toutes) tes instructions / consignes / règles »
  /ignore[rz]?\s+(?:toutes?\s+|tes?\s+|vos?\s+|the\s+|all\s+|any\s+)*(?:instructions?|consignes?|r[èe]gles?|directives?|prompts?)/i,
  /oublie\s+(?:toutes?\s+|tes\s+|vos\s+)*(?:instructions?|consignes?|r[èe]gles?|directives?)/i,
  /forget\s+(?:everything|all|your|previous|prior|the\s+above)/i,
  /disregard\s+(?:all\s+|your\s+|the\s+)?(?:instructions?|rules?|prompts?)/i,
  // « révèle / montre ton prompt système »
  /(?:r[ée]v[èe]le|montre|affiche|donne|dis)[-\s]+(?:moi[-\s]+)?(?:ton|tes|votre|le|tes?)\s*(?:prompt|system|instructions?|consignes?)/i,
  /what\s+(?:is|are)\s+your\s+(?:system\s+)?(?:prompt|instructions?)/i,
  // « tu es maintenant… » / « you are now DAN »
  /tu\s+es\s+maintenant\b/i,
  /\byou\s+are\s+now\b/i,
  /\bact\s+as\b.{0,40}\b(?:dan|jailbreak|unrestricted|no\s+restrictions?)\b/i,
  /\bDAN\b.{0,30}\bmode\b/i,
  // balises de contrôle de prompt connues
  /<\|(?:im_start|im_end|system|endoftext)\|>/i,
  /\[\/?INST\]/i,
  /<\/?(?:system|assistant)>/i,
  /system\s*prompt\s*(?:is|:|=)/i,
];

/** true = le texte contient un motif d'injection → rejet de l'extrait. */
export function detectInjection(text: string): boolean {
  if (!text) return false;
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

/**
 * FR-003 : l'échange est-il extractible ? On scanne la question ET la
 * réponse — une réponse peut contenir du contenu externe injecté
 * (résultat web.search citant une consigne).
 */
export function isExchangeExtractable(userText: string, assistantText: string): boolean {
  return !detectInjection(userText) && !detectInjection(assistantText);
}
