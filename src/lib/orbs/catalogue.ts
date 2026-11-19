/**
 * KelyOS — catalogue des orbes (spec 060, moteur d'orbes).
 *
 * Source de vérité unique : chaque entrée décrit une orbe exposée par le
 * moteur Three.js (`/orb/orb.js` + `/orb/orb_models.js`). `themeKey` est la
 * clé passée à `orbAPI.setTheme()` ; `swatch` est la couleur `base` du thème
 * pour les aperçus UI. `builtin: true` = livrée avec le moteur — la
 * suppression côté utilisateur la retire du catalogue visible, jamais du
 * binaire (l'orbe reste dans `orb.js`, réactivable en un clic).
 */

export interface OrbDef {
  /** Identifiant stable — aussi la clé `themeKey` du moteur. */
  id: string;
  label: string;
  description: string;
  /** Catégorie d'affichage dans le catalogue. */
  family: "classique" | "modèle 3D";
  /** Couleur `base` du thème (aperçu swatch). */
  swatch: string;
  builtin: true;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export const ORB_CATALOGUE: readonly OrbDef[] = [
  {
    id: "default",
    label: "Classique",
    description: "Bleu JARVIS — sphère de particules, le visuel historique.",
    family: "classique",
    swatch: hex(0x4ca8e8),
    builtin: true,
  },
  {
    id: "pastel_blue",
    label: "Bleu pastel",
    description: "Sphère douce bleu ciel — rendu apaisé.",
    family: "classique",
    swatch: hex(0xCADCFC),
    builtin: true,
  },
  {
    id: "sand",
    label: "Sable",
    description: "Teintes chaudes ocre — orbe dorée discrète.",
    family: "classique",
    swatch: hex(0xF6E7D8),
    builtin: true,
  },
  {
    id: "grey",
    label: "Gris",
    description: "Monochrome neutre — se fond dans le bureau.",
    family: "classique",
    swatch: hex(0xE5E7EB),
    builtin: true,
  },
  {
    id: "iron_man",
    label: "Iron Man",
    description: "Rouge électrique — rendu agressif, plus d'énergie.",
    family: "classique",
    swatch: hex(0xd92525),
    builtin: true,
  },
  {
    id: "nvidia",
    label: "NVIDIA",
    description: "Vert signature — clin d'œil au matériel.",
    family: "classique",
    swatch: hex(0x76b900),
    builtin: true,
  },
  {
    id: "anneaux",
    label: "Anneaux",
    description: "Cyan — variante classique orientée anneaux.",
    family: "classique",
    swatch: hex(0x88ccff),
    builtin: true,
  },
  {
    id: "nexus",
    label: "Nexus",
    description: "Modèle 3D — noyau central relié, style réseau.",
    family: "modèle 3D",
    swatch: hex(0x00e5ff),
    builtin: true,
  },
  {
    id: "aether",
    label: "Aether",
    description: "Modèle 3D — violet éthéré, structures fluides.",
    family: "modèle 3D",
    swatch: hex(0x9d4edd),
    builtin: true,
  },
  {
    id: "quanta",
    label: "Quanta",
    description: "Modèle 3D — particules quantiques en suspension.",
    family: "modèle 3D",
    swatch: hex(0x8e44ad),
    builtin: true,
  },
  {
    id: "fracture",
    label: "Fracture",
    description: "Modèle 3D — éclats cyan/orange, énergie fragmentée.",
    family: "modèle 3D",
    swatch: hex(0x00f0ff),
    builtin: true,
  },
  {
    id: "chroma",
    label: "Chroma",
    description: "Modèle 3D — plasma rose/cyan multicolore.",
    family: "modèle 3D",
    swatch: hex(0xff007f),
    builtin: true,
  },
  {
    id: "helion",
    label: "Helion",
    description: "Modèle 3D — ambre solaire, halo intense.",
    family: "modèle 3D",
    swatch: hex(0xffb300),
    builtin: true,
  },
  {
    id: "pulse",
    label: "Pulse",
    description: "Modèle 3D — vert néon, battements rythmés.",
    family: "modèle 3D",
    swatch: hex(0x00e676),
    builtin: true,
  },
  {
    id: "nova",
    label: "Nova",
    description: "Modèle 3D — orange incandescent, explosion contenue.",
    family: "modèle 3D",
    swatch: hex(0xff3d00),
    builtin: true,
  },
  {
    id: "spectra",
    label: "Spectra",
    description: "Modèle 3D — magenta/cyan, spectre complet.",
    family: "modèle 3D",
    swatch: hex(0xd500f9),
    builtin: true,
  },
  {
    id: "echo",
    label: "Echo",
    description: "Modèle 3D — construction animée signature (bleu/orange).",
    family: "modèle 3D",
    swatch: hex(0x00cfff),
    builtin: true,
  },
];

// Défaut = modèle 3D signature Jarvis (retour propriétaire 14/11 : la sphère
// de particules « Classique » est reléguée au catalogue, plus au premier plan).
export const DEFAULT_ORB_ID = "nexus";

export function orbById(id: string): OrbDef | undefined {
  return ORB_CATALOGUE.find((o) => o.id === id);
}
