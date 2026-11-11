/**
 * Atelier — entrée de rendu (`specs/030`, FR-001/FR-002/FR-004/FR-005).
 *
 * C'est **le seul** chemin de la source à l'image : analyser → valider le modèle → mettre en page → rendre.
 * Aucune étape n'est sautée quand une précédente échoue, et un échec ne produit **jamais** un SVG partiel :
 * l'écran affiche les diagnostics, et le moteur dit ce qu'il n'a pas compris plutôt que de le dessiner à peu près.
 */

import { parseDiagram, type DiagramDiagnostic, type ParseResult } from "./parse";
import { layoutDiagram, type LayoutCanvas } from "./layout";
import { describeCanvas, findForbiddenSource, renderSvg } from "./svg";
import type { DiagramModel } from "./model";
import type { DiagramKindId } from "./kinds";

export interface RenderOk {
  ok: true;
  kind: DiagramKindId;
  model: DiagramModel;
  canvas: LayoutCanvas;
  svg: string;
  /** Alternative textuelle dérivée du modèle (`FR-006`) — la même que celle persistée avec l'artefact. */
  description: string;
}

export interface RenderKo {
  ok: false;
  kind: DiagramKindId | null;
  /** Diagnostics d'analyse **et** violations d'invariants du modèle, dans cet ordre. */
  diagnostics: DiagramDiagnostic[];
  /** Motif du refus de sécurité (`FR-005`) quand la source elle-même est hostile. */
  motif?: string;
}

export type RenderResult = RenderOk | RenderKo;

export function renderDiagram(source: string): RenderResult {
  const motif = findForbiddenSource(source ?? "");
  if (motif) {
    return {
      ok: false,
      kind: null,
      diagnostics: [{ code: "HOSTILE_SOURCE", ligne: 0, colonne: 1, attendu: "une source sans exécutable", recu: motif }],
      motif,
    };
  }
  const parsed: ParseResult = parseDiagram(source ?? "");
  if (parsed.diagnostics.length > 0 || !parsed.model) {
    return { ok: false, kind: parsed.kind, diagnostics: parsed.diagnostics };
  }
  const canvas = layoutDiagram(parsed.model);
  return { ok: true, kind: parsed.kind!, model: parsed.model, canvas, description: describeCanvas(canvas), svg: renderSvg(canvas) };
}
