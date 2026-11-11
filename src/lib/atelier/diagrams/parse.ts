/**
 * Atelier — analyseur du **sous-ensemble** Mermaid tenu par le moteur local (`specs/030`, FR-001/FR-003/FR-004).
 *
 * Trois règles commandent tout le fichier :
 *  1. **Pas de rendu à peu près.** Une ligne hors sous-ensemble produit un diagnostic
 *     `{ ligne, colonne, attendu, recu }` et **aucun** modèle exploitable ; le rendu refuse.
 *  2. **Déterminisme.** Ni horloge, ni `Math.random`, ni appel réseau : mêmes entrées → mêmes sorties
 *     (`SC-001`), ce qui rend chaque refus testable sans navigateur.
 *  3. **Le refus nomme le mot.** `LINE_NOT_IN_SUBSET` cite la syntaxe rencontrée et la liste des natures
 *     tenues — l'opérateur corrige sa ligne au lieu de deviner.
 */

import {
  checkModelInvariants,
  emptyModel,
  type DiagramEdge,
  type DiagramModel,
  type DiagramNode,
  type EdgeStyle,
  type NodeShape,
} from "./model";
import { DIAGRAM_KINDS, findKindByHeader, type DiagramKind } from "./kinds";

export interface DiagramDiagnostic {
  code: string;
  /** 1-based, comme l'éditeur. `0` = la faute ne désigne pas une ligne (bloc jamais fermé en fin de source). */
  ligne: number;
  /** 1-based. */
  colonne: number;
  attendu: string;
  recu: string;
}

export interface ParseResult {
  kind: DiagramKind["id"] | null;
  /** `null` dès qu'un diagnostic bloque : le rendu n'a rien à afficher. */
  model: DiagramModel | null;
  diagnostics: DiagramDiagnostic[];
}

/** Syntaxes Mermaid **réelles** que ce moteur ne tient pas — refusées en le disant (décision D-2). */
const NATURES_HORS_SOUS_ENSEMBLE: Record<string, string> = {
  statediagram: "stateDiagram",
  "statediagram-v2": "stateDiagram-v2",
  journey: "journey",
  gantt: "gantt",
  pie: "pie",
  quadrantchart: "quadrantChart",
  mindmap: "mindmap",
  timeline: "timeline",
  "sankey-beta": "sankey-beta",
  "xychart-beta": "xychart-beta",
  "block-beta": "block-beta",
  "architecture-beta": "architecture-beta",
  "packet-beta": "packet-beta",
  requirementdiagram: "requirementDiagram",
  gitgraph: "gitGraph",
};

const ID_RE = /^[\p{L}\p{N}_-]+$/u;
const LISTE_TENUES = DIAGRAM_KINDS.filter((k) => k.held)
  .map((k) => k.id)
  .join(", ");

function diag(code: string, ligne: number, colonne: number, attendu: string, recu: string): DiagramDiagnostic {
  return { code, ligne, colonne, attendu, recu };
}

function stripQuotes(v: string): string {
  const t = v.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

/** Découpe une liste d'arguments en respectant les guillemets — le patron des appels C4. */
export function splitArgs(text: string): { parts: string[]; error: string | null } {
  const parts: string[] = [];
  let cur = "";
  let inQuote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuote) {
      cur += ch;
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      cur += ch;
      continue;
    }
    if (ch === ",") {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (inQuote) return { parts: [], error: "guillemet non fermé" };
  parts.push(cur.trim());
  return { parts: parts.filter((p) => p.length > 0), error: null };
}

interface Line {
  n: number;
  text: string;
}

/** Retire commentaires `%%` et bloc d'en-tête `---` (dont le `title:` est relevé), en conservant les vrais numéros de ligne. */
function prepareLines(source: string): { lines: Line[]; title: string | null } {
  const raw = source.replace(/\r\n?/g, "\n").split("\n");
  const out: Line[] = [];
  let title: string | null = null;
  let frontmatter = raw[0]?.trim() === "---";
  for (let i = 0; i < raw.length; i += 1) {
    const t = raw[i]!;
    if (frontmatter) {
      if (i > 0 && t.trim() === "---") frontmatter = false;
      else if (i > 0) {
        const m = /^title\s*:\s*(.+)$/i.exec(t.trim());
        if (m) title = stripQuotes(m[1]!);
      }
      continue;
    }
    const cut = t.indexOf("%%");
    const text = (cut >= 0 ? t.slice(0, cut) : t).trim();
    if (text.length === 0) continue;
    out.push({ n: i + 1, text });
  }
  return { lines: out, title };
}

function ensureNode(
  model: DiagramModel,
  id: string,
  label: string,
  shape: NodeShape,
  ligne: number,
  diagnostics: DiagramDiagnostic[],
  group: string | null = null,
  attributes: string[] = [],
): DiagramNode {
  const existing = model.nodes.find((n) => n.id === id);
  if (existing) {
    if (attributes.length > 0 && existing.attributes.length === 0) existing.attributes = attributes;
    if (group !== null && existing.group === null) existing.group = group;
    return existing;
  }
  if (!ID_RE.test(id)) diagnostics.push(diag("ID_INVALID", ligne, 1, "un identifiant (lettres, chiffres, tiret bas, tiret)", id.slice(0, 24)));
  const node: DiagramNode = { id, label, shape, group, attributes };
  model.nodes.push(node);
  return node;
}

/* ------------------------------------------------------------------ flux --- */

type FlowTok =
  | { t: "node"; text: string; col: number }
  | { t: "arrow"; token: string; label: string | null; col: number };

const ARROWS: { token: string; style: EdgeStyle }[] = [
  { token: "<-->", style: "solid" },
  { token: "-.->", style: "dotted" },
  { token: "-->", style: "solid" },
  { token: "==>", style: "thick" },
  { token: "---", style: "association" },
];

/** Sépare nœuds et flèches **hors** des crochets : c'est ce qui autorise `[libellé contenant -->]`. */
function tokenizeFlow(line: string): { toks: FlowTok[]; error: DiagramDiagnostic | null } {
  const toks: FlowTok[] = [];
  let buf = "";
  let bufCol = 1;
  let depth = 0;
  const flush = () => {
    if (buf.trim().length > 0) toks.push({ t: "node", text: buf.trim(), col: bufCol });
    buf = "";
  };
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === "[" || ch === "(" || ch === "{") depth += 1;
    else if (ch === "]" || ch === ")" || ch === "}") depth = Math.max(0, depth - 1);
    if (depth > 0) {
      if (buf.length === 0 && ch.trim().length > 0) bufCol = i + 1;
      buf += ch;
      continue;
    }
    const arrow = ARROWS.find((a) => line.startsWith(a.token, i));
    if (arrow) {
      flush();
      let label: string | null = null;
      const after = line.slice(i + arrow.token.length);
      const inline = /^\s*\|([^|]*)\|/.exec(after);
      if (inline) {
        label = inline[1]!.trim();
        i += arrow.token.length + inline[0].length - 1;
      } else {
        i += arrow.token.length - 1;
      }
      toks.push({ t: "arrow", token: arrow.token, label, col: i - arrow.token.length + 2 });
      bufCol = i + 2;
      continue;
    }
    // `-- texte -->` : deux tirets (pas trois, pas `-->`), puis l'étiquette, puis une flèche.
    if (ch === "-" && line[i + 1] === "-" && line[i + 2] !== "-" && line[i + 2] !== ">") {
      const rest = line.slice(i + 2);
      const nextArrow = ARROWS.map((a) => rest.indexOf(a.token)).filter((p) => p >= 0).sort((a, b) => a - b)[0];
      if (nextArrow === undefined) {
        return { toks, error: diag("ARROW_INCOMPLETE", 0, i + 1, "une flèche (-->, -->|texte|, -.->, ==>, ---) après l'étiquette", rest.slice(0, 24)) };
      }
      flush();
      const token = ARROWS.find((a) => rest.startsWith(a.token, nextArrow))!;
      const label = rest.slice(0, nextArrow).trim();
      const consumed = 2 + nextArrow + token.token.length;
      toks.push({ t: "arrow", token: token.token, label: label.length > 0 ? label : null, col: i + 1 });
      i += consumed - 1;
      bufCol = i + 2;
      continue;
    }
    if (buf.length === 0 && ch.trim().length > 0) bufCol = i + 1;
    buf += ch;
  }
  flush();
  return { toks, error: null };
}

/** `A`, `A[libellé]`, `A(libellé)`, `A{libellé}`, `A([libellé])`, `A[[libellé]]`, `A[(libellé)]`. */
function parseNodeRef(text: string, col: number, ligne: number): { node?: DiagramNode; error?: DiagramDiagnostic } {
  const m = /^([\p{L}\p{N}_-]+)(.*)$/u.exec(text);
  if (!m) return { error: diag("ID_INVALID", ligne, col, "un identifiant de nœud (lettres, chiffres, tiret bas)", text.slice(0, 24)) };
  const id = m[1]!;
  const rest = m[2]!.trim();
  const shapes: [string, string, NodeShape][] = [
    ["([", "])", "stadium"],
    ["[[", "]]", "subroutine"],
    ["[(", ")]", "database"],
    ["((", "))", "round"],
    ["[", "]", "square"],
    ["(", ")", "round"],
    ["{", "}", "diamond"],
  ];
  if (rest === "") return { node: { id, label: id, shape: "square", group: null, attributes: [] } };
  for (const [open, close, shape] of shapes) {
    if (rest.startsWith(open)) {
      if (!rest.endsWith(close)) {
        return { error: diag("SHAPE_UNCLOSED", ligne, col + id.length, `un libellé fermé par « ${close} »`, rest.slice(0, 24)) };
      }
      const label = stripQuotes(rest.slice(open.length, rest.length - close.length));
      if (label.length === 0) return { error: diag("LABEL_EMPTY", ligne, col + id.length, `un libellé entre « ${open} » et « ${close} »`, rest) };
      return { node: { id, label, shape, group: null, attributes: [] } };
    }
  }
  return { error: diag("SHAPE_NOT_IN_SUBSET", ligne, col + id.length, "une forme tenue : [], (), {}, ([), [[), [(, ((", rest.slice(0, 24)) };
}

function parseFlow(lines: Line[], model: DiagramModel, diagnostics: DiagramDiagnostic[]): void {
  const groupStack: string[] = [];
  for (const line of lines) {
    const t = line.text;
    if (/^end$/i.test(t)) {
      if (groupStack.length === 0) diagnostics.push(diag("BLOCK_UNOPENED", line.n, 1, "un bloc « subgraph » ouvert", "end"));
      else groupStack.pop();
      continue;
    }
    if (/^subgraph\b/i.test(t)) {
      const rest = t.replace(/^subgraph\b\s*/i, "").trim();
      let id = `g${line.n}`;
      let label = "sous-graphe";
      if (rest.length > 0) {
        const r = parseNodeRef(rest, 1, line.n);
        if (r.error) { diagnostics.push(r.error); continue; }
        id = r.node!.id;
        label = r.node!.label;
      }
      const parent = groupStack.length > 0 ? groupStack[groupStack.length - 1]! : null;
      model.groups.push({ id, label, kind: "subgraph", parent });
      ensureNode(model, id, label, "container", line.n, diagnostics, parent);
      groupStack.push(id);
      continue;
    }
    if (/^direction\b/i.test(t)) {
      const d = t.replace(/^direction\b\s*/i, "").trim().toUpperCase();
      if (!["TD", "TB", "LR", "RL", "BT"].includes(d)) {
        diagnostics.push(diag("DIRECTION_UNKNOWN", line.n, 1, "TD, TB, LR, RL ou BT", d));
      } else {
        model.direction = d;
      }
      continue;
    }
    if (/^(style|classDef|class\b|click|linkStyle)\b/i.test(t)) {
      diagnostics.push(diag("LINE_NOT_IN_SUBSET", line.n, 1, `le sous-ensemble tenu (${LISTE_TENUES}) ne couvre pas la mise en forme en ligne`, t.slice(0, 24)));
      continue;
    }
    if (/^title\b/i.test(t)) {
      model.title = t.replace(/^title\b\s*/i, "").trim();
      continue;
    }
    const { toks, error } = tokenizeFlow(t);
    if (error) { diagnostics.push({ ...error, ligne: line.n }); continue; }
    if (toks.length === 0) { diagnostics.push(diag("LINE_NOT_UNDERSTOOD", line.n, 1, "un nœud (A[libellé]) ou une arête (A --> B)", t.slice(0, 24))); continue; }
    const currentGroup = groupStack.length > 0 ? groupStack[groupStack.length - 1]! : null;
    // Les références de nœud sont analysées **d'abord** : une arête ne peut viser qu'un nœud déjà résolu.
    const resolved: (DiagramNode | null)[] = toks.map((tok) => {
      if (tok.t !== "node") return null;
      const r = parseNodeRef(tok.text, tok.col, line.n);
      if (r.error) { diagnostics.push(r.error); return null; }
      const node = ensureNode(model, r.node!.id, r.node!.label, r.node!.shape, line.n, diagnostics, currentGroup);
      if (r.node!.label !== node.label && node.label !== node.id && r.node!.label !== r.node!.id) {
        diagnostics.push(diag("LABEL_REDEFINED", line.n, tok.col, `un libellé cohérent pour « ${node.id} », qui porte déjà « ${node.label} »`, r.node!.label));
      }
      return node;
    });
    let lastIndex = -1;
    for (let i = 0; i < toks.length; i += 1) {
      const tok = toks[i]!;
      if (tok.t === "node") {
        if (resolved[i]) lastIndex = i;
        continue;
      }
      const style = ARROWS.find((a) => a.token === tok.token)!.style;
      if (lastIndex < 0) { diagnostics.push(diag("EDGE_START_ORPHAN", line.n, tok.col, "un nœud avant la flèche", tok.token)); continue; }
      const next = resolved.slice(i + 1).find((r) => r !== null);
      if (!next) { diagnostics.push(diag("EDGE_END_ORPHAN", line.n, tok.col, "un nœud après la flèche", tok.token)); continue; }
      const from = resolved[lastIndex]!;
      model.edges.push({ from: from.id, to: next.id, label: tok.label, style, fromCard: null, toCard: null });
      lastIndex = i + 1 + resolved.slice(i + 1).findIndex((r) => r !== null);
    }
  }
  for (const g of groupStack) diagnostics.push(diag("BLOCK_UNCLOSED", 0, 1, `un « end » fermant le sous-graphe « ${g} »`, "fin de source"));
}

/* ----------------------------------------------------------------- classes --- */

const CLASS_RELATIONS = ["<|--", "..|>", "*--", "o--", "-->", "..>"];

/**
 * Les membres d'un bloc `class … { … }` écrit **sur une ligne**. Un membre commence par un marqueur de
 * visibilité ; sans lui, le corps entier est un seul membre. Les membres multilignes passent par le bloc
 * ouvert, qui pousse une ligne à la fois.
 */
function pushClassMembers(model: DiagramModel, classId: string, body: string, diagnostics: DiagramDiagnostic[], ligne: number): void {
  const node = model.nodes.find((n) => n.id === classId);
  if (!node) {
    diagnostics.push(diag("CLASS_DECL_INVALID", ligne, 1, "class Nom { … } écrit après sa déclaration", classId));
    return;
  }
  const morceaux = body.split(/(?=\s*[+\-#~]\s*\p{L})/u).map((s) => s.trim()).filter((s) => s.length > 0);
  for (const m of morceaux) node.attributes.push(m);
}

function parseClass(lines: Line[], model: DiagramModel, diagnostics: DiagramDiagnostic[]): void {
  let currentClass: string | null = null;
  for (const line of lines) {
    const t = line.text;
    if (currentClass !== null) {
      if (t === "}") { currentClass = null; continue; }
      const node = model.nodes.find((n) => n.id === currentClass);
      if (node) node.attributes.push(t);
      continue;
    }
    if (/^class\b/i.test(t)) {
      const rest = t.replace(/^class\b\s*/i, "").trim();
      const oneLine = /^([\p{L}\p{N}_]+)\s*\{(.+)\}$/u.exec(rest);
      if (oneLine) {
        ensureNode(model, oneLine[1]!, oneLine[1]!, "square", line.n, diagnostics);
        pushClassMembers(model, oneLine[1]!, oneLine[2]!, diagnostics, line.n);
        continue;
      }
      const open = /^([\p{L}\p{N}_]+)\s*\{$/u.exec(rest);
      if (open) {
        ensureNode(model, open[1]!, open[1]!, "square", line.n, diagnostics);
        currentClass = open[1]!;
        continue;
      }
      const nom = /^([\p{L}\p{N}_]+)(?:\s+as\s+(.+))?$/u.exec(rest);
      if (!nom) { diagnostics.push(diag("CLASS_DECL_INVALID", line.n, 1, "class Nom { … } ou class Nom", rest.slice(0, 24))); continue; }
      ensureNode(model, nom[1]!, nom[2] ? stripQuotes(nom[2]) : nom[1]!, "square", line.n, diagnostics);
      continue;
    }
    if (/^(namespace|note|cssClass|direction)\b/i.test(t)) {
      diagnostics.push(diag("LINE_NOT_IN_SUBSET", line.n, 1, "class Nom { … }, et une relation A <|-- B : libellé", t.slice(0, 24)));
      continue;
    }
    if (/^title\b/i.test(t)) { model.title = t.replace(/^title\b\s*/i, "").trim(); continue; }
    // « Nom : +champ: Type » — la déclaration libre d'un membre, sans passer par le bloc.
    const membre = /^([\p{L}\p{N}_]+)\s*:\s*(.+)$/u.exec(t);
    if (membre) {
      ensureNode(model, membre[1]!, membre[1]!, "square", line.n, diagnostics);
      pushClassMembers(model, membre[1]!, membre[2]!, diagnostics, line.n);
      continue;
    }
    const rel = /^(\S+)\s+(.+?)\s+(\S+)(?:\s*:\s*(.+))?$/.exec(t);
    if (!rel) { diagnostics.push(diag("LINE_NOT_UNDERSTOOD", line.n, 1, "A <|-- B : libellé", t.slice(0, 30))); continue; }
    const [, leftRaw, opRaw, rightRaw, labelRaw] = rel;
    const op = (opRaw ?? "").trim();
    const known = CLASS_RELATIONS.find((r) => op.includes(r));
    if (!known) {
      diagnostics.push(diag("RELATION_NOT_IN_SUBSET", line.n, t.indexOf(op) + 1, `un opérateur de relation (${CLASS_RELATIONS.join(", ")})`, op));
      continue;
    }
    const lc = /^"([^"]*)"\s*([\p{L}\p{N}_]+)$/u.exec(leftRaw!);
    const leftId = lc ? lc[2]! : stripQuotes(leftRaw!);
    const fromCard = lc ? lc[1]! : null;
    const rm = /^([\p{L}\p{N}_]+)\s+"([^"]*)"$/u.exec(rightRaw!);
    const rightId = rm ? rm[1]! : stripQuotes(rightRaw!);
    const toCard = rm ? rm[2]! : null;
    ensureNode(model, leftId, leftId, "square", line.n, diagnostics);
    ensureNode(model, rightId, rightId, "square", line.n, diagnostics);
    model.edges.push({
      from: leftId,
      to: rightId,
      label: labelRaw ? stripQuotes(labelRaw) : null,
      style: op.includes("<|") ? "inheritance" : op.includes("*") ? "composition" : op.includes("o--") ? "aggregation" : op.includes("..") ? "dotted" : "association",
      fromCard,
      toCard,
    });
  }
  if (currentClass !== null) diagnostics.push(diag("BLOCK_UNCLOSED", 0, 1, `un « } » fermant le bloc de membres de « ${currentClass} »`, "fin de source"));
}

/* --------------------------------------------------------------- séquence --- */

const SEQ_MSG = [
  { token: "-->>", style: "reply" as const },
  { token: "->>", style: "sync" as const },
  { token: "-->", style: "reply" as const },
  { token: "->", style: "sync" as const },
];

function parseSequence(lines: Line[], model: DiagramModel, diagnostics: DiagramDiagnostic[]): void {
  const frameStack: { kind: "loop" | "alt"; label: string; start: number; ligne: number }[] = [];
  for (const line of lines) {
    const t = line.text;
    const decl = /^(participant|actor)\s+(.+)$/i.exec(t);
    if (decl) {
      const rest = decl[2]!.trim();
      const asM = /^([\p{L}\p{N}_]+)\s+as\s+(.+)$/u.exec(rest);
      const id = asM ? asM[1]! : stripQuotes(rest);
      const label = asM ? stripQuotes(asM[2]!) : stripQuotes(rest);
      if (!ID_RE.test(id)) { diagnostics.push(diag("ID_INVALID", line.n, 1, "un identifiant d'acteur", rest.slice(0, 24))); continue; }
      if (!model.actors.some((a) => a.id === id)) {
        model.actors.push({ id, label, kind: decl[1]!.toLowerCase() === "actor" ? "actor" : "participant" });
      }
      continue;
    }
    const frame = /^(loop|alt)\b\s*(.*)$/i.exec(t);
    if (frame) {
      frameStack.push({
        kind: frame[1]!.toLowerCase() === "loop" ? "loop" : "alt",
        label: frame[2]!.trim() || (frame[1]!.toLowerCase() === "loop" ? "boucle" : "alternative"),
        start: model.messages.length,
        ligne: line.n,
      });
      continue;
    }
    if (/^else\b/i.test(t)) {
      const ouvert = frameStack[frameStack.length - 1];
      if (!ouvert || ouvert.kind !== "alt") diagnostics.push(diag("ELSE_WITHOUT_ALT", line.n, 1, "un bloc « alt » ouvert", "else"));
      continue;
    }
    if (/^end$/i.test(t)) {
      const f = frameStack.pop();
      if (!f) { diagnostics.push(diag("BLOCK_UNOPENED", line.n, 1, "un bloc « loop » ou « alt » ouvert", "end")); continue; }
      model.frames.push({ kind: f.kind, label: f.label, from: f.start, to: Math.max(f.start, model.messages.length - 1) });
      continue;
    }
    if (/^(autonumber|activate|deactivate|note|box|break|critical|opt|par|rect|loop\b.*\()/i.test(t)) {
      diagnostics.push(diag("LINE_NOT_IN_SUBSET", line.n, 1, "participant, actor, message, loop, alt, else, end", t.slice(0, 24)));
      continue;
    }
    if (/^title\b/i.test(t)) { model.title = t.replace(/^title\b\s*/i, "").trim(); continue; }
    const m = /^([\p{L}\p{N}_]+)\s*(-->>|->>|-->|->|-\)|\)->)\s*([\p{L}\p{N}_]+)\s*(?::\s*(.*))?$/u.exec(t);
    if (!m) {
      const fleche = /([^\p{L}\p{N}_\s]+)/u.exec(t);
      if (fleche && /[<>]/.test(fleche[1]!)) {
        diagnostics.push(diag("MSG_NOT_IN_SUBSET", line.n, t.indexOf(fleche[1]!) + 1, "une flèche tenue (-->>, ->>, -->, ->)", fleche[1]!));
        continue;
      }
      diagnostics.push(diag("LINE_NOT_UNDERSTOOD", line.n, 1, "De->Vers: libellé", t.slice(0, 30)));
      continue;
    }
    const token = m[2]!;
    if (token === "-)" || token === ")->") {
      diagnostics.push(diag("MSG_NOT_IN_SUBSET", line.n, t.indexOf(token) + 1, "une flèche tenue (-->>, ->>, -->, ->)", token));
      continue;
    }
    const style = SEQ_MSG.find((s) => s.token === token)!.style;
    const from = m[1]!;
    const to = m[3]!;
    for (const id of [from, to]) {
      if (!model.actors.some((a) => a.id === id)) model.actors.push({ id, label: id, kind: "participant" });
    }
    model.messages.push({ from, to, label: m[4] ? stripQuotes(m[4]) : "", style, frame: frameStack.length });
  }
  for (const f of frameStack) diagnostics.push(diag("BLOCK_UNCLOSED", f.ligne, 1, `un « end » fermant le bloc « ${f.label} »`, "fin de source"));
}

/* -------------------------------------------------------------------- ERD --- */

const ER_CARD = /^[|o}{]{1,3}$/;

function parseEr(lines: Line[], model: DiagramModel, diagnostics: DiagramDiagnostic[]): void {
  let currentEntity: string | null = null;
  for (const line of lines) {
    const t = line.text;
    if (currentEntity !== null) {
      if (t === "}") { currentEntity = null; continue; }
      const att = /^([\p{L}\p{N}_]+)\s+([\p{L}\p{N}_]+)(?:\s+(PK|FK|UK))?(?:\s+"([^"]*)")?$/u.exec(t);
      if (!att) { diagnostics.push(diag("ATTRIBUTE_INVALID", line.n, 1, "type nom [PK|FK|UK] [\"commentaire\"]", t.slice(0, 30))); continue; }
      const node = model.nodes.find((n) => n.id === currentEntity);
      if (node) node.attributes.push([att[1], att[2], att[3]].filter(Boolean).join(" ") + (att[4] ? ` "${att[4]}"` : ""));
      continue;
    }
    if (/^title\b/i.test(t)) { model.title = t.replace(/^title\b\s*/i, "").trim(); continue; }
    const block = /^([\p{L}\p{N}_]+)\s*\{$/u.exec(t);
    if (block) {
      ensureNode(model, block[1]!, block[1]!, "entity", line.n, diagnostics);
      currentEntity = block[1]!;
      continue;
    }
    const rel = /^([\p{L}\p{N}_]+)\s+([|o}{]+--[|o}{]+)\s+([\p{L}\p{N}_]+)(?:\s*:\s*(.+))?$/u.exec(t);
    if (!rel) {
      // La ligne a la **forme** d'une relation mais une cardinalité fabriquée : le motif doit le dire, sinon
      // l'opérateur cherche une faute de frappe là où il manque un caractère de crosse.
      const approchante = /^([\p{L}\p{N}_]+)\s+(\S*--\S*)\s+([\p{L}\p{N}_]+)(?:\s*:\s*(.+))?$/u.exec(t);
      if (approchante) {
        diagnostics.push(diag("CARDINALITY_UNKNOWN", line.n, t.indexOf(approchante[2]!) + 1, "une cardinalité faite de | o { } (ex. ||--o{)", approchante[2]!));
        continue;
      }
      diagnostics.push(diag("LINE_NOT_UNDERSTOOD", line.n, 1, "A ||--o{ B : libellé", t.slice(0, 30)));
      continue;
    }
    const [, left, op, right, labelRaw] = rel;
    const sep = op!.indexOf("--");
    const lCard = op!.slice(0, sep);
    const rCard = op!.slice(sep + 2);
    if (!ER_CARD.test(lCard) || !ER_CARD.test(rCard)) {
      diagnostics.push(diag("CARDINALITY_UNKNOWN", line.n, t.indexOf(op!) + 1, "une cardinalité faite de | o { }", op!));
      continue;
    }
    ensureNode(model, left!, left!, "entity", line.n, diagnostics);
    ensureNode(model, right!, right!, "entity", line.n, diagnostics);
    model.edges.push({ from: left!, to: right!, label: labelRaw ? stripQuotes(labelRaw) : null, style: "association", fromCard: lCard, toCard: rCard });
  }
  if (currentEntity !== null) diagnostics.push(diag("BLOCK_UNCLOSED", 0, 1, `un « } » fermant le bloc d'attributs de « ${currentEntity} »`, "fin de source"));
}

/* --------------------------------------------------------------------- C4 --- */

const C4_ELEMENTS: Record<string, NodeShape> = {
  Person: "person",
  Person_Ext: "person",
  System: "system",
  System_Ext: "system",
  Container: "container",
  Container_Ext: "container",
  Component: "container",
  System_Boundary: "container",
  Container_Boundary: "container",
  Enterprise_Boundary: "container",
};

function parseC4(lines: Line[], model: DiagramModel, diagnostics: DiagramDiagnostic[]): void {
  const blockStack: string[] = [];
  for (const line of lines) {
    const t = line.text;
    if (t === "}") {
      if (blockStack.length === 0) diagnostics.push(diag("BLOCK_UNOPENED", line.n, 1, "une frontière ouverte (System_Boundary, Container_Boundary)", "}"));
      else blockStack.pop();
      continue;
    }
    if (/^title\b/i.test(t)) { model.title = t.replace(/^title\b\s*/i, "").trim(); continue; }
    if (/^(UpdateLayout|UpdateElementStyle|UpdateRelStyle|AddElementTag|AddRelTag|EnterBoundary|LeaveBoundary|Layout)/i.test(t)) {
      diagnostics.push(diag("LINE_NOT_IN_SUBSET", line.n, 1, "Person, System, Container, Component, frontière, Rel", t.slice(0, 24)));
      continue;
    }
    const call = /^([\p{L}_]+)\s*\((.*)\)\s*(\{)?$/u.exec(t);
    if (!call) { diagnostics.push(diag("LINE_NOT_UNDERSTOOD", line.n, 1, "Nom(alias, \"libellé\") ou Rel(de, vers, \"libellé\")", t.slice(0, 30))); continue; }
    const [, fn, argsRaw, openBrace] = call;
    const { parts, error } = splitArgs(argsRaw!);
    if (error) { diagnostics.push(diag("ARGS_INVALID", line.n, t.indexOf("(") + 1, "des arguments séparés par des virgules, guillemets fermés", error)); continue; }
    if (/^Rel/i.test(fn!)) {
      if (parts.length < 3) { diagnostics.push(diag("REL_ARGS", line.n, t.indexOf("(") + 1, "Rel(de, vers, \"libellé\")", `${parts.length} argument(s)`)); continue; }
      const from = stripQuotes(parts[0]!);
      const to = stripQuotes(parts[1]!);
      ensureNode(model, from, from, "container", line.n, diagnostics);
      ensureNode(model, to, to, "container", line.n, diagnostics);
      model.edges.push({ from, to, label: stripQuotes(parts[2]!), style: "solid", fromCard: null, toCard: null });
      continue;
    }
    const shape = C4_ELEMENTS[fn!];
    if (!shape) {
      diagnostics.push(diag("ELEMENT_NOT_IN_SUBSET", line.n, 1, `un élément C4 tenu (${Object.keys(C4_ELEMENTS).join(", ")})`, fn!));
      continue;
    }
    if (parts.length < 2) { diagnostics.push(diag("ELEMENT_ARGS", line.n, t.indexOf("(") + 1, "Nom(alias, \"libellé\")", `${parts.length} argument(s)`)); continue; }
    const id = stripQuotes(parts[0]!);
    const label = stripQuotes(parts[1]!);
    const parent = blockStack.length > 0 ? blockStack[blockStack.length - 1]! : null;
    if (fn!.endsWith("_Boundary")) {
      model.groups.push({ id, label, kind: fn!, parent });
      ensureNode(model, id, label, shape, line.n, diagnostics, parent);
      if (!openBrace) diagnostics.push(diag("BLOCK_UNOPENED", line.n, t.length, "un « { » après la frontière", "fin de ligne"));
      blockStack.push(id);
      continue;
    }
    ensureNode(model, id, label, shape, line.n, diagnostics, parent, parts.slice(2).map(stripQuotes).filter((s) => s.length > 0));
  }
  for (const g of blockStack) diagnostics.push(diag("BLOCK_UNCLOSED", 0, 1, `un « } » fermant la frontière « ${g} »`, "fin de source"));
}

/* ------------------------------------------------------------------ entrée --- */

/**
 * Analyse une source Mermaid du sous-ensemble tenu. `model` reste `null` **dès qu'un diagnostic bloque** :
 * le rendu n'affiche jamais un diagramme partiel (FR-004).
 */
export function parseDiagram(source: string): ParseResult {
  const diagnostics: DiagramDiagnostic[] = [];
  const { lines, title } = prepareLines(source);
  if (lines.length === 0) {
    return {
      kind: null,
      model: null,
      diagnostics: [diag("SOURCE_EMPTY", 1, 1, "un en-tête de diagramme (flowchart TD, classDiagram, sequenceDiagram, erDiagram, C4Context)", "source vide")],
    };
  }
  const first = lines[0]!;
  const kind = findKindByHeader(first.text);
  if (!kind) {
    const lower = first.text.toLowerCase().split(/\s/)[0]!;
    const hors = NATURES_HORS_SOUS_ENSEMBLE[lower];
    if (hors) {
      return {
        kind: null,
        model: null,
        diagnostics: [diag("KIND_NOT_IN_SUBSET", first.n, 1, `l'une des natures tenues (${LISTE_TENUES})`, `« ${hors} » n'est pas tenu par ce moteur local`)],
      };
    }
    // Un `flowchart XY` est une **direction** inconnue, pas une nature inconnue : l'opérateur ne corrige pas la même chose.
    const amorce = /^(?:flowchart|graph)\s+(\S+)$/i.exec(first.text);
    if (amorce) {
      return {
        kind: null,
        model: null,
        diagnostics: [diag("DIRECTION_UNKNOWN", first.n, first.text.indexOf(amorce[1]!) + 1, "une direction tenue (TD, TB, LR, RL, BT)", amorce[1]!)],
      };
    }
    return {
      kind: null,
      model: null,
      diagnostics: [diag("HEADER_UNKNOWN", first.n, 1, `un en-tête parmi : ${DIAGRAM_KINDS.filter((k) => k.held).flatMap((k) => [...k.headers]).join(", ")}`, first.text.slice(0, 32))],
    };
  }
  if (!kind.held) {
    return { kind: kind.id, model: null, diagnostics: [diag("KIND_NOT_HELD", first.n, 1, `une nature tenue (${LISTE_TENUES})`, `${kind.label} — ${kind.motif}`)] };
  }
  const direction = /(?:^|\s)(TD|TB|LR|RL|BT)(?:\s|$)/.exec(first.text)?.[1] ?? "TD";
  const model = emptyModel(kind.id, direction);
  if (title) model.title = title;
  const body = lines.slice(1);
  if (kind.id === "flowchart") parseFlow(body, model, diagnostics);
  else if (kind.id === "class") parseClass(body, model, diagnostics);
  else if (kind.id === "sequence") parseSequence(body, model, diagnostics);
  else if (kind.id === "er") parseEr(body, model, diagnostics);
  else parseC4(body, model, diagnostics);

  for (const v of checkModelInvariants(model)) {
    diagnostics.push(diag(v.code, 0, 1, "un modèle cohérent (un nœud déclaré avant d'être relié)", v.detail));
  }
  if (diagnostics.length > 0) return { kind: kind.id, model: null, diagnostics };
  return { kind: kind.id, model, diagnostics: [] };
}

/** Types exposés pour l'import direct (arêtes du modèle). */
export type { DiagramEdge };
