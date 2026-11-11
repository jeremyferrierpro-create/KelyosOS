/**
 * Atelier — modèle **neutre** d'un diagramme (`specs/030`, FR-001/FR-002).
 *
 * Le modèle est **indépendant de la mise en page** : c'est ce qui permet à `atelier/schema/views.ts` de
 * rendre MCD **et** MLD comme deux projections d'une seule source (FR-011, décision D-7), et au moteur de
 * rendu d'être **déterministe** (SC-001) — mêmes entrées, mêmes sorties, sans horloge ni hasard ici.
 */

import type { DiagramKindId } from "./kinds";

export type NodeShape = "square" | "round" | "diamond" | "stadium" | "subroutine" | "database" | "actor" | "entity" | "container" | "system" | "person";

export interface DiagramNode {
  id: string;
  label: string;
  shape: NodeShape;
  /** Groupe d'appartenance (frontière C4, package), `null` si aucun. */
  group: string | null;
  /** Attributs déclarés (blocs d'`erDiagram` et de `classDiagram`) — de la donnée, pas de la mise en page. */
  attributes: string[];
}

export type EdgeStyle = "solid" | "dotted" | "thick" | "association" | "inheritance" | "composition" | "aggregation";

export interface DiagramEdge {
  from: string;
  to: string;
  label: string | null;
  style: EdgeStyle;
  /** Crosse de cardinalité côté `from` et côté `to` (ERD), `null` pour les autres natures. */
  fromCard: string | null;
  toCard: string | null;
}

export interface DiagramActor {
  id: string;
  label: string;
  /** Un `actor` (bâton) ou un `participant` (boîte) — distinction rendue, pas décorative. */
  kind: "actor" | "participant";
}

export interface DiagramMessage {
  from: string;
  to: string;
  label: string;
  style: "sync" | "reply" | "async";
  /** Profondeur de bloc (`loop`/`alt`) au moment de l'émission — sert à encadrer le rendu. */
  frame: number;
}

export interface DiagramFrame {
  kind: "loop" | "alt";
  label: string;
  /** Index du premier et du dernier message inclus (bornes inclusives). */
  from: number;
  to: number;
}

export interface DiagramGroup {
  id: string;
  label: string;
  /** `System_Boundary`, `Container_Boundary`, package… */
  kind: string;
  parent: string | null;
}

export interface DiagramModel {
  kind: DiagramKindId;
  /** Direction de layout pour les flux (`TD`, `LR`…), ignorée par les autres natures. */
  direction: string | null;
  title: string | null;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  actors: DiagramActor[];
  messages: DiagramMessage[];
  frames: DiagramFrame[];
  groups: DiagramGroup[];
}

/** Vide mais cohérent — un rendu sans élément n'est **pas** une erreur de syntaxe. */
export function emptyModel(kind: DiagramKindId, direction: string | null = null): DiagramModel {
  return { kind, direction, title: null, nodes: [], edges: [], actors: [], messages: [], frames: [], groups: [] };
}

export interface ModelViolation {
  code: string;
  detail: string;
}

/**
 * Invariants du modèle, vérifiés **après** l'analyse : ils attrapent ce qu'un analyseur ligne à ligne
 * ne peut pas voir (une arête qui pointe vers un nœud jamais déclaré, deux nœuds de même identité).
 */
export function checkModelInvariants(m: DiagramModel): ModelViolation[] {
  const out: ModelViolation[] = [];
  const ids = new Set<string>();
  for (const n of m.nodes) {
    if (ids.has(n.id)) out.push({ code: "NODE_ID_DOUBLED", detail: `nœud « ${n.id} » déclaré deux fois` });
    ids.add(n.id);
  }
  for (const e of m.edges) {
    if (!ids.has(e.from)) out.push({ code: "EDGE_FROM_UNKNOWN", detail: `arête partant de « ${e.from} » : ce nœud n'existe pas` });
    if (!ids.has(e.to)) out.push({ code: "EDGE_TO_UNKNOWN", detail: `arête allant vers « ${e.to} » : ce nœud n'existe pas` });
  }
  const actorIds = new Set(m.actors.map((a) => a.id));
  for (const msg of m.messages) {
    if (!actorIds.has(msg.from)) out.push({ code: "MESSAGE_FROM_UNKNOWN", detail: `message émis par « ${msg.from} » : cet acteur n'est pas déclaré` });
    if (!actorIds.has(msg.to)) out.push({ code: "MESSAGE_TO_UNKNOWN", detail: `message reçu par « ${msg.to} » : cet acteur n'est pas déclaré` });
  }
  for (const f of m.frames) {
    if (f.from < 0 || f.to < f.from) out.push({ code: "FRAME_BOUNDS", detail: `bloc « ${f.label} » aux bornes incohérentes (${f.from}..${f.to})` });
    if (f.to >= m.messages.length) out.push({ code: "FRAME_OVERFLOW", detail: `bloc « ${f.label} » dépasse le dernier message (${m.messages.length})` });
  }
  const groupIds = new Set(m.groups.map((g) => g.id));
  for (const g of m.groups) {
    if (g.parent !== null && !groupIds.has(g.parent)) {
      out.push({ code: "GROUP_PARENT_UNKNOWN", detail: `frontière « ${g.label } » rattachée à « ${g.parent} », qui n'existe pas` });
    }
  }
  for (const n of m.nodes) {
    if (n.group !== null && !groupIds.has(n.group)) {
      out.push({ code: "NODE_GROUP_UNKNOWN", detail: `nœud « ${n.id} » rattaché à la frontière « ${n.group} », qui n'existe pas` });
    }
  }
  return out;
}
