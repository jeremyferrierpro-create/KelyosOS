/**
 * KelyOS — catalogue des modules de formation DWWM (specs/062 / T002).
 *
 * Source de vérité UNIQUE des 21 modules thématiques mesurés dans
 * `D:\FORMATION\MODULES` (45 279 fichiers, audit du 16/11). Chaque module
 * est relié aux codes compétences canoniques (`dwwm_modules` : AT1-C*,
 * AT2-C*, MET-C1) et à l'app candidate de la suite dev web.
 * Module PUR — aucune I/O ; le seed (`scripts/seed-dwwm-catalog.ts`)
 * et la route `/api/dwwm/catalog` le consomment.
 */
export interface DwwmModuleEntry {
  slug: string;
  title: string;
  domain: string;
  /** Codes compétences canoniques couverts (table dwwm_modules). */
  competencyCodes: string[];
  /** Application candidate de la suite dev web (null = pas d'app dédiée). */
  appCandidate: string | null;
  /** 1 = prioritaire pour l'ingestion chunks, 3 = plus tard. */
  priority: number;
}

export const DWWM_MODULE_CATALOG: readonly DwwmModuleEntry[] = [
  { slug: "docker", title: "Docker", domain: "infrastructure", competencyCodes: ["AT1-C1"], appCandidate: "dev.envs", priority: 1 },
  { slug: "php", title: "PHP", domain: "backend", competencyCodes: ["AT2-C3", "AT2-C4"], appCandidate: "dev.editor", priority: 2 },
  { slug: "infra_reseaux_hard_soft", title: "Infrastructures réseaux & systèmes", domain: "infrastructure", competencyCodes: ["AT1-C1"], appCandidate: "dev.ops", priority: 3 },
  { slug: "hebergement", title: "Hébergement / déploiement", domain: "infrastructure", competencyCodes: ["AT1-C1", "AT2-C3"], appCandidate: "dev.deploy", priority: 2 },
  { slug: "git", title: "Git", domain: "outillage", competencyCodes: ["AT1-C1"], appCandidate: "dev.git", priority: 1 },
  { slug: "javascript", title: "JavaScript", domain: "frontend", competencyCodes: ["AT1-C4"], appCandidate: "dev.editor", priority: 1 },
  { slug: "html_css", title: "HTML / CSS", domain: "frontend", competencyCodes: ["AT1-C3"], appCandidate: "dev.editor", priority: 1 },
  { slug: "conception", title: "Conception / modélisation", domain: "methodologie", competencyCodes: ["MET-C1", "AT2-C1"], appCandidate: "atelier-diagrammes", priority: 1 },
  { slug: "java", title: "Java", domain: "backend", competencyCodes: ["AT2-C3"], appCandidate: "dev.editor", priority: 3 },
  { slug: "linux", title: "Linux", domain: "infrastructure", competencyCodes: ["AT1-C1"], appCandidate: "dev.ops", priority: 3 },
  { slug: "sql", title: "SQL", domain: "donnees", competencyCodes: ["AT2-C1", "AT2-C2"], appCandidate: "dev.db", priority: 1 },
  { slug: "algo", title: "Algorithmique", domain: "methodologie", competencyCodes: ["AT1-C4", "MET-C1"], appCandidate: "dev.sandbox", priority: 2 },
  { slug: "positionnement", title: "Positionnement agence", domain: "metier", competencyCodes: ["MET-C1"], appCandidate: "production-web", priority: 3 },
  { slug: "cnil_rgpd", title: "CNIL / RGPD", domain: "conformite", competencyCodes: ["MET-C1"], appCandidate: "harnais-aidf", priority: 3 },
  { slug: "cahier_des_charges", title: "Cahier des charges", domain: "metier", competencyCodes: ["MET-C1"], appCandidate: "production-web", priority: 2 },
  { slug: "anglais", title: "Anglais", domain: "transverse", competencyCodes: [], appCandidate: null, priority: 3 },
  { slug: "gestion_de_projet", title: "Gestion de projet", domain: "metier", competencyCodes: ["MET-C1"], appCandidate: "production-web", priority: 2 },
  { slug: "pro", title: "Vie professionnelle", domain: "transverse", competencyCodes: [], appCandidate: null, priority: 3 },
  { slug: "ia", title: "Intelligence artificielle", domain: "ia", competencyCodes: ["MET-C1"], appCandidate: "skills-aidf", priority: 2 },
  { slug: "stage", title: "Stage / alternance", domain: "transverse", competencyCodes: [], appCandidate: null, priority: 3 },
];

export function moduleCatalogEntry(slug: string): DwwmModuleEntry | undefined {
  return DWWM_MODULE_CATALOG.find((m) => m.slug === slug);
}
