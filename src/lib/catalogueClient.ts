/**
 * KelyOS — LOT 22 · Client frontend du catalogue (navigateur, sans privilège).
 *
 * Point d'entrée unique des vues « Moteurs » et « Skills » du cockpit. Il consomme
 * les contrats runtime RÉELS déjà existants :
 *   - GET /api/runtime/engines          → résumé des moteurs (28 audités + moteur
 *                                          d'intégrité ; source de vérité)
 *   - GET /api/runtime/catalogue/skills → inventaire des skills réellement présents
 *
 * Règles de sécurité (ADR-0003 D-CAT-2/3, LOT 22 §4/§9) :
 *   - Same-origin fetch SANS header Authorization : aucune credential ne transite ;
 *   - projection SANITISÉE des skills : `path`, `scripts` et `provenance` (chemins
 *     internes) ne quittent JAMAIS cette couche → jamais rendus dans l'UI ;
 *   - le catalogue est INFORMATIF : aucun code d'exécution, aucun appel de tool,
 *     aucun contournement du kernel/SocGuard/Tool Registry n'existe ici ;
 *   - les moteurs sont renvoyés par l'API ; le client n'en duplique aucun et
 *     n'invente jamais de candidats 29–60.
 *
 * Les filtres/tri sont des fonctions PURES exportées pour être testables (node env).
 */

/* ───────────────────────── Types de vue (sanitisés) ───────────────────────── */

/** Reflète `EngineStatusSummary` exposé par /api/runtime/engines (métadonnée non sensible). */
export interface EngineView {
  id: string;
  name: string;
  family: string;
  implementationStatus: string;
  validationStatus: string;
  toolCount: number;
  skillCount: number;
  canExecuteNow: boolean;
  description: string;
  responsibilities: string[];
  dependencies: string[];
  limitations: string[];
}

/**
 * Projection SANS chemin interne d'un `SkillEntry`. `path`, `scripts` et
 * `provenance` sont volontairement ABSENTS de ce type : ils ne doivent jamais
 * atteindre le rendu utilisateur (LOT 22 §4 — « ne pas afficher les chemins
 * internes non nécessaires »).
 */
export interface SkillView {
  id: string;
  name: string;
  description: string;
  category: string;
  modelHint: string;
  summary: string;
  hasResources: boolean;
  declaredPermissions: string[];
  integrity: "VALID" | "INCOMPLETE" | "UNREADABLE";
  classification: "CLASSIFIED" | "UNCLASSIFIED" | "AMBIGUOUS";
  engineRefs: string[];
  duplicateOf: string | null;
  inKeepList: boolean;
}

/** Erreur de lecture catalogue, message non sensible, prête pour l'UI. */
export class CatalogueError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "CatalogueError";
    this.status = status;
  }
}

/* ───────────────────────── Fetch (contrats existants) ───────────────────────── */

/**
 * Récupère les moteurs du catalogue (28 audités + moteur d'intégrité) depuis le
 * runtime. Gère l'absence d'authentification
 * (la route renvoie déjà une liste de base avec `authenticated:false`) : le
 * résumé reste consultable en lecture seule.
 */
export async function fetchEngines(): Promise<EngineView[]> {
  let res: Response;
  try {
    res = await fetch("/api/runtime/engines", { credentials: "same-origin" });
  } catch {
    throw new CatalogueError("Le runtime des moteurs est injoignable.");
  }
  if (!res.ok) {
    throw new CatalogueError(`Le runtime a refusé la requête (HTTP ${res.status}).`, res.status);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new CatalogueError("Réponse moteur invalide du runtime.");
  }
  const engines = (json as { engines?: unknown }).engines;
  if (!Array.isArray(engines)) {
    throw new CatalogueError("Contrat moteurs inattendu (liste absente).");
  }
  return engines.map(toEngineView);
}

/**
 * Récupère l'inventaire des skills et le projette en `SkillView` SANITISÉE.
 * Les champs internes (`path`, `scripts`, `provenance`) sont écartés ICI, à la
 * frontière réseau, pour ne jamais atteindre la vue.
 */
export async function fetchSkills(): Promise<SkillView[]> {
  let res: Response;
  try {
    res = await fetch("/api/runtime/catalogue/skills", { credentials: "same-origin" });
  } catch {
    throw new CatalogueError("Le catalogue des skills est injoignable.");
  }
  if (!res.ok) {
    throw new CatalogueError(`Le catalogue a refusé la requête (HTTP ${res.status}).`, res.status);
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new CatalogueError("Réponse skills invalide du catalogue.");
  }
  const skills = (json as { skills?: unknown }).skills;
  if (!Array.isArray(skills)) {
    throw new CatalogueError("Contrat skills inattendu (liste absente).");
  }
  return skills.map(toSkillView);
}

/* ───────────────────────── Projections pures ───────────────────────── */

export function toEngineView(raw: unknown): EngineView {
  const e = raw as Record<string, unknown>;
  const arr = (v: unknown): string[] => (Array.isArray(v) ? (v.filter((x) => typeof x === "string") as string[]) : []);
  return {
    id: String(e.id ?? ""),
    name: String(e.name ?? ""),
    family: String(e.family ?? ""),
    implementationStatus: String(e.implementationStatus ?? "PLANNED"),
    validationStatus: String(e.validationStatus ?? "UNVALIDATED"),
    toolCount: typeof e.toolCount === "number" ? e.toolCount : 0,
    skillCount: typeof e.skillCount === "number" ? e.skillCount : 0,
    canExecuteNow: e.canExecuteNow === true,
    description: String(e.description ?? ""),
    responsibilities: arr(e.responsibilities),
    dependencies: arr(e.dependencies),
    limitations: arr(e.limitations),
  };
}

/**
 * Projette un `SkillEntry` brut en `SkillView` en NE conservant AUCUN chemin
 * interne. C'est la seule voie par laquelle une donnée skill atteint la vue.
 */
export function toSkillView(raw: unknown): SkillView {
  const s = raw as Record<string, unknown>;
  const arr = (v: unknown): string[] => (Array.isArray(v) ? (v.filter((x) => typeof x === "string") as string[]) : []);
  const dup = s.duplicateOf;
  return {
    id: String(s.id ?? ""),
    name: String(s.name ?? ""),
    description: String(s.description ?? ""),
    category: String(s.category ?? "GENERAL"),
    modelHint: String(s.modelHint ?? "inherit"),
    summary: String(s.summary ?? ""),
    hasResources: s.hasResources === true,
    declaredPermissions: arr(s.declaredPermissions),
    integrity: (s.integrity === "VALID" || s.integrity === "INCOMPLETE" || s.integrity === "UNREADABLE"
      ? s.integrity
      : "UNREADABLE") as SkillView["integrity"],
    classification: (s.classification === "CLASSIFIED" || s.classification === "UNCLASSIFIED" || s.classification === "AMBIGUOUS"
      ? s.classification
      : "UNCLASSIFIED") as SkillView["classification"],
    engineRefs: arr(s.engineRefs),
    duplicateOf: typeof dup === "string" ? dup : null,
    inKeepList: s.inKeepList === true,
    // NB : `path`, `scripts`, `provenance` du `SkillEntry` ne sont PAS recopiés ici.
  };
}

/* ───────────────────────── Distinction disponibilité / validation / usage ───────────────────────── */

/**
 * Trois affirmations distinctes (ADR-0003 : fichier ≠ contenu valide ≠ utilisable).
 * Aucune n'implique une exécution : le skill reste informatif.
 */
export interface SkillAvailability {
  /** Le fichier/entrée est présent et retenu (keep list ou intégrité lisible). */
  filePresent: boolean;
  /** Le SKILL.md est lisible et parseable. */
  contentValid: boolean;
  /** Relié à au moins un moteur, valide, et non déclaré doublon → mobilisable par un moteur. */
  usableByEngine: boolean;
  /** Raison lisible (incompatibilité / prérequis / doublon) affichée telle quelle. */
  note: string;
}

export function skillAvailability(s: SkillView): SkillAvailability {
  const filePresent = s.inKeepList || s.integrity !== "UNREADABLE";
  const contentValid = s.integrity === "VALID";
  const usableByEngine = contentValid && s.engineRefs.length > 0 && s.duplicateOf === null;
  let note = "";
  if (s.integrity === "UNREADABLE") note = "Fichier illisible — contenu non évaluable.";
  else if (s.integrity === "INCOMPLETE") note = "SKILL.md incomplet — contenu non validé.";
  else if (s.duplicateOf) note = `Doublon potentiel de « ${s.duplicateOf} » — non sélectionné.`;
  else if (s.engineRefs.length === 0) note = "Aucun moteur référencé — ressource non mobilisée.";
  return { filePresent, contentValid, usableByEngine, note };
}

/* ───────────────────────── Recherche / filtrage (purs) ───────────────────────── */

const norm = (v: string): string => v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Filtre les moteurs par texte (id/nom/responsabilité) puis par statut d'implémentation. */
export function filterEngines(
  engines: EngineView[],
  opts: { query?: string; status?: string } = {},
): EngineView[] {
  const q = opts.query ? norm(opts.query.trim()) : "";
  const status = opts.status && opts.status !== "ALL" ? opts.status : "";
  return engines.filter((e) => {
    if (status && e.implementationStatus !== status) return false;
    if (!q) return true;
    return (
      norm(e.name).includes(q) ||
      norm(e.id).includes(q) ||
      norm(e.description).includes(q) ||
      e.responsibilities.some((r) => norm(r).includes(q))
    );
  });
}

/** Filtre les skills par texte (id/nom/description) puis par catégorie. */
export function filterSkills(
  skills: SkillView[],
  opts: { query?: string; category?: string } = {},
): SkillView[] {
  const q = opts.query ? norm(opts.query.trim()) : "";
  const cat = opts.category && opts.category !== "ALL" ? opts.category : "";
  return skills.filter((s) => {
    if (cat && s.category !== cat) return false;
    if (!q) return true;
    return (
      norm(s.name).includes(q) ||
      norm(s.id).includes(q) ||
      norm(s.description).includes(q) ||
      norm(s.summary).includes(q)
    );
  });
}

/** Statuts d'implémentation distincts présents, triés (pour le filtre Moteurs). */
export function engineStatuses(engines: EngineView[]): string[] {
  return Array.from(new Set(engines.map((e) => e.implementationStatus))).sort();
}

/** Catégories distinctes présentes, triées (pour le filtre Skills). */
export function skillCategories(skills: SkillView[]): string[] {
  return Array.from(new Set(skills.map((s) => s.category))).sort();
}

/* ───────────────────────── Classification visuelle (honnête) ───────────────────────── */

export type EngineTone = "operational" | "partial" | "blocked" | "planned";

/**
 * Distingue un moteur opérationnel d'un moteur partiel/bloqué/non prouvé — à partir
 * des STATUTS RÉELS du catalogue, sans enjoliver.
 */
export function engineTone(status: string): EngineTone {
  switch (status) {
    case "PROVEN":
    case "TESTED":
    case "INTEGRATED":
      return "operational";
    case "IMPLEMENTED":
      return "partial";
    case "BLOCKED":
      return "blocked";
    case "DEPRECATED":
      return "blocked";
    case "PLANNED":
    case "SCAFFOLDED":
    default:
      return "planned";
  }
}

export const TONE_LABEL: Record<EngineTone, string> = {
  operational: "Opérationnel",
  partial: "Partiel",
  blocked: "Bloqué",
  planned: "À construire",
};

export const TONE_COLOR: Record<EngineTone, string> = {
  operational: "#34d399",
  partial: "#f59e0b",
  blocked: "#8b5cf6",
  planned: "#5b6275",
};
