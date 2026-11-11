/**
 * Registre des écarts nommés du catalogue — feature 041 (C-120), décision **D-6**.
 *
 * Pourquoi ce fichier existe séparément de `engines.ts` : l'audit avait pour engagement
 * (FR-006) d'« ajouter l'entrée `dev-delivery`, `PLANNED` ». La mesure a rendu un conflit
 * réel : `catalogue.test.ts:224` (invariant instauré par la feature 022) exige
 * `ENGINES.filter(PLANNED) === []` — « une promesse non construite a disparu du catalogue ».
 * Ajouter un `PLANNED` aurait donc demandé d'**affaiblir une garde** pour que le compte change,
 * ce que le dépôt interdit (GUIDE-PREUVES § 4.6, invariant 10).
 *
 * La capacité manquante est donc **inscrite ici** : un registre **non exécutable**, qui nomme
 * l'écart, ses briques réelles, ce qui n'existe pas, et l'unité qui le reprend. Le catalogue
 * exécutable reste ce qu'il est — et l'absence cesse d'être silencieuse.
 *
 * PURETÉ : aucune I/O. Les tests vérifient que les ids cités existent vraiment dans `ENGINES`.
 */

export interface CatalogueGap {
  /** Identifiant stable de l'écart (jamais un `id` de `EngineEntry`). */
  id: string;
  name: string;
  /** Ce que la chaîne promet, tel que nommé par la décision du propriétaire. */
  promises: string[];
  /** Briques RÉELLES et prouvées que la chaîne enchaînerait (ids de `ENGINES`). */
  bricks: string[];
  /** Ce qui n'existe PAS, mesuré à la date de `measuredAt`. */
  missing: string[];
  /** Unités admises qui reprennent l'écart (`specs/NNN`). */
  trackedBy: string[];
  /** Date de la mesure qui a inscrit l'écart. */
  measuredAt: string;
  /** Décision / unité qui a ouvert l'écart. */
  openedBy: string;
}

export const CATALOGUE_GAPS: CatalogueGap[] = [
  {
    id: "dev-delivery",
    name: "Chaîne de livraison web — brief → CDC → maquette → prix → devis → acompte → livraison",
    promises: [
      "un projet web mené de bout en bout dans Kelyos",
      "les données de la chaîne reversées au CRM (#14) et à l'ERP (#15)",
      "le prix et l'acompte issus d'un tarif versionné (#29, `specs/043`)",
    ],
    bricks: ["project-workspace", "artifact-document", "production-engine", "crm-engine", "erp-engine"],
    missing: [
      "aucun module `src/lib/delivery/` (mesuré : 0 fichier)",
      "aucune route `/api/delivery` (mesuré : 0 `route.ts`)",
      "aucune table de chaîne (mesuré : les 5 briques ont leurs tables, la chaîne n'en a pas)",
      "aucun écran parcourant la chaîne (mesuré : la section Production est embarquée dans Espaces, `specs/019` T029)",
    ],
    trackedBy: ["specs/042 (C-121, production web)", "specs/043 (C-122, services et tarification)"],
    measuredAt: "2026-11-03",
    openedBy: "specs/041 (C-120) — décision D12 du propriétaire, décision D-6 de l'unité",
  },
];

/** Tous les ids d'écarts nommés. */
export function gapIds(): string[] {
  return CATALOGUE_GAPS.map((g) => g.id);
}

/** Un écart nommé n'est jamais un moteur : la fonction de vérification est unique. */
export function isGap(id: string): boolean {
  return CATALOGUE_GAPS.some((g) => g.id === id);
}
