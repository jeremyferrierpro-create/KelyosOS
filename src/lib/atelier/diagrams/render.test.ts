/**
 * Feature 030 (C-109 / P073) T009–T011 — le rendu, et ce qu'il refuse de devenir.
 *
 * Trois familles de preuves :
 *  - **sécurité de sortie** (`FR-005`, SC-003) : une source hostile est refusée, et une étiquette hostile est
 *    échappée — un SVG d'atelier n'exécute rien ;
 *  - **accessibilité** (`FR-006`) : `role="img"`, un `<title>` et un `<desc>` **dérivés du modèle**, pas décorés ;
 *  - **déterminisme** (`SC-001`) : la même source rend le même octet, et chaque gabarit livré se rend.
 */
import { describe, expect, it } from "vitest";
import { renderDiagram } from "./render";
import { escapeXml, findForbiddenSource, renderSvg } from "./svg";
import { layoutDiagram } from "./layout";
import { parseDiagram } from "./parse";
import { DIAGRAM_TEMPLATES } from "./templates";
import { HELD_KINDS } from "./kinds";

describe("FR-005 / SC-003 — la sortie ne peut pas exécuter", () => {
  const hostiles = [
    'flowchart TD\nA<script>alert(1)</script> --> B',
    'flowchart TD\nA --> B\nclick B "javascript:alert(1)"',
    'flowchart TD\nA["<img src=x onerror=alert(1)>"] --> B',
    'flowchart TD\nA[données] --> B[<foreignObject><body xmlns="http://www.w3.org/1999/xhtml">x</body></foreignObject>]',
    'flowchart TD\nA --> B\n%% <a href="data:text/html,<script>alert(1)</script>">lien</a>',
  ];

  it.each(hostiles)("la source hostile est refusée avant tout rendu : « $source »", (source) => {
    const r = renderDiagram(source);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.diagnostics[0]!.code).toBe("HOSTILE_SOURCE");
      expect(r.motif && r.motif.length).toBeGreaterThan(0);
    }
  });

  it("le refus est porté par un motif nommé, pas par un « c'est pas bien »", () => {
    expect(findForbiddenSource('A["javascript:x"]')).toMatch(/javascript/i);
    expect(findForbiddenSource("A[<script>alert(1)</script>]")).toMatch(/script/i);
    expect(findForbiddenSource("flowchart TD\nA --> B")).toBeNull();
  });

  it("une étiquette qui imite du balisage ressort échappée, jamais en nœud", () => {
    const r = renderDiagram('flowchart TD\nA["<b>gras</b> & \"cité\""] --> B');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.svg).toContain("&lt;b&gt;gras&lt;/b&gt;");
    expect(r.svg).not.toContain("<b>gras</b>");
    expect(r.svg).not.toMatch(/<script|foreignObject|javascript:/i);
  });

  it("escapeXml couvre les cinq caractères qui cassent un arbre", () => {
    expect(escapeXml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &apos;");
  });
});

describe("FR-006 — le rendu est dictable", () => {
  it("chaque nature tenue rend un SVG avec role, titre et description", () => {
    for (const t of DIAGRAM_TEMPLATES) {
      const r = renderDiagram(t.source);
      expect(r.ok, `gabarit ${t.id} refusé`).toBe(true);
      if (!r.ok) continue;
      expect(r.svg).toMatch(/^<svg /);
      expect(r.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(r.svg).toContain('role="img"');
      expect(r.svg).toMatch(/<title>[^<]+<\/title>/);
      expect(r.svg).toMatch(/<desc>[^<]{20,}<\/desc>/);
      expect(r.svg.endsWith("</svg>")).toBe(true);
    }
  });

  it("la description nomme les éléments et les liaisons, pas seulement « image »", () => {
    const r = renderDiagram(["flowchart TD", "Devis --> Commande", "Commande --> Facture"].join("\n"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.description).toMatch(/3 élément/);
    expect(r.description).toMatch(/Devis → Commande/);
  });

  it("une source sans élément rend un canvas vide sans lever", () => {
    const r = renderDiagram("flowchart TD");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.canvas.boxes).toEqual([]);
    expect(r.canvas.width).toBeGreaterThanOrEqual(320);
  });
});

describe("SC-001 — le même dessin, octet pour octet", () => {
  it("deux rendus de la même source sont identiques", () => {
    const source = DIAGRAM_TEMPLATES[2]!.source;
    const a = renderDiagram(source);
    const b = renderDiagram(source);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.svg).toBe(b.svg);
  });

  it("aucune horloge ni surface aléatoire dans la chaîne de rendu", () => {
    const r = renderDiagram(DIAGRAM_TEMPLATES[0]!.source);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.svg).not.toMatch(/(date|time|random|session|uuid|nanoid)/i);
  });
});

describe("T010 — les gabarits livrés se relisent", () => {
  it("cinq gabarits, un par nature tenue, chacun sans diagnostic", () => {
    expect(DIAGRAM_TEMPLATES).toHaveLength(HELD_KINDS.length);
    expect(new Set(DIAGRAM_TEMPLATES.map((t) => t.kind)).size).toBe(HELD_KINDS.length);
    for (const t of DIAGRAM_TEMPLATES) {
      const p = parseDiagram(t.source);
      expect(p.diagnostics, `gabarit ${t.id} : ${JSON.stringify(p.diagnostics)}`).toEqual([]);
      expect(p.model).not.toBeNull();
      const canvas = layoutDiagram(p.model!);
      expect(canvas.boxes.length + canvas.actors.length, `gabarit ${t.id} vide`).toBeGreaterThan(0);
      expect(canvas.edges.length, `gabarit ${t.id} sans liaison`).toBeGreaterThan(0);
    }
  });

  it("les gabarits sont écrits en français et expliquent ce qu'ils montrent", () => {
    for (const t of DIAGRAM_TEMPLATES) {
      expect(t.label.length).toBeGreaterThan(4);
      expect(t.aide.split(" ").length, t.id).toBeGreaterThanOrEqual(6);
      expect(t.source).toMatch(/[éèêàûç]/);
    }
  });
});

describe("layout — la mise en page est calculée, jamais stockée", () => {
  it("la largeur d'une boîte suit la longueur de son texte", () => {
    const court = layoutDiagram(parseDiagram("flowchart TD\nA[courts]").model!);
    const long = layoutDiagram(parseDiagram("flowchart TD\nA[un libellé volontairement très long]").model!);
    expect(long.boxes[0]!.w).toBeGreaterThan(court.boxes[0]!.w);
  });

  it("un flux TD empile les rangs sur y et un flux LR sur x", () => {
    const td = layoutDiagram(parseDiagram("flowchart TD\nA --> B --> C").model!);
    const lr = layoutDiagram(parseDiagram("flowchart LR\nA --> B --> C").model!);
    const [a1, b1] = [td.boxes.find((x) => x.id === "A")!, td.boxes.find((x) => x.id === "B")!];
    const [a2, b2] = [lr.boxes.find((x) => x.id === "A")!, lr.boxes.find((x) => x.id === "B")!];
    expect(b1.y).toBeGreaterThan(a1.y);
    expect(Math.abs(b1.x - a1.x)).toBeLessThan(2);
    expect(b2.x).toBeGreaterThan(a2.x);
    expect(Math.abs(b2.y - a2.y)).toBeLessThan(2);
  });

  it("une frontière entoure ses enfants", () => {
    const r = parseDiagram(["flowchart TD", "subgraph bord [Bord]", "A --> B", "end"].join("\n"));
    expect(r.diagnostics).toEqual([]);
    const c = layoutDiagram(r.model!);
    expect(c.groups).toHaveLength(1);
    const g = c.groups[0]!;
    for (const id of ["A", "B"]) {
      const n = c.boxes.find((b) => b.id === id)!;
      expect(n.x).toBeGreaterThanOrEqual(g.x);
      expect(n.x + n.w).toBeLessThanOrEqual(g.x + g.w);
      expect(n.y).toBeGreaterThanOrEqual(g.y);
      expect(n.y + n.h).toBeLessThanOrEqual(g.y + g.h);
    }
  });

  it("une séquence pose ses acteurs en tête et ses messages en ordre", () => {
    const r = parseDiagram(DIAGRAM_TEMPLATES[2]!.source);
    const c = layoutDiagram(r.model!);
    expect(c.actors.length).toBeGreaterThan(1);
    const ys = c.edges.map((e) => e.y1);
    expect([...ys].sort((p, q) => p - q)).toEqual(ys);
    expect(c.frames.length).toBeGreaterThan(0);
  });

  it("les coordonnées restent dans le canvas", () => {
    for (const t of DIAGRAM_TEMPLATES) {
      const c = layoutDiagram(parseDiagram(t.source).model!);
      for (const b of [...c.boxes, ...c.groups]) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(c.width);
        expect(b.y + b.h).toBeLessThanOrEqual(c.height);
      }
    }
  });

  it("un cycle dans un flux ne suspend pas le classement", () => {
    const r = parseDiagram("flowchart TD\nA --> B\nB --> C\nC --> A");
    expect(r.model, JSON.stringify(r.diagnostics)).not.toBeNull();
    const c = layoutDiagram(r.model!);
    expect(c.boxes).toHaveLength(3);
    expect(renderSvg(c).length).toBeGreaterThan(200);
  });
});

/**
 * ROUGE JOUÉE EN G7 (`log/v9-g7-e2e-atelier-png.log`) : le navigateur rendait `naturalWidth = 0` sur
 * l'image de l'écran et l'export PNG répondait « le SVG n'a pas pu être chargé ». La cause, mesurée en
 * dumpant le gabarit (`log/v9-atelier-gabarit.svg`) : le dernier `<rect>` portait `rx="6" ry="6" …
 * rx="22" ry="22"` — **attributs en double**, donc XML non bien formé, donc image refusée. Aucune
 * comparaison de chaînes ne le voyait : la garde juge désormais la **forme** du document.
 */
function attributsEnDouble(svg: string): string[] {
  const fautes: string[] = [];
  for (const m of svg.matchAll(/<([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*\/?>/g)) {
    const vus = new Set<string>();
    for (const a of m[2]!.matchAll(/([\w:-]+)\s*=/g)) {
      if (vus.has(a[1]!)) fautes.push(`${m[1]}.${a[1]}`);
      vus.add(a[1]!);
    }
  }
  return fautes;
}

describe("le SVG est chargeable par un navigateur : aucun attribut en double", () => {
  it("les cinq gabarits livrés n'ont aucun attribut répété sur un même élément", () => {
    for (const t of DIAGRAM_TEMPLATES) {
      const r = renderDiagram(t.source);
      expect(r.ok, t.id).toBe(true);
      if (!r.ok) continue;
      expect(attributsEnDouble(r.svg), `${t.id} : ${attributsEnDouble(r.svg).join(", ")}`).toEqual([]);
    }
  });

  it("les formes à rayon variable (`round`, `stadium`) n'écrivent le rayon qu'une fois", () => {
    const r = renderDiagram("flowchart TD\nA([Départ]) --> B(Étape ronde) --> C[Fin]");
    const refus = r.ok ? "" : JSON.stringify(r.diagnostics);
    expect(r.ok, refus).toBe(true);
    if (!r.ok) return;
    expect(attributsEnDouble(r.svg)).toEqual([]);
    const rayons = [...r.svg.matchAll(/<rect[^>]*\brx="([^"]+)"/g)].map((m) => m[1]!);
    expect(rayons.length, "trois boîtes, trois rayons").toBe(3);
    expect(new Set(rayons).size, "les rayons diffèrent selon la forme").toBeGreaterThan(1);
  });

  it("la garde mord : un attribut répété est nommé, pas ignoré", () => {
    expect(attributsEnDouble('<rect x="0" rx="6" ry="6" rx="22" ry="22" />')).toEqual(["rect.rx", "rect.ry"]);
    expect(attributsEnDouble('<rect x="0" y="1" rx="6" ry="6" />')).toEqual([]);
  });
});
