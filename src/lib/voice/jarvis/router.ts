/** Phase 2 — routeur d'intentions (051) : le modèle PROPOSE, le noyau DÉCIDE. */

import { createOllamaProvider, OllamaError } from "@/lib/planner/providers/ollama";
import { buildProposal, type Proposal, type JarvisArgs } from "./proposal";

export type RouterRefusalCode = "router-unreachable" | "proposal-invalid" | "tool-unknown" | "grammar-first";

export type RouteResult =
  | { kind: "proposal"; proposal: Proposal }
  | { kind: "refusal"; code: RouterRefusalCode; message: string };

export interface RouterDeps {
  completeJson: (messages: { role: "system" | "user" | "assistant"; content: string }[]) => Promise<unknown>;
}

const SYSTEM = [
  "Tu es le routeur d'intentions vocales de Kelyos.",
  "Réponds UNIQUEMENT en JSON : {\"tool\": \"crm.contact.create\", \"args\": {\"name\"?, \"email\"?, \"company\"?, \"phone\"?, \"projectId\"?, \"notes\"?}}.",
  "Ne mets que les champs explicitement dictés ; n'invente jamais une valeur.",
  "Si la demande n'est pas une création de client, réponds {}.",
].join(" ");

/** Dépendances de production : Ollama bouclage, rôle `tools`, liste fermée. */
export function prodRouterDeps(): RouterDeps {
  const provider = createOllamaProvider();
  return {
    completeJson: (messages) => provider.generateJson(messages, { role: "tools" }),
  };
}

/** Route un énoncé hors grammaire vers une proposition validée — jamais un acte. */
export async function routeUtterance(text: string, deps: RouterDeps): Promise<RouteResult> {
  const plain = text.trim().slice(0, 500);
  if (!plain) {
    return { kind: "refusal", code: "proposal-invalid", message: "Énoncé vide — rien à proposer." };
  }
  let raw: unknown;
  try {
    raw = await deps.completeJson([
      { role: "system", content: SYSTEM },
      { role: "user", content: plain },
    ]);
  } catch (e) {
    if (e instanceof OllamaError) {
      return { kind: "refusal", code: "router-unreachable", message: "Routeur local injoignable — aucune action inventée." };
    }
    return { kind: "refusal", code: "proposal-invalid", message: "Réponse du routeur illisible — aucune action inventée." };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { kind: "refusal", code: "proposal-invalid", message: "Proposition illisible — aucune action inventée." };
  }
  const rec = raw as Record<string, unknown>;
  if (!rec.tool) {
    return { kind: "refusal", code: "proposal-invalid", message: "Aucune action connue pour cette demande." };
  }
  if (rec.tool !== "crm.contact.create") {
    return { kind: "refusal", code: "tool-unknown", message: `Outil « ${String(rec.tool)} » hors catalogue fermé.` };
  }
  try {
    const proposal = buildProposal("crm.contact.create", (rec.args ?? {}) as JarvisArgs);
    return { kind: "proposal", proposal };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Proposition invalide.";
    if (msg.startsWith("tool-unknown")) {
      return { kind: "refusal", code: "tool-unknown", message: msg };
    }
    return { kind: "refusal", code: "proposal-invalid", message: "Paramètres invalides — aucune action inventée." };
  }
}
