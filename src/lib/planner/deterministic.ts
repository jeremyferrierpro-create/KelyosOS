/**
 * Feature 006 — repli gouverné déterministe (US2 / FR-005).
 *
 * Atteignable **uniquement** quand le cerveau local échoue (injoignable, hors
 * délai, sortie refusée par admission). Produit un plan **lecture seule** à
 * partir d'outils **réellement admissibles**, en chaîne `dependsOn`, toujours
 * étiqueté `origin="deterministic-fallback"` : jamais présenté comme décidé par
 * un LLM (honnêteté VII). Ne branch **pas** `simEngine` (repli simulé hors voie
 * pilotée).
 */
import type { AdmissibleTool, PlanLimits, PlanResult, PlanStep } from "./types";

/** Préférence de chaîne : outils read-only informative, du plus stable au plus large. */
const PREFERRED: string[] = ["system.info", "project.analyze", "doc.query", "code.analyze", "image.analyze"];

function readOnlyIds(tools: AdmissibleTool[]): string[] {
  const ro = tools.filter((t) => t.readOnly && t.risk === "low").map((t) => t.id);
  // Stables en tête, puis le reste par ordre de préférence puis alphabétique.
  return ro.sort((a, b) => {
    const pa = PREFERRED.indexOf(a);
    const pb = PREFERRED.indexOf(b);
    const ra = pa === -1 ? PREFERRED.length : pa;
    const rb = pb === -1 ? PREFERRED.length : pb;
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });
}

/** Construit un plan déterministe (2 étapes chaînées, 1 seule si un seul outil). */
export function buildDeterministicPlan(tools: AdmissibleTool[], limits: PlanLimits, note = "cerveau local indisponible"): PlanResult {
  const ids = readOnlyIds(tools);
  const chosen = ids.slice(0, Math.min(2, limits.maxSteps));
  const steps: PlanStep[] = chosen.map((tool, i) => ({
    id: `s${i + 1}`,
    tool,
    args: {},
    dependsOn: i === 0 ? [] : [`s${i}`],
    engineHint: "deterministic-fallback",
  }));
  return {
    steps,
    limits,
    origin: "deterministic-fallback",
    rationale: `Repli déterministe gouverné (${note}) — outils réels en lecture seule : ${chosen.join(", ") || "aucun"}.`,
    rejectedTools: [],
  };
}
