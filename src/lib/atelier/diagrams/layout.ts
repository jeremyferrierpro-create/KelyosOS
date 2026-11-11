/**
 * Atelier — mise en page **calculée** (`specs/030`, FR-002).
 *
 * Rien ici n'est stocké par diagramme : les largeurs sont **dérivées de la longueur du texte**, les rangs
 * sont déduits des arêtes. C'est ce qui rend le rendu déterministe (`SC-001`) et ce qui empêche un
 * « joli » premier diagramme suivi de rendus faux pour les suivants.
 */

import type { DiagramEdge, DiagramGroup, DiagramModel, DiagramNode } from "./model";

const CHAR_W = 8;
const PAD_X = 16;
const ROW_H = 20;
const BOX_MIN_W = 120;
const BOX_H_BASE = 44;
const GROUP_PAD = 24;
const GROUP_TITLE_H = 28;
const LAYER_GAP = 64;
const SIBLING_GAP = 32;
const MARGIN_X = 40;
const MARGIN_Y = 40;

export interface LayoutBox {
  id: string;
  label: string;
  shape: DiagramNode["shape"];
  attributes: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  /** Identifiant de la frontière conteneur, `null` si dessiné au premier plan. */
  group: string | null;
  kind: "node" | "group";
}

export interface LayoutEdge {
  /** `null` en séquence : la flèche va de ligne de vie à ligne de vie, pas de boîte à boîte. */
  from: LayoutBox | null;
  to: LayoutBox | null;
  label: string | null;
  style: DiagramEdge["style"];
  fromCard: string | null;
  toCard: string | null;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Point du tiers médian, pour l'étiquette. */
  mx: number;
  my: number;
}

export interface LayoutFrame {
  label: string;
  kind: "loop" | "alt";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutCanvas {
  width: number;
  height: number;
  boxes: LayoutBox[];
  /** Frontières dessinées **derrière** les nœuds. */
  groups: LayoutBox[];
  edges: LayoutEdge[];
  frames: LayoutFrame[];
  title: string | null;
  /** Acteurs de séquence, pour la tête de lecture et l'alternative textuelle. */
  actors: { id: string; label: string; x: number; kind: "actor" | "participant" }[];
}

function labelLines(n: { label: string; attributes: string[] }): string[] {
  return [n.label, ...n.attributes];
}

function textWidth(lines: string[]): number {
  if (lines.length === 0) return BOX_MIN_W;
  return Math.max(...lines.map((l) => l.length)) * CHAR_W;
}

export function boxSize(n: { label: string; attributes: string[]; shape?: DiagramNode["shape"] }): { w: number; h: number } {
  const lines = labelLines(n);
  const w = Math.max(BOX_MIN_W, textWidth(lines) + 2 * PAD_X);
  const h = BOX_H_BASE + (lines.length - 1) * ROW_H;
  return { w, h };
}

/** Rangs par plus long chemin, tolérante aux cycles (une arête arrière est ignorée pour le classement). */
function computeLayers(model: DiagramModel): string[][] {
  const ids = model.nodes.map((n) => n.id);
  const known = new Set(ids);
  const rank = new Map<string, number>(ids.map((i) => [i, 0]));
  const edges = model.edges.filter((e) => known.has(e.from) && known.has(e.to) && e.from !== e.to);
  for (let pass = 0; pass < ids.length + 1; pass += 1) {
    let moved = false;
    for (const e of edges) {
      const from = rank.get(e.from)!;
      const to = rank.get(e.to)!;
      if (to < from + 1) {
        rank.set(e.to, from + 1);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const maxRank = Math.max(0, ...[...rank.values()]);
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const id of ids) layers[rank.get(id)!]!.push(id);
  return layers.filter((l) => l.length > 0);
}

interface Placed {
  boxes: LayoutBox[];
  width: number;
  height: number;
}

/** Place des nœuds en une rangée horizontale, à la hauteur `y`. */
function placeRow(nodes: DiagramNode[], y: number): Placed {
  const boxes: LayoutBox[] = [];
  let x = 0;
  let height = 0;
  for (const n of nodes) {
    const { w, h } = boxSize(n);
    boxes.push({ id: n.id, label: n.label, shape: n.shape, attributes: n.attributes, x, y, w, h, group: n.group, kind: "node" });
    x += w + SIBLING_GAP;
    height = Math.max(height, h);
  }
  return { boxes, width: Math.max(0, x - SIBLING_GAP), height };
}

function pushInto<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Frontières imbriquées : la taille d'un conteneur est l'union de ses enfants plus la marge. */
function layoutGroups(model: DiagramModel): { boxes: LayoutBox[]; groups: LayoutBox[]; width: number; height: number } {
  const nodesByGroup = new Map<string | null, DiagramNode[]>();
  const groupsByParent = new Map<string | null, DiagramGroup[]>();
  for (const n of model.nodes) pushInto(nodesByGroup, n.group, n);
  for (const g of model.groups) pushInto(groupsByParent, g.parent, g);

  const nodeBox = (n: DiagramNode): LayoutBox => {
    const { w, h } = boxSize(n);
    return { id: n.id, label: n.label, shape: n.shape, attributes: n.attributes, x: 0, y: 0, w, h, group: n.group, kind: "node" };
  };
  const rowExtent = (items: LayoutBox[]): { w: number; h: number } => {
    let w = 0;
    let h = 0;
    for (const it of items) {
      w += it.w + SIBLING_GAP;
      h = Math.max(h, it.h);
    }
    return { w: Math.max(0, w - SIBLING_GAP), h };
  };
  /** Les enfants directs d'une frontière, ou du premier plan : nœuds puis sous-frontières, dans l'ordre du modèle. */
  const innerItems = (key: string | null): LayoutBox[] => [
    ...(nodesByGroup.get(key) ?? []).map(nodeBox),
    ...(groupsByParent.get(key) ?? []).map((g) => measureGroup(g, new Set<string>())),
  ];
  function measureGroup(g: DiagramGroup, seen: Set<string>): LayoutBox {
    const bare: LayoutBox = {
      id: g.id,
      label: g.label,
      shape: "container",
      attributes: [],
      x: 0,
      y: 0,
      w: BOX_MIN_W + 2 * GROUP_PAD,
      h: GROUP_TITLE_H + 2 * GROUP_PAD + BOX_H_BASE,
      group: g.parent,
      kind: "group",
    };
    // Une frontière dont `parent` désigne l'un de ses descendants est refusée à la validation ; ce garde-fou
    // sert uniquement à ne jamais suspendre le rendu sur un modèle construit à la main.
    if (seen.has(g.id)) return bare;
    const deeper = new Set(seen);
    deeper.add(g.id);
    const { w, h } = rowExtent(innerItems(g.id));
    return { ...bare, w: Math.max(bare.w, w + 2 * GROUP_PAD), h: GROUP_TITLE_H + 2 * GROUP_PAD + Math.max(BOX_H_BASE, h) };
  }
  function placeInto(items: LayoutBox[], ox: number, oy: number, out: LayoutBox[]): void {
    let x = ox;
    for (const it of items) {
      it.x = x;
      it.y = oy;
      out.push(it);
      if (it.kind === "group") placeInto(innerItems(it.id), x + GROUP_PAD, oy + GROUP_TITLE_H + GROUP_PAD, out);
      x += it.w + SIBLING_GAP;
    }
  }

  const top = innerItems(null);
  const out: LayoutBox[] = [];
  placeInto(top, 0, 0, out);
  const { w, h } = rowExtent(top);
  return {
    boxes: out.filter((b) => b.kind === "node"),
    groups: out.filter((b) => b.kind === "group"),
    width: Math.max(1, w),
    height: Math.max(1, h),
  };
}

/**
 * Rang par rang (flux) : les rangs s'empilent le long de l'axe principal (`y` en TD/BT, `x` en LR/RL) et les
 * nœuds d'un rang sont posés côte à côte sur l'axe transversal, centrés les uns par rapport aux autres.
 */
function layoutLayered(model: DiagramModel): { boxes: LayoutBox[]; groups: LayoutBox[]; width: number; height: number } {
  const horizontal = model.direction === "LR" || model.direction === "RL";
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const runs = computeLayers(model).map((ids) => {
    const nodes = ids.map((id) => byId.get(id)).filter((n): n is DiagramNode => Boolean(n));
    let main = 0;
    let cross = 0;
    for (const n of nodes) {
      const { w, h } = boxSize(n);
      main = Math.max(main, horizontal ? w : h);
      cross += (horizontal ? h : w) + SIBLING_GAP;
    }
    return { nodes, main, cross: Math.max(0, cross - SIBLING_GAP) };
  });
  const crossMax = Math.max(1, ...runs.map((r) => r.cross));
  const boxes: LayoutBox[] = [];
  let cursor = 0;
  for (const run of runs) {
    let side = (crossMax - run.cross) / 2;
    for (const n of run.nodes) {
      const { w, h } = boxSize(n);
      boxes.push({
        id: n.id,
        label: n.label,
        shape: n.shape,
        attributes: n.attributes,
        w,
        h,
        group: n.group,
        kind: "node",
        x: horizontal ? cursor : side,
        y: horizontal ? side : cursor,
      });
      side += (horizontal ? h : w) + SIBLING_GAP;
    }
    cursor += run.main + LAYER_GAP;
  }
  const along = Math.max(0, cursor - LAYER_GAP);
  return {
    boxes,
    groups: [],
    width: Math.max(1, horizontal ? along : crossMax),
    height: Math.max(1, horizontal ? crossMax : along),
  };
}

/** Grille simple (classes, ERD, et toute nature sans direction exploitable). */
function layoutGrid(model: DiagramModel, perRow = 3): { boxes: LayoutBox[]; groups: LayoutBox[]; width: number; height: number } {
  const boxes: LayoutBox[] = [];
  let y = 0;
  let width = 0;
  for (let i = 0; i < model.nodes.length; i += perRow) {
    const placed = placeRow(model.nodes.slice(i, i + perRow), y);
    for (const b of placed.boxes) boxes.push(b);
    y += placed.height + LAYER_GAP;
    width = Math.max(width, placed.width);
  }
  return { boxes, groups: [], width: Math.max(1, width), height: Math.max(1, y - LAYER_GAP) };
}

function anchor(from: LayoutBox, to: LayoutBox): { x1: number; y1: number; x2: number; y2: number } {
  const cx1 = from.x + from.w / 2;
  const cy1 = from.y + from.h / 2;
  const cx2 = to.x + to.w / 2;
  const cy2 = to.y + to.h / 2;
  const dx = cx2 - cx1;
  const dy = cy2 - cy1;
  if (Math.abs(dy) >= Math.abs(dx)) {
    const s1 = dy >= 0 ? 1 : -1;
    return { x1: cx1, y1: cy1 + (s1 * from.h) / 2, x2: cx2, y2: cy2 - (s1 * to.h) / 2 };
  }
  const s = dx >= 0 ? 1 : -1;
  return { x1: cx1 + (s * from.w) / 2, y1: cy1, x2: cx2 - (s * to.w) / 2, y2: cy2 };
}

export function layoutDiagram(model: DiagramModel): LayoutCanvas {
  const titleHeight = model.title ? 32 : 0;
  if (model.kind === "sequence") return layoutSequence(model, titleHeight);
  if (model.groups.length > 0) {
    const g = layoutGroups(model);
    return finish(model, g.boxes, g.groups, g.width, g.height, titleHeight);
  }
  if (model.kind === "flowchart") {
    const l = layoutLayered(model);
    return finish(model, l.boxes, l.groups, l.width, l.height, titleHeight);
  }
  const grid = layoutGrid(model);
  return finish(model, grid.boxes, grid.groups, grid.width, grid.height, titleHeight);
}

function finish(
  model: DiagramModel,
  boxes: LayoutBox[],
  groups: LayoutBox[],
  width: number,
  height: number,
  titleHeight: number,
): LayoutCanvas {
  const shift = (b: LayoutBox): LayoutBox => ({ ...b, x: b.x + MARGIN_X, y: b.y + MARGIN_Y + titleHeight });
  const allBoxes = boxes.map(shift);
  const allGroups = groups.map(shift);
  const byId = new Map<string, LayoutBox>([...allGroups, ...allBoxes].map((b) => [b.id, b]));
  const edges: LayoutEdge[] = [];
  for (const e of model.edges) {
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from || !to) continue;
    const a = anchor(from, to);
    edges.push({
      from,
      to,
      label: e.label,
      style: e.style,
      fromCard: e.fromCard,
      toCard: e.toCard,
      x1: a.x1,
      y1: a.y1,
      x2: a.x2,
      y2: a.y2,
      mx: (a.x1 + a.x2) / 2,
      my: (a.y1 + a.y2) / 2,
    });
  }
  return {
    width: Math.max(320, width + 2 * MARGIN_X),
    height: Math.max(200, height + 2 * MARGIN_Y + titleHeight),
    boxes: allBoxes,
    groups: allGroups,
    edges,
    frames: [],
    title: model.title,
    actors: model.actors.map((a) => ({ id: a.id, label: a.label, x: 0, kind: a.kind })),
  };
}

/** Séquence : acteurs en tête, messages dans l'ordre, cadres `loop`/`alt` dessinés autour de leurs messages. */
function layoutSequence(model: DiagramModel, titleHeight: number): LayoutCanvas {
  const lanes: { id: string; label: string; x: number; w: number; kind: "actor" | "participant" }[] = [];
  let x = MARGIN_X;
  for (const a of model.actors) {
    const w = Math.max(BOX_MIN_W, a.label.length * CHAR_W + 2 * PAD_X);
    lanes.push({ id: a.id, label: a.label, x: x + w / 2, w, kind: a.kind });
    x += w + SIBLING_GAP;
  }
  const headY = MARGIN_Y + titleHeight;
  const msgStep = 44;
  const firstMsgY = headY + 70;
  const boxes: LayoutBox[] = lanes.map((l) => ({
    id: l.id,
    label: l.label,
    shape: l.kind === "actor" ? "actor" : "square",
    attributes: [],
    x: l.x - l.w / 2,
    y: headY,
    w: l.w,
    h: BOX_H_BASE,
    group: null,
    kind: "node" as const,
  }));
  const edges: LayoutEdge[] = model.messages.map((m, i) => {
    const y = firstMsgY + i * msgStep;
    const x1 = lanes.find((l) => l.id === m.from)?.x ?? MARGIN_X;
    const x2 = lanes.find((l) => l.id === m.to)?.x ?? MARGIN_X + BOX_MIN_W;
    return {
      from: null,
      to: null,
      label: m.label,
      style: m.style === "reply" ? "dotted" : "solid",
      fromCard: null,
      toCard: null,
      x1,
      y1: y,
      x2,
      y2: y,
      mx: (x1 + x2) / 2,
      my: y - 8,
    };
  });
  const last = lanes.at(-1);
  const frames: LayoutFrame[] = model.frames.map((f) => ({
    kind: f.kind,
    label: f.label,
    x: MARGIN_X - 12,
    y: firstMsgY + f.from * msgStep - 18,
    w: Math.max(1, (last?.x ?? MARGIN_X) - MARGIN_X + (last?.w ?? 0) / 2 + 24),
    h: (f.to - f.from + 1) * msgStep + 24,
  }));
  return {
    width: Math.max(480, (last?.x ?? 0) + (last?.w ?? 0) / 2 + MARGIN_X),
    height: Math.max(240, firstMsgY + model.messages.length * msgStep + 40),
    boxes,
    groups: [],
    edges,
    frames,
    title: model.title,
    actors: lanes.map((l) => ({ id: l.id, label: l.label, x: l.x, kind: l.kind })),
  };
}
