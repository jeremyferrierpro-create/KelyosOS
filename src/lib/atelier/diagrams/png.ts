/**
 * Atelier — export **PNG par Canvas**, partie tenant hors navigateur (`specs/030`, T022, FR-015).
 *
 * Le geste complet est `new Image()` → `drawImage` → `toBlob` : il a besoin d'une fenêtre, et le dépôt
 * n'a **ni jsdom ni outil de test DOM** (mesuré sur `package.json`) tout en refusant **toute dépendance
 * nouvelle** (`plan.md` § 7). Le module sépare donc ce qui se prouve sans navigateur — l'URL de données,
 * le calcul des dimensions, le refus d'un raster impossible — de la couture `document`/`Image`, qui reste
 * dans l'écran et se joue en E2E (T026).
 *
 * Pourquoi cette séparation n'est pas une esquive : le défaut réel d'un export PNG « qui marche », c'est
 * la **taille**. Un raster pris sur la largeur de l'écran, ou dessiné pendant que l'image n'est pas
 * encore chargée, rend un fichier valide et faux. Ces deux-là se jugent sans fenêtre, donc ils sont jugés.
 *
 * Le module reste **pur** : aucun `document`, aucun `Image`, aucun `window`, aucune horloge — le support
 * et l'image entrent en arguments. La garde en est faite par lecture de code (`absence-io.test.ts`).
 */

/** Plafond de soufflage : au-delà, on produit un fichier que personne ne relit. */
export const PNG_ECHELLE_MIN = 1;
export const PNG_ECHELLE_MAX = 4;

const PREFIXE_DATA_URL = "data:image/svg+xml;charset=utf-8,";

/**
 * URL de données du SVG **tel qu'il a été rendu**. `null` sur une source vide : une URL creuse se
 * charge volontiers et dessine un rectangle blanc, ce qui est une réussite fausse.
 */
export function svgDataUrl(svg: string): string | null {
  if (typeof svg !== "string" || svg.trim().length === 0) return null;
  return PREFIXE_DATA_URL + encodeURIComponent(svg);
}

export interface EntreeRaster {
  svg: string;
  largeur: number;
  hauteur: number;
  echelle?: number;
}

export type CibleRaster =
  | { ok: true; largeur: number; hauteur: number; echelle: number; dataUrl: string }
  | { ok: false; motif: string };

/** Le raster visé, calculé depuis le **canevas** du moteur — jamais depuis la fenêtre. */
export function cibleRaster(entree: EntreeRaster): CibleRaster {
  const dataUrl = svgDataUrl(entree.svg);
  if (dataUrl === null) return { ok: false, motif: "SVG_ABSENT" };

  const { largeur, hauteur } = entree;
  if (!Number.isFinite(largeur) || !Number.isFinite(hauteur) || largeur <= 0 || hauteur <= 0) {
    return { ok: false, motif: "DIMENSION_NON_POSITIVE" };
  }

  const echelle = entree.echelle ?? PNG_ECHELLE_MIN;
  if (!Number.isFinite(echelle) || echelle < PNG_ECHELLE_MIN || echelle > PNG_ECHELLE_MAX) {
    return {
      ok: false,
      motif: `ECHELLE_HORS_BORNE : ${echelle} pour un intervalle tenu de ${PNG_ECHELLE_MIN} à ${PNG_ECHELLE_MAX}`,
    };
  }

  return {
    ok: true,
    largeur: Math.round(largeur * echelle),
    hauteur: Math.round(hauteur * echelle),
    echelle,
    dataUrl,
  };
}

/**
 * Ce que le navigateur sait faire d'un canevas 2D. Le test passe un enregistreur à la place.
 *
 * `I` est le type de **l'image que l'écran tient déjà** (`HTMLImageElement` en vrai, un `{width,height}`
 * au test). Sans ce paramètre, aucune `HTMLCanvasElement` réelle ne satisfait `Support2D` : le
 * `drawImage` du navigateur attend un `CanvasImageSource`, pas un objet-taille — et lui passer un
 * objet-taille serait un `TypeError` à l'exécution, donc un export qui « marche » au test et casse
 * dans le navigateur.
 */
export interface Contexte2D<I> {
  drawImage(image: I, dx: number, dy: number, dw: number, dh: number): void;
}

/** La seule chose que le module lise sur l'image : a-t-elle une taille intrinsèque exploitable ? */
export interface SourceImage {
  width: number;
  height: number;
}

export interface Support2D<I> {
  width: number;
  height: number;
  getContext(type: "2d"): Contexte2D<I> | null;
}

export type RenduRaster = { dessine: true; largeur: number; hauteur: number } | { dessine: false; motif: string };

/**
 * Dimensionne le support puis dessine. Deux refus, et ce sont les deux pannes réelles :
 * `CONTEXTE_2D_INDISPONIBLE` (le support ne rend pas) et `IMAGE_NON_CHARGEE` (taille intrinsèque à
 * zéro = l'image n'a pas encore décodé ; dessiner là produit un PNG vide et un succès d'export).
 */
export function rasteriser<I extends SourceImage>(
  cible: Extract<CibleRaster, { ok: true }>,
  support: Support2D<I>,
  image: I,
): RenduRaster {
  support.width = cible.largeur;
  support.height = cible.hauteur;

  if (!Number.isFinite(image.width) || !Number.isFinite(image.height) || image.width <= 0 || image.height <= 0) {
    return { dessine: false, motif: "IMAGE_NON_CHARGEE" };
  }

  const contexte = support.getContext("2d");
  if (!contexte) return { dessine: false, motif: "CONTEXTE_2D_INDISPONIBLE" };

  contexte.drawImage(image, 0, 0, cible.largeur, cible.hauteur);
  return { dessine: true, largeur: cible.largeur, hauteur: cible.hauteur };
}
