/**
 * Feature 006 (PHASE MOTEUR 03) — cœur du planificateur gouverné.
 *
 * Transforme un objectif en un plan d'étapes **admis fail-closed** contre le
 * registre serveur réel, via le cerveau local (Ollama). En cas d'indisponibilité
 * du cerveau ou de sortie refusée, retombe sur un **repli déterministe étiqueté**.
 *
 * N'appelle JAMAIS l'exécution et ne touche PAS le noyau (ADR-0001) : il produit
 * uniquement des `steps` conformes au contrat d'orchestration, que le cockpit
 * soumet ensuite par la voie gouvernée PROVEN-LIVE existante.
 */
import { plannerConfig, type PlannerConfig } from "./config";
import { createOllamaProvider, OllamaError, type ChatMessage, type OllamaProvider } from "./providers/ollama";
import { extractCandidateSteps, admitPlan } from "./admission";
import { buildDeterministicPlan } from "./deterministic";
import type { AdmissibleTool, PlanLimits, PlanResult } from "./types";

function toLimits(cfg: PlannerConfig): PlanLimits {
  return { maxSteps: cfg.maxSteps, stepTimeoutMs: cfg.stepTimeoutMs, missionTimeoutMs: cfg.missionTimeoutMs };
}

/** Construit le prompt de planification (objectif + inventaire admissible + contrat JSON). */
export function buildMessages(goal: string, tools: AdmissibleTool[], context?: string): ChatMessage[] {
  const inventory = tools.map((t) => `- ${t.id} (${t.readOnly ? "lecture seule" : "effet"}, risque ${t.risk}) : ${t.description}`).join("\n");
  const system =
    "Tu es le planificateur gouverné d'une agence web. Décompose l'objectif en une " +
    "mission multi-étapes en DAG. Tu NE PEUX utiliser que les outils listés (aucun autre " +
    "nom). Réponds UNIQUEMENT en JSON, sans texte hors JSON, au format : " +
    '{"rationale": string, "steps": [{"id": "s1", "tool": "<un des outils listés>", "args": object, "dependsOn": ["ids antérieurs"]}]}. ' +
    "Chaîne les étapes par dependsOn, au plus 8 étapes.";
  // Feature 007 (US3) : contexte documentaire RAG **subordonné**, marqué DONNÉE NON
  // FIABLE par `buildPlannerContext`. Additif : le jeu d'outils admissibles et le
  // contrat de sortie ne changent pas — l'admission serveur reste la seule frontière.
  const contextBlock = context && context.trim() ? `\n\n${context}` : "";
  const user = `Objectif : ${goal}\n\nOutils autorisés (les seuls utilisables) :\n${inventory}${contextBlock}`;
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

export interface PlanMissionDeps {
  tools: AdmissibleTool[];
  provider?: OllamaProvider;
  config?: PlannerConfig;
  /** Bloc de contexte documentaire (déjà marqué non fiable/borné côté RAG). Optionnel. */
  context?: string;
}

/**
 * Produit un plan pour `goal`. Retourne toujours un `PlanResult` : soit admis
 * d'origine `llm-local`, soit repli `deterministic-fallback`. Ne lève pas pour
 * les causes prévisibles (cerveau absent / refus) — c'est le rôle du repli.
 */
export async function planMission(goal: string, deps: PlanMissionDeps): Promise<PlanResult> {
  const cfg = deps.config ?? plannerConfig();
  const limits = toLimits(cfg);
  const tools = deps.tools;
  const admissible = new Set(tools.map((t) => t.id));

  // Pas d'outil admissible → repli impossible aussi ; plan vide honnête.
  if (tools.length === 0) {
    return { steps: [], limits, origin: "deterministic-fallback", rationale: "Aucun outil admissible.", rejectedTools: [] };
  }

  const provider = deps.provider ?? createOllamaProvider({ config: cfg });
  try {
    const raw = await provider.generateJson(buildMessages(goal, tools, deps.context), { timeoutMs: cfg.planTimeoutMs });
    const candidates = extractCandidateSteps(raw);
    const admitted = admitPlan(candidates, admissible, cfg.maxSteps);
    if (admitted.ok) {
      const rationale =
        raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).rationale === "string"
          ? String((raw as Record<string, unknown>).rationale).slice(0, 300)
          : "Plan produit par le cerveau local, admis contre le registre.";
      return { steps: admitted.steps, limits, origin: "llm-local", rationale, rejectedTools: [] };
    }
    // Sortie refusée par admission → repli étiqueté, en conservant la trace.
    const fallback = buildDeterministicPlan(tools, limits, "plan LLM refusé par admission");
    return { ...fallback, rejectedTools: admitted.rejectedTools };
  } catch (e) {
    const note =
      e instanceof OllamaError ? `cerveau local indisponible (${e.code})` : "erreur de planification";
    return buildDeterministicPlan(tools, limits, note);
  }
}
