/**
 * specs/030 (C-109 / P073) **T022** — l'export **PNG par Canvas**, tenu hors navigateur.
 *
 * Le dépôt n'a **ni jsdom ni outil de test DOM** (mesuré : `package.json`, 17 dépendances + 13 en
 * dev, aucune des deux) et l'unité n'installe **aucune dépendance** (`plan.md` § 7). Le geste réel —
 * `new Image()` → `drawImage` → `toBlob` — n'est donc pas exécutable ici : il est joué en **E2E**
 * (T026, `e2e/atelier-diagrammes.spec.ts`). Ce que ce fichier prouve, c'est la **partie qui ne
 * demande pas de fenêtre** : l'URL de données, le calcul des dimensions et le refus d'un raster
 * impossible. C'est exactement là que se cache une fausse réussite : un PNG « réussi » dont la
 * largeur est celle de l'écran et non celle du canevas, ou une image non encore chargée dessinée
 * en carré blanc.
 *
 * Le module jugé est **pur** : il ne nomme `document`, `Image` ni `window`, et reçoit le support
 * et l'image en arguments. La garde en est faite à part (`absence-io.test.ts`, T011 prolongée),
 * pas promise ici.
 *
 * ROUGE **JOUÉE** : `log/v9-atelier-ecran-rouge.log` — le module `png.ts` n'existait pas ; la rouge
 * est l'absence de module (même forme que T018, où la voie n'existait pas avant sa tâche).
 * Verte : `log/v9-atelier-ecran-vert.log`.
 */
import { describe, expect, it } from "vitest";

import { renderDiagram } from "./render";
import {
  PNG_ECHELLE_MAX,
  PNG_ECHELLE_MIN,
  cibleRaster,
  rasteriser,
  svgDataUrl,
  type Contexte2D,
  type SourceImage,
  type Support2D,
} from "./png";

/** Un rendu réel : `flux-devis` est un gabarit, donc une entrée tenue par le moteur. */
const FLUX = renderDiagram(["flowchart TD", "A[Demande reçue] --> B([Facturation])"].join("\n"));
if (!FLUX.ok) throw new Error("le gabarit de test ne se rend pas : la mesure n'a plus de sens");
const CANVAS = { largeur: FLUX.canvas.width, hauteur: FLUX.canvas.height };

describe("030 T022 — l'URL de données du SVG", () => {
  it("encode le texte rendu et ne laisse passer aucun exécutable", () => {
    const url = svgDataUrl(FLUX.svg);
    if (url === null) throw new Error("le gabarit ne produit aucune URL de données : la garde n'a plus d'objet");
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(url).not.toContain("<");
    expect(url).not.toContain("#");
    expect(url).not.toContain("\n");
    // Le decode est **réversible** : ce que le moteur a rendu est ce que le navigateur va charger.
    const decode = decodeURIComponent(url.slice("data:image/svg+xml;charset=utf-8,".length));
    expect(decode).toBe(FLUX.svg);
    expect(decode).toContain('role="img"');
  });

  it("une source vide est refusée, pas encodée en URL creuse", () => {
    expect(svgDataUrl("")).toBeNull();
    expect(svgDataUrl("   ")).toBeNull();
  });
});

describe("030 T022 — les dimensions du raster", () => {
  it("à l'échelle 1, le PNG a **la taille du canevas** : ni l'écran, ni un format imposé", () => {
    const cible = cibleRaster({ svg: FLUX.svg, ...CANVAS });
    expect(cible.ok).toBe(true);
    if (!cible.ok) return;
    expect(cible.largeur).toBe(CANVAS.largeur);
    expect(cible.hauteur).toBe(CANVAS.hauteur);
    expect(cible.echelle).toBe(1);
    expect(cible.dataUrl).toBe(svgDataUrl(FLUX.svg));
  });

  it("l'échelle est un **soufflage** du même canevas, et le plafond est nommé", () => {
    const double = cibleRaster({ svg: FLUX.svg, ...CANVAS, echelle: 2 });
    expect(double.ok).toBe(true);
    if (!double.ok) return;
    expect(double.largeur).toBe(CANVAS.largeur * 2);
    expect(double.hauteur).toBe(CANVAS.hauteur * 2);

    const horsPlafond = cibleRaster({ svg: FLUX.svg, ...CANVAS, echelle: PNG_ECHELLE_MAX + 1 });
    expect(horsPlafond.ok).toBe(false);
    if (horsPlafond.ok) return;
    expect(horsPlafond.motif).toContain(String(PNG_ECHELLE_MAX));
    expect(PNG_ECHELLE_MIN).toBe(1);
  });

  it("refuse nommément ce qui ne peut pas être dessiné", () => {
    const motifDe = (entree: Parameters<typeof cibleRaster>[0]) => {
      const r = cibleRaster(entree);
      return r.ok ? null : r.motif;
    };
    expect(motifDe({ svg: "", ...CANVAS })).toBe("SVG_ABSENT");
    expect(motifDe({ svg: FLUX.svg, largeur: 0, hauteur: 10 })).toBe("DIMENSION_NON_POSITIVE");
    expect(motifDe({ svg: FLUX.svg, largeur: 10, hauteur: Number.NaN })).toBe("DIMENSION_NON_POSITIVE");
    // Le refus d'échelle est **nommé avec sa borne et la valeur hors borne** : c'est ce qui permet à
    // l'écran de dire « 0 » plutôt que « une erreur ». Les deux autres motifs sont des constantes.
    expect(motifDe({ svg: FLUX.svg, largeur: 10, hauteur: 10, echelle: 0 })).toContain("ECHELLE_HORS_BORNE");
    expect(motifDe({ svg: FLUX.svg, largeur: 10, hauteur: 10, echelle: 0 })).toContain("0");
    expect(motifDe({ svg: FLUX.svg, largeur: 10, hauteur: 10, echelle: Number.POSITIVE_INFINITY })).toContain(
      "ECHELLE_HORS_BORNE",
    );
  });
});

describe("030 T022 — le dessin sur le support (support et image injectés)", () => {
  /** Le seul enregistrement qui vaille : ce que le navigateur **aurait** reçu comme taille et comme draw. */
  function fauxSupport(): Support2D<SourceImage> & { ctx: { draw: unknown[] | null; appellees: unknown[][] } } {
    const appellees: unknown[][] = [];
    const ctx = { draw: null as unknown[] | null, appellees };
    return {
      width: 0,
      height: 0,
      getContext(type: "2d") {
        if (type !== "2d") return null;
        return {
          drawImage(...args: unknown[]) {
            appellees.push(args);
          },
        } satisfies Contexte2D<SourceImage>;
      },
      ctx,
    };
  }

  it("donne au support la taille cible et dessine à la taille cible", () => {
    const cible = cibleRaster({ svg: FLUX.svg, ...CANVAS, echelle: 2 });
    if (!cible.ok) throw new Error("cible refusée : " + cible.motif);
    const support = fauxSupport();
    const rendu = rasteriser(cible, support, { width: cible.largeur, height: cible.hauteur });
    expect(rendu).toEqual({ dessine: true, largeur: cible.largeur, hauteur: cible.hauteur });
    expect([support.width, support.height]).toEqual([cible.largeur, cible.hauteur]);
    expect(support.ctx.appellees).toEqual([[expect.anything(), 0, 0, cible.largeur, cible.hauteur]]);
  });

  it("refuse une image pas encore chargée : un PNG blanc n'est pas une réussite", () => {
    const cible = cibleRaster({ svg: FLUX.svg, ...CANVAS });
    if (!cible.ok) throw new Error("cible refusée : " + cible.motif);
    const support = fauxSupport();
    expect(rasteriser(cible, support, { width: 0, height: 0 })).toEqual({
      dessine: false,
      motif: "IMAGE_NON_CHARGEE",
    });
    expect(support.ctx.appellees).toEqual([]);
  });

  it("refuse un support sans contexte 2D", () => {
    const cible = cibleRaster({ svg: FLUX.svg, ...CANVAS });
    if (!cible.ok) throw new Error("cible refusée : " + cible.motif);
    const sansContexte: Support2D<SourceImage> = { width: 0, height: 0, getContext: () => null };
    expect(rasteriser(cible, sansContexte, { width: 4, height: 4 })).toEqual({
      dessine: false,
      motif: "CONTEXTE_2D_INDISPONIBLE",
    });
  });
});
