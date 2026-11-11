/**
 * Atelier — rendu **SVG** déterministe (`specs/030`, FR-002 et FR-005).
 *
 * Deux règles commandent ce fichier :
 *
 * 1. **Rien n'est injecté.** Toute étiquette passant par le texte source de l'utilisateur est échappée, et
 *    les mots-clés d'un rendu exécuté (`script`, `foreignObject`, `javascript:`, tout attribut en `on…`) sont
 *    refusés **avant** d'atteindre la chaîne de sortie. Un SVG d'atelier n'est pas un document HTML.
 * 2. **Rien n'est laissé au hasard.** Pas d'horloge, pas d'`Math.random`, pas d'identifiant de session : le
 *    même modèle produit l'octet près la même sortie (`SC-001`), ce qui rend la preuve live re-jouable.
 */

import type { EdgeStyle } from "./model";
import type { LayoutCanvas, LayoutEdge, LayoutBox } from "./layout";

const INK = "#1d2330";
const LINE = "#41506b";
const FILL = "#ffffff";
const SOFT = "#eef2fb";
const GROUP_FILL = "#f7f9ff";
const GROUP_STROKE = "#b9c6e4";
const FRAME_STROKE = "#8ea0c4";
const FONT = "system-ui, -apple-system, Segoe UI, Roboto, sans-serif";

/** Échappement XML : la seule barrière entre le texte de l'utilisateur et l'arbre SVG. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Garde-fou de sortie (`FR-005`). Portée : la **source** du diagramme, pas seulement les étiquettes — un
 * `click "javascript:…"` ou un bloc `<svg>` imbriqué doit être refusé à la lecture, pas nettoyé au rendu.
 */
export const FORBIDDEN_SOURCE_PATTERNS: { readonly pattern: RegExp; readonly motif: string }[] = [
  { pattern: /<\s*script/i, motif: "un élément « script » dans la source" },
  { pattern: /<\s*foreignObject/i, motif: "un élément « foreignObject » dans la source" },
  { pattern: /javascript\s*:/i, motif: "une URL « javascript: »" },
  { pattern: /\son[a-z]+\s*=/i, motif: "un gestionnaire d'événement en ligne (« onclick », « onload »…)" },
  { pattern: /<\s*svg/i, motif: "un document SVG imbriqué dans la source" },
  { pattern: /data\s*:\s*text\/html/i, motif: "une URL « data:text/html »" },
];

export function findForbiddenSource(source: string): string | null {
  for (const { pattern, motif } of FORBIDDEN_SOURCE_PATTERNS) if (pattern.test(source)) return motif;
  return null;
}

/** Nombre rendu de façon stable : un décimale au plus, sans « .0 » traîné. */
function num(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

const MARKERS: Record<string, string> = {
  solid: "arrow",
  dotted: "arrow",
  thick: "arrow",
  association: "arrow",
  inheritance: "triangle",
  composition: "diamond",
  aggregation: "openDiamond",
};

function markerFor(style: EdgeStyle): string {
  return MARKERS[style] ?? "arrow";
}

function dashArray(style: EdgeStyle): string {
  return style === "dotted" ? ' stroke-dasharray="4 4"' : "";
}

function strokeWidth(style: EdgeStyle): string {
  return num(style === "thick" ? 3 : 1.6);
}

/**
 * Le rayon est un **paramètre**, pas un attribut collé après coup. La première version écrivait
 * `rx="6" ry="6"` puis laissait l'appelant ajouter `rx="12" ry="12"` : deux attributs du même nom sur un
 * élément, donc un XML **non bien formé**. Le navigateur refuse alors de charger l'image (`naturalWidth`
 * mesuré à 0 en G7, `log/v9-g7-e2e-atelier-png.log`) et l'export PNG ne peut rien rastériser — une
 * comparaison de chaînes, elle, ne voit pas la duplication.
 */
function rect(b: LayoutBox, extra = "", rayon = 6): string {
  const r = num(rayon);
  return `<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" rx="${r}" ry="${r}"${extra} />`;
}

/** Le dessin de chaque forme tenue. Une forme inconnue retombe sur la boîte — jamais sur du vide. */
function shape(b: LayoutBox): string {
  const fill = `fill="${FILL}"`;
  const stroke = `stroke="${LINE}" stroke-width="1.6"`;
  const base = `${fill} ${stroke}`;
  switch (b.shape) {
    case "round":
      return rect(b, ` ${base}`, 12);
    case "stadium":
      return rect(b, ` ${base}`, b.h / 2);
    case "subroutine": {
      const t = 8;
      return `<path d="M${num(b.x + t)},${num(b.y)} H${num(b.x + b.w - t)} v${num(b.h)} H${num(b.x + t)} Z" ${base} />`
        + `<line x1="${num(b.x + t)}" y1="${num(b.y)}" x2="${num(b.x + t)}" y2="${num(b.y + b.h)}" stroke="${LINE}" stroke-width="1.6" />`
        + `<line x1="${num(b.x + b.w - t)}" y1="${num(b.y)}" x2="${num(b.x + b.w - t)}" y2="${num(b.y + b.h)}" stroke="${LINE}" stroke-width="1.6" />`;
    }
    case "database": {
      const ry = 10;
      return `<path d="M${num(b.x)},${num(b.y + ry)} a${num(b.w / 2)},${num(ry)} 0 0 1 ${num(b.w)},0 v${num(b.h - 2 * ry)} a${num(b.w / 2)},${num(ry)} 0 0 1 ${num(-b.w)},0 Z" ${base} />`
        + `<ellipse cx="${num(b.x + b.w / 2)}" cy="${num(b.y + ry)}" rx="${num(b.w / 2)}" ry="${num(ry)}" ${base} />`;
    }
    case "diamond": {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      return `<path d="M${num(cx)},${num(b.y)} L${num(b.x + b.w)},${num(cy)} L${num(cx)},${num(b.y + b.h)} L${num(b.x)},${num(cy)} Z" ${base} />`;
    }
    case "actor": {
      const cx = b.x + b.w / 2;
      const headR = 9;
      const headY = b.y + headR;
      const bodyTop = headY + headR;
      return `<circle cx="${num(cx)}" cy="${num(headY)}" r="${num(headR)}" ${base} />`
        + `<line x1="${num(cx)}" y1="${num(bodyTop)}" x2="${num(cx)}" y2="${num(b.y + b.h - 18)}" ${stroke} />`
        + `<line x1="${num(cx - 16)}" y1="${num(bodyTop + 12)}" x2="${num(cx + 16)}" y2="${num(bodyTop + 12)}" ${stroke} />`
        + `<line x1="${num(cx)}" y1="${num(b.y + b.h - 18)}" x2="${num(cx - 12)}" y2="${num(b.y + b.h)}" ${stroke} />`
        + `<line x1="${num(cx)}" y1="${num(b.y + b.h - 18)}" x2="${num(cx + 12)}" y2="${num(b.y + b.h)}" ${stroke} />`;
    }
    case "person": {
      const cx = b.x + 26;
      const box = rect(b, ` fill="${SOFT}" ${stroke}`);
      return `${box}<circle cx="${num(cx)}" cy="${num(b.y + 16)}" r="8" ${stroke} fill="none" />`
        + `<path d="M${num(cx - 11)},${num(b.y + b.h - 10)} v-8 a11,11 0 0 1 22,0 v8 Z" ${stroke} fill="none" />`;
    }
    case "container":
      return rect(b, ` fill="${GROUP_FILL}" stroke="${GROUP_STROKE}" stroke-width="1.4"`);
    case "system": {
      const box = rect(b, ` fill="${SOFT}" ${stroke}`);
      return `${box}<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="10" fill="${LINE}" stroke="none" />`;
    }
    case "entity": {
      const box = rect(b, ` fill="${FILL}" ${stroke}`);
      return `${box}<line x1="${num(b.x)}" y1="${num(b.y + 26)}" x2="${num(b.x + b.w)}" y2="${num(b.y + 26)}" stroke="${LINE}" stroke-width="1.2" />`;
    }
    case "square":
    default:
      return rect(b, ` ${base}`);
  }
}

function textBlock(b: LayoutBox): string {
  const lines = [b.label, ...b.attributes].filter((l) => l.length > 0);
  const centerX = num(b.x + b.w / 2);
  const isEntity = b.shape === "entity";
  const firstY = isEntity ? b.y + 17 : b.y + 18;
  return lines
    .map((line, i) => {
      const weight = i === 0 ? ' font-weight="600"' : "";
      const anchor = isEntity && i > 0 ? ' text-anchor="start"' : ' text-anchor="middle"';
      const x = isEntity && i > 0 ? num(b.x + 10) : centerX;
      return `<text x="${x}" y="${num(firstY + i * 20)}"${anchor} font-family="${FONT}" font-size="${i === 0 ? 13 : 12}" fill="${INK}"${weight}>${escapeXml(line)}</text>`;
    })
    .join("");
}

function edgePath(e: LayoutEdge): string {
  const marker = markerFor(e.style);
  return `<line x1="${num(e.x1)}" y1="${num(e.y1)}" x2="${num(e.x2)}" y2="${num(e.y2)}" stroke="${LINE}"`
    + ` stroke-width="${strokeWidth(e.style)}"${dashArray(e.style)} marker-end="url(#${marker})" />`;
}

function edgeLabel(e: LayoutEdge): string {
  const parts: string[] = [];
  if (e.label) {
    const w = e.label.length * 6.6 + 10;
    parts.push(`<rect x="${num(e.mx - w / 2)}" y="${num(e.my - 12)}" width="${num(w)}" height="16" rx="3" fill="${FILL}" stroke="none" opacity="0.92" />`);
    parts.push(`<text x="${num(e.mx)}" y="${num(e.my)}" text-anchor="middle" dominant-baseline="middle" font-family="${FONT}" font-size="11.5" fill="${INK}">${escapeXml(e.label)}</text>`);
  }
  if (e.fromCard) parts.push(cardLabel(e.x1, e.y1, e.fromCard));
  if (e.toCard) parts.push(cardLabel(e.x2, e.y2, e.toCard));
  return parts.join("");
}

/** Les crosses d'ERD, posées à l'extrémité de l'arête : de la donnée, pas de la décoration. */
function cardLabel(x: number, y: number, card: string): string {
  const shown = card.replace(/\|/g, "1").replace(/o/g, "0").replace(/}/g, "N").replace(/\{/g, "N");
  return `<text x="${num(x)}" y="${num(y - 6)}" text-anchor="middle" font-family="${FONT}" font-size="11" fill="${LINE}">${escapeXml(shown)}</text>`;
}

function defs(): string {
  return `<defs>`
    + `<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`
    + `<path d="M0,0 L10,5 L0,10 z" fill="${LINE}" /></marker>`
    + `<marker id="triangle" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="9" markerHeight="9" orient="auto-start-reverse">`
    + `<path d="M0,12 L6,0 L12,12 Z" fill="${FILL}" stroke="${LINE}" stroke-width="1.4" /></marker>`
    + `<marker id="diamond" viewBox="0 0 14 14" refX="13" refY="7" markerWidth="10" markerHeight="10" orient="auto-start-reverse">`
    + `<path d="M0,7 L7,0 L14,7 L7,14 Z" fill="${LINE}" stroke="${LINE}" stroke-width="1.2" /></marker>`
    + `<marker id="openDiamond" viewBox="0 0 14 14" refX="13" refY="7" markerWidth="10" markerHeight="10" orient="auto-start-reverse">`
    + `<path d="M0,7 L7,0 L14,7 L7,14 Z" fill="${FILL}" stroke="${LINE}" stroke-width="1.4" /></marker>`
    + `</defs>`;
}

/**
 * Description textuelle du rendu (`FR-006`, RGAA 1.1) : elle est écrite **dans** le `<desc>`, donc un lecteur
 * d'écran lit la structure et pas seulement « image ». Elle est dérivée du modèle, jamais de l'image.
 */
export function describeCanvas(canvas: LayoutCanvas): string {
  const bits: string[] = [];
  if (canvas.title) bits.push(`Titre : ${canvas.title}.`);
  if (canvas.actors.length > 0) {
    bits.push(`Acteurs : ${canvas.actors.map((a) => a.label).join(", ")}.`);
    bits.push(`${canvas.edges.length} message(s) dans l'ordre : ${canvas.edges.map((e) => `${e.from?.label ?? "?"} → ${e.label ?? "sans étiquette"}`).join("; ")}.`);
  } else {
    if (canvas.groups.length > 0) bits.push(`Frontières : ${canvas.groups.map((g) => g.label).join(", ")}.`);
    bits.push(`${canvas.boxes.length} élément(s) : ${canvas.boxes.map((b) => b.label).join(", ")}.`);
    bits.push(`${canvas.edges.length} liaison(s) : ${canvas.edges.map((e) => `${e.from?.label ?? "?"} → ${e.to?.label ?? "?"}${e.label ? ` (${e.label})` : ""}`).join("; ")}.`);
  }
  return bits.join(" ");
}

/** Le rendu complet. Une source vide rend un canvas vide — ce n'est pas une erreur, c'est un diagramme sans élément. */
export function renderSvg(canvas: LayoutCanvas): string {
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${num(canvas.width)}" height="${num(canvas.height)}"`);
  parts.push(` viewBox="0 0 ${num(canvas.width)} ${num(canvas.height)}" role="img" font-size="13">`);
  parts.push(`<title>${escapeXml(canvas.title ?? "Diagramme")}</title>`);
  parts.push(`<desc>${escapeXml(describeCanvas(canvas))}</desc>`);
  parts.push(defs());
  parts.push(`<rect x="0" y="0" width="${num(canvas.width)}" height="${num(canvas.height)}" fill="${FILL}" stroke="${GROUP_STROKE}" stroke-width="1" />`);
  parts.push(`<g aria-hidden="true">`);
  parts.push(`<rect width="${num(canvas.width)}" height="${num(canvas.height)}" fill="${FILL}" />`);
  parts.push(`</g>`);

  for (const g of canvas.groups) {
    parts.push(shape(g));
    parts.push(`<text x="${num(g.x + 12)}" y="${num(g.y + 18)}" font-family="${FONT}" font-size="12" font-weight="600" fill="${LINE}">${escapeXml(g.label)}</text>`);
  }
  for (const f of canvas.frames) {
    parts.push(`<rect x="${num(f.x)}" y="${num(f.y)}" width="${num(f.w)}" height="${num(f.h)}" fill="none" stroke="${FRAME_STROKE}" stroke-width="1.2" stroke-dasharray="6 4" rx="4" />`);
    const tag = `${f.kind === "alt" ? "alt" : "loop"}${f.label ? ` ${f.label}` : ""}`;
    const tw = tag.length * 6.4 + 12;
    parts.push(`<path d="M${num(f.x)},${num(f.y)} h${num(tw)} l-8,8 h-${num(tw - 8)} Z" fill="${SOFT}" stroke="${FRAME_STROKE}" stroke-width="1" />`);
    parts.push(`<text x="${num(f.x + 6)}" y="${num(f.y + 7)}" font-family="${FONT}" font-size="10.5" fill="${LINE}">${escapeXml(tag)}</text>`);
  }
  for (const e of canvas.edges) parts.push(edgePath(e));
  for (const e of canvas.edges) parts.push(edgeLabel(e));
  for (const b of canvas.boxes) {
    parts.push(shape(b));
    parts.push(textBlock(b));
  }
  if (canvas.title) {
    parts.push(`<text x="${num(canvas.width / 2)}" y="26" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="700" fill="${INK}">${escapeXml(canvas.title)}</text>`);
  }
  parts.push(`</svg>`);
  return parts.join("");
}
