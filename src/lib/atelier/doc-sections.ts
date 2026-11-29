/**
 * specs/079 — plans de sections DÉCLARATIFS pour le moteur documentaire.
 *
 * Module PUR : aucune I/O, aucune LLM. Le squelette du CDC est une
 * DONNÉE versionnée dans le dépôt — la structure ne se génère pas,
 * seul le contenu de chaque section passe par le modèle (R-2).
 *
 * `planForDoc` renvoie `null` hors CDC : les autres documents restent
 * mono-passe (spec 079 n'exige le multi-sections que pour le CDC).
 */

export interface DocSectionSpec {
  /** Identifiant stable, utilisé dans le chemin `docs/.engine/<doc>/sec-<key>.md`. */
  key: string;
  /** Titre de la section (`## …` à l'assemblage). */
  title: string;
  /** Consigne de rédaction injectée dans le prompt — DONNÉE, ≤500 car. */
  brief: string;
  /** Borne basse attendue : sous ce seuil, la relecture signale un écart. */
  minChars: number;
  /** Budget de sortie de la section (≤ MAX_DOC_CHARS). */
  maxChars: number;
}

export interface DocPlan {
  docPath: string;
  docTitle: string;
  skeleton: DocSectionSpec[];
  /** Questions de relecture de cohérence (R-3) — vérifiées une par une. */
  coherenceChecks: string[];
}

export const MAX_SECTIONS = 24;

/**
 * CDC « 50-100 p. A4 » : ~15 sections couvrant le dossier type
 * (vision → exploitation). Chaque section = 1 appel LLM borné.
 */
export const CDC_PLAN: DocPlan = {
  docPath: "docs/cdc.md",
  docTitle: "Cahier des charges",
  skeleton: [
    { key: "vision", title: "Vision et contexte", brief: "Contexte métier, problème résolu, valeur attendue, positionnement du projet.", minChars: 1200, maxChars: 6000 },
    { key: "perimetre", title: "Périmètre fonctionnel", brief: "Fonctionnalités IN du projet, liste exhaustive et ordonnée, hors périmètre explicitement exclu.", minChars: 2000, maxChars: 9000 },
    { key: "utilisateurs", title: "Utilisateurs et rôles", brief: "Personas, rôles, droits d'accès, cas d'usage par rôle.", minChars: 1200, maxChars: 6000 },
    { key: "parcours", title: "Parcours utilisateurs", brief: "Parcours critiques de bout en bout, scénarios nominaux et alternatifs.", minChars: 1500, maxChars: 7000 },
    { key: "fonctionnalites", title: "Spécification fonctionnelle détaillée", brief: "Chaque fonctionnalité : description, règles métier, critères d'acceptation chiffrés.", minChars: 4000, maxChars: 14000 },
    { key: "donnees", title: "Modèle de données", brief: "Entités métier, relations, volumétrie attendue, règles d'intégrité.", minChars: 1500, maxChars: 7000 },
    { key: "interfaces", title: "Interfaces et écrans", brief: "Écrans principaux, navigation, maquettes décrites en texte, responsive.", minChars: 2000, maxChars: 8000 },
    { key: "regles", title: "Règles de gestion", brief: "Règles métier numérotées RG-001…, chaque règle testable.", minChars: 1500, maxChars: 7000 },
    { key: "integration", title: "Intégrations et flux", brief: "Systèmes externes, API, imports/exports, traitements asynchrones.", minChars: 1200, maxChars: 6000 },
    { key: "securite", title: "Sécurité et conformité", brief: "Auth, rôles, RGPD, secrets, audit, menaces principales et contre-mesures.", minChars: 1200, maxChars: 6000 },
    { key: "performance", title: "Performance et volumétrie", brief: "Objectifs de charge, latence, limites connues, mesure.", minChars: 900, maxChars: 5000 },
    { key: "charte", title: "Charte graphique", brief: "Couleurs, typographies, style et ton du brief (data brief.style/colors), composants visuels.", minChars: 900, maxChars: 5000 },
    { key: "contraintes", title: "Contraintes techniques", brief: "Stack imposée ou recommandée, environnements, compatibilité, dépendances.", minChars: 900, maxChars: 5000 },
    { key: "planning", title: "Planning prévisionnel", brief: "Phases, jalons, livrables, dépendances, marge.", minChars: 1000, maxChars: 5000 },
    { key: "recette", title: "Recette et critères d'acceptation", brief: "Critères globaux SC-001…, procédure de recette, validation par le donneur d'ordre.", minChars: 1200, maxChars: 6000 },
  ],
  coherenceChecks: [
    "Le périmètre fonctionnel est-il cohérent avec les fonctionnalités détaillées ?",
    "Les règles de gestion RG-* sont-elles couvertes par les critères d'acceptation ?",
    "Le modèle de données reflète-t-il les entités citées dans les parcours utilisateurs ?",
    "Les contraintes techniques sont-elles compatibles avec les exigences de performance ?",
    "La charte graphique correspond-elle au style et aux couleurs du brief ?",
  ],
};

/** Seuls les documents déclarés ici passent en multi-sections. */
const PLANS: Readonly<Record<string, DocPlan>> = {
  "docs/cdc.md": CDC_PLAN,
};

/** `null` → le document reste généré en mono-passe (comportement 069). */
export function planForDoc(docPath: string): DocPlan | null {
  return PLANS[docPath] ?? null;
}

/** Préfixe réservé des artefacts internes du moteur — jamais livrés ni listés en UI. */
export const ENGINE_DOC_PREFIX = "docs/.engine/";

/** `true` pour un artefact interne du moteur (section, relecture). */
export function isEngineDocPath(path: string): boolean {
  return path.startsWith(ENGINE_DOC_PREFIX);
}

/** Chemin d'un artefact de section interne (préfixe réservé `.engine/`). */
export function sectionPath(docPath: string, sectionKey: string): string {
  const dir = docPath.replace(/^docs\//, "").replace(/\.md$/, "");
  return `${ENGINE_DOC_PREFIX}${dir}/sec-${sectionKey}.md`;
}
