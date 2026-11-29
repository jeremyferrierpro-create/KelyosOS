/**
 * KelyOS kernel — vocabulaire d'approbation, module PUR sans aucune dépendance
 * runtime (ni `node:crypto`, ni I/O). Extracted de `approval.ts` (Phase C
 * durcissement) pour que les clients navigateur (`orchestratedApprovalClient`)
 * importent les MÊMES listes exécutées que le serveur sans tirer `node:crypto`
 * dans le bundle client — bloque le build webpack (`UnhandledSchemeError`).
 *
 * Vocabulaire — **listes exécutées, sources des types** (Feature 020, FR-006) :
 * le client navigateur peut être comparé au serveur par test, pas copié « en
 * faisant confiance ». Les unions résultantes sont strictement identiques à
 * celles déclarées auparavant (`low|medium|high`, `pending|approved|denied|expired`,
 * `approve|deny`).
 */
export const RISK_TIERS = ["low", "medium", "high"] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

export const APPROVAL_STATUSES = ["pending", "approved", "denied", "expired"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_DECISIONS = ["approve", "deny"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
