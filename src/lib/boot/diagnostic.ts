/**
 * KelyOS — Moteur d'intégrité système : modèle partagé + logique PURE.
 *
 * Ce module est importable à la fois par le serveur (route de diagnostic),
 * le client (sondes navigateur) et l'écran de démarrage. Il ne contient AUCUN
 * accès réseau, AUCUNE dépendance serveur, AUCUN accès navigateur : uniquement
 * le contrat de données et les fonctions de réduction/évaluation testables sous
 * l'environnement `node` de Vitest.
 *
 * Principe de honnêteté (règle absolue de la mission de démarrage) :
 * - Un état n'est jamais simulé. `ok` exige une preuve réelle (réponse, requête,
 *   capacité navigateur détectée).
 * - La progression reflète les contrôles RÉELLEMENT terminés, jamais le temps.
 * - Seuls des faits non sensibles (booléens, compteurs, durées) transitent.
 */

export type DiagStatus = "ok" | "warn" | "fail" | "unavailable";

export type DiagCategory = "infra" | "data" | "intelligence" | "client" | "engine" | "system" | "service";

export interface Diagnostic {
  id: string;
  label: string;
  category: DiagCategory;
  status: DiagStatus;
  /** Message court ASSAINI — jamais de secret, de chemin ni de valeur d'env. */
  detail?: string;
  /** Valeur factuelle affichable : "28", "12 ms", "42/44". */
  value?: string;
  /** true = une panne bloque le démarrage (sinon avertissement honnête). */
  blocking: boolean;
  /** Durée réelle de la vérification (ms), si mesurée. */
  ms?: number;
}

/** Lignes du flux NDJSON émis par la route de diagnostic serveur. */
export type DiagnosticFrame =
  | { t: "plan"; ids: string[] }
  | { t: "check"; check: Diagnostic }
  | { t: "done" };

export const CATEGORY_LABEL: Record<DiagCategory, string> = {
  infra: "Infrastructure",
  data: "Données",
  intelligence: "Intelligence",
  client: "Client",
  engine: "Moteurs",
  system: "Matériel",
  service: "Services",
};

/** Un contrôle est « nominal » s'il est opérationnel ou volontairement absent (non bloquant). */
export function isNominal(d: Diagnostic): boolean {
  return d.status === "ok" || d.status === "unavailable";
}

/** Insère/remplace un résultat par id (ordre d'apparition conservé). */
export function upsertDiagnostic(list: Diagnostic[], d: Diagnostic): Diagnostic[] {
  const i = list.findIndex((x) => x.id === d.id);
  if (i === -1) return [...list, d];
  const next = list.slice();
  next[i] = d;
  return next;
}

export interface DiagSummary {
  total: number;
  ok: number;
  warn: number;
  unavailable: number;
  fail: number;
}

export function summarize(list: Diagnostic[]): DiagSummary {
  const s: DiagSummary = { total: list.length, ok: 0, warn: 0, unavailable: 0, fail: 0 };
  for (const d of list) s[d.status] += 1;
  return s;
}

/** Panne bloquante = contrôle bloquant en `fail`. */
export function blockingFailures(list: Diagnostic[]): Diagnostic[] {
  return list.filter((d) => d.blocking && d.status === "fail");
}

/**
 * Progression honnête 0..100 = part des contrôles attendus déjà terminés
 * (dans un état terminal). `expected` = nombre total de contrôles prévus
 * (serveur plan + sondes client). Jamais lié au temps écoulé.
 */
export function progressOf(completed: Diagnostic[], expected: number): number {
  if (expected <= 0) return completed.length === 0 ? 0 : 100;
  const done = completed.length;
  return Math.max(0, Math.min(100, Math.round((done / expected) * 100)));
}

/** Le système est prêt si tous les contrôles attendus sont terminés et aucun bloquant n'échoue. */
export function isReady(completed: Diagnostic[], expected: number): boolean {
  return completed.length >= expected && blockingFailures(completed).length === 0;
}

/** État global affiché dans le bandeau final. */
export function overallStatus(list: Diagnostic[]): DiagStatus {
  if (blockingFailures(list).length > 0) return "fail";
  if (list.some((d) => d.status === "fail")) return "fail";
  if (list.some((d) => d.status === "warn")) return "warn";
  if (list.some((d) => d.status === "unavailable")) return "warn";
  return "ok";
}
