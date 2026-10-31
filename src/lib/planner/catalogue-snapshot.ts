/**
 * Feature 006 — instantané admissible des outils RÉELLEMENT enregistrés.
 *
 * Sert de contrainte d'admission au planificateur : seul un outil présent dans
 * `buildDefaultRegistry()` (la vérité serveur, #21 Tool Registry PROVEN-LIVE)
 * peut être retenu. Les outils « fantômes » (`web_search`, `image_gen`, …)
 * n'apparaissent **pas** ici, donc sont rejetés par admission (FR-002).
 *
 * Server-only : dépend du registre noyau (node fs/os/path). Les modules
 * `admission`/`planner`/`deterministic` restent purs (ils reçoivent la liste).
 */
import { buildDefaultRegistry } from "@/lib/kernel/tools";
import type { AdmissibleTool } from "./types";

/** Liste des outils admissibles (id + métadonnée non sensible) depuis le registre serveur. */
export function buildAdmissibleTools(): AdmissibleTool[] {
  const registry = buildDefaultRegistry();
  const tools: AdmissibleTool[] = [];
  for (const t of registry.values()) {
    // Le `real` filtre les outils purement démo ; on n'offre à la décision que
    // des capacités réellement exécutables.
    if (!t.real) continue;
    tools.push({ id: t.id, description: t.description, risk: t.risk, readOnly: t.readOnly });
  }
  return tools.sort((a, b) => a.id.localeCompare(b.id));
}
