/**
 * KelyOS kernel — Feature 010 (moteur #02) : explication et traçabilité d'une décision d'admission.
 *
 * Ce module est PUR et DÉTERMINISTE : aucun LLM/provider (ADR-0001), aucune I/O base/réseau
 * (seul `node:crypto` pour l'empreinte). Il ne **réimplémente aucune règle d'admission** : il
 * MET EN FORME des **signaux déjà résolus** par la couche fidèle (`decision-service.ts`, qui
 * réappelle `validateToolExecution`/`gateForTool`/`#09`) en une **trace lisible** :
 *  - facteurs évalués dans un ORDRE CANONIQUE (`engine_resolution` → `scope` → `risk_tier` →
 *    `approval`) ; un facteur non évalué est rendu `n/a`, jamais omis (trace stable pour l'empreinte) ;
 *  - **issue** (`allowed` | `denied` | `blocked_awaiting_approval`) calculée par une TABLE explicite
 *    alignée sur celle de `execution.ts` — jamais une logique parallèle qui divergerait de la garde ;
 *  - motifs **assainis** (messages publics du noyau, bornés) — aucune `args`, aucune empreinte
 *    d'arguments, aucun identifiant interne, aucune credential ;
 *  - **empreinte de décision SHA-256** canonique bornée (déterministe) : ancre d'explicabilité
 *    recoupable via `correlationId`, PAS une signature à clé (hors V1).
 *
 * #02 EXPLIQUE et TRACE ; il n'exécute, n'approuve et ne mute JAMAIS rien.
 */
import { createHash } from "node:crypto";

export type DecisionOutcome = "allowed" | "denied" | "blocked_awaiting_approval";
export type FactorCode = "engine_resolution" | "scope" | "risk_tier" | "approval";
export type FactorStatus = "pass" | "fail" | "n/a";
/** Code machine de l'échec d'admission (miroir `EngineResolutionError`/`KernelError` du noyau). */
export type AdmissionCode = "ok" | "ENGINE_NOT_FOUND" | "ENGINE_DEPRECATED" | "ENGINE_BLOCKED" | "SCOPE_DENIED";
export type ApprovalState = "none" | "pending" | "approved" | "denied" | "expired" | "n/a";

export interface DecisionFactor {
  code: FactorCode;
  status: FactorStatus;
  /** Motif COURT, ASSAINI (messages publics du noyau, bornés). */
  reason: string;
  detail?: {
    scopesRequired?: string[];
    scopesMissing?: string[];
    admissionCode?: AdmissionCode;
    risk?: "low" | "medium" | "high";
  };
}

/** Signaux PRÉ-RÉSOLUS par la couche fidèle (le pur ne calcule AUCUNE règle). */
export interface DecisionSignals {
  tool: string;
  correlationId: string;
  missionId?: string;
  admission: "ok" | "denied";
  admissionCode?: AdmissionCode;
  admissionReason?: string;
  risk?: "low" | "medium" | "high";
  engineId?: string;
  scopesRequired?: string[];
  scopesHeld?: string[];
  approval?: ApprovalState;
}

export interface DecisionTrace {
  tool: string;
  correlationId: string;
  missionId?: string;
  outcome: DecisionOutcome;
  factors: DecisionFactor[];
  /** Codes machine des facteurs déclenchés (traçabilité). */
  reasons: string[];
  traceHash: string;
}

/** Borne de longueur d'un champ dans la forme canonique (anti-explosion, déterministe). */
const MAX_FIELD = 200;
function clip(s: string): string {
  return s.length > MAX_FIELD ? `${s.slice(0, MAX_FIELD)}…` : s;
}

/**
 * Empreinte de décision = SHA-256 hex de la forme canonique BORNÉE de la trace :
 * `[tool, correlationId, missionId, outcome, facteurs (code/status/reason)]`. Déterministe :
 * mêmes signaux → même empreinte ; un `status`/`code`/`reason` altéré → empreinte différente.
 * Les champs `detail` (scopes, codes) ne sont pas hachés : l'empreinte scelle le **factif rendu**.
 */
export function decisionTraceHash(
  tool: string,
  correlationId: string,
  missionId: string | undefined,
  outcome: DecisionOutcome,
  factors: DecisionFactor[],
): string {
  const canonical = JSON.stringify([
    clip(tool),
    clip(correlationId),
    clip(missionId ?? ""),
    outcome,
    factors.map((f) => [f.code, f.status, clip(f.reason)]),
  ]);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * Met en forme la trace d'une décision d'admission à partir des signaux résolus en amont.
 * N'appelle rien, ne découvre rien : applique la TABLE de décision du data-model, alignée
 * sur `execution.ts`. Ne lève jamais — produit toujours une trace (verdict explicite).
 */
export function explainDecision(s: DecisionSignals): DecisionTrace {
  const held = s.scopesHeld ?? [];
  const required = s.scopesRequired ?? [];
  const missing = required.filter((p) => p !== "*" && !held.includes(p));
  const deniedAdmission = s.admission === "denied";
  const isScopeDenial = s.admissionCode === "SCOPE_DENIED";

  const factors: DecisionFactor[] = [];
  const reasons: string[] = [];

  // 1) engine_resolution
  if (deniedAdmission && !isScopeDenial) {
    const code = s.admissionCode ?? "ENGINE_NOT_FOUND";
    factors.push({
      code: "engine_resolution",
      status: "fail",
      reason: clip(s.admissionReason ?? `Moteur non résoluble (${code}).`),
      detail: { admissionCode: code },
    });
    reasons.push(`admission:${code}`);
  } else if (deniedAdmission) {
    factors.push({
      code: "engine_resolution",
      status: "n/a",
      reason: "Résolution moteur non évaluée : l'admission est refusée sur les scopes.",
    });
  } else {
    factors.push({
      code: "engine_resolution",
      status: "pass",
      reason: `Moteur résolu${s.engineId ? ` (${s.engineId})` : ""}.`,
    });
  }

  // 2) scope
  if (isScopeDenial) {
    factors.push({
      code: "scope",
      status: "fail",
      reason: clip(s.admissionReason ?? "Scopes requis manquants."),
      detail: { scopesRequired: required, scopesMissing: missing },
    });
    reasons.push("admission:SCOPE_DENIED");
  } else if (deniedAdmission) {
    factors.push({ code: "scope", status: "n/a", reason: "Adéquation des scopes non évaluée (admission refusée en amont)." });
  } else {
    factors.push({ code: "scope", status: "pass", reason: "Scopes requis détenus par le principal.", detail: { scopesRequired: required } });
  }

  // 3) risk_tier (pass = la garde s'applique sans intervention humaine ; fail = high requiert approbation)
  if (s.risk === undefined) {
    factors.push({ code: "risk_tier", status: "n/a", reason: "Outil inconnu du registre : palier de risque indisponible." });
  } else if (s.risk === "high") {
    factors.push({ code: "risk_tier", status: "fail", reason: `Palier « high » : approbation humaine requise.`, detail: { risk: s.risk } });
    reasons.push("risk:require_approval");
  } else {
    factors.push({ code: "risk_tier", status: "pass", reason: `Palier « ${s.risk} » : poursuite automatique.`, detail: { risk: s.risk } });
  }

  // 4) approval (ne pèse que sur un outil high)
  const approvalState: ApprovalState = s.risk === "high" ? s.approval ?? "n/a" : "n/a";
  if (s.risk !== "high") {
    factors.push({ code: "approval", status: "n/a", reason: "Approbation non requise (palier non high)." });
  } else if (approvalState === "approved") {
    factors.push({ code: "approval", status: "pass", reason: "Approbation humaine valide présente pour cette invocation." });
    reasons.push("approval:approved");
  } else if (approvalState === "denied") {
    factors.push({ code: "approval", status: "fail", reason: "Décision humaine : refusée (denied)." });
    reasons.push("approval:denied");
  } else {
    // pending / none / expired / n/a → aucune preuve d'approbation valide (jamais un faux allowed)
    factors.push({
      code: "approval",
      status: "fail",
      reason:
        approvalState === "expired"
          ? "Approbation expirée (fail-closed) : aucune valeur."
          : approvalState === "pending"
            ? "Demande d'approbation en attente (pending)."
            : "Aucune approbation valide (explication à blanc si mission/args absents).",
    });
    reasons.push(`approval:${approvalState}`);
  }

  // TABLE de décision (data-model) — alignée sur execution.ts
  let outcome: DecisionOutcome;
  if (deniedAdmission) {
    outcome = "denied";
  } else if (s.risk === "high") {
    if (approvalState === "approved") outcome = "allowed";
    else if (approvalState === "denied") outcome = "denied";
    else outcome = "blocked_awaiting_approval";
  } else {
    outcome = "allowed";
  }

  const factorsOrdered = orderFactors(factors);
  const trace: Omit<DecisionTrace, "traceHash"> = {
    tool: clip(s.tool),
    correlationId: s.correlationId,
    outcome,
    factors: factorsOrdered,
    reasons,
  };
  if (s.missionId) trace.missionId = clip(s.missionId);

  return {
    ...trace,
    traceHash: decisionTraceHash(s.tool, s.correlationId, s.missionId, outcome, factorsOrdered),
  };
}

/** Réordonne les facteurs dans l'ordre canonique (stabilité de la trace/empreinte). */
function orderFactors(factors: DecisionFactor[]): DecisionFactor[] {
  const order: FactorCode[] = ["engine_resolution", "scope", "risk_tier", "approval"];
  return order
    .map((code) => factors.find((f) => f.code === code))
    .filter((f): f is DecisionFactor => f !== undefined);
}
