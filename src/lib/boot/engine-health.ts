/**
 * KelyOS — Santé par moteur : logique PURE du balayage du catalogue.
 *
 * Le moteur d'intégrité ne se contente pas de compter les moteurs : il évalue
 * CHACUN d'eux (les 31 du catalogue — 28 historiques + ajouts ADR-0003 — et
 * tout moteur futur ajouté au catalogue, itérés dynamiquement) à partir de
 * FAITS RÉELS et non sensibles :
 *  - intégrité des dépendances (tous les `dependencies` existent dans le catalogue) ;
 *  - validité des références skills (tous les `skillRefs` existent) ;
 *  - activité RÉELLE des outils du registre (`toolRefs` résolus dans
 *    `buildDefaultRegistry`, jamais supposés présents) ;
 *  - maturité et validation RÉELLES (issues de l'audit, jamais réévaluées à la hausse) ;
 *  - disponibilité des ressources que l'on sait réellement mesurer (base, secret).
 *
 * Honnêteté : un moteur `PLANNED` est `unavailable` (pas construit), un moteur
 * dont une dépendance casse est `fail` (anomalie réelle), un moteur prouvé et
 * dépendances saines est `ok`. On n'invente jamais un état.
 *
 * Aucune dépendance serveur/navigateur : testable sous Vitest `node`.
 */
import type { EngineEntry } from "@/lib/catalogue/types";
import type { DiagStatus } from "./diagnostic";

export interface EngineHealthContext {
  /** IDs de tous les moteurs du catalogue (résolution des dépendances). */
  engineIds: Set<string>;
  /** IDs de tous les skills du catalogue (validité des `skillRefs`). */
  skillIds: Set<string>;
  /** IDs de tous les outils du registre gouverné (`buildDefaultRegistry`).
   * Un moteur qui déclare un `toolRefs` absent du registre est `fail`
   * (référence cassée réelle — 051 : garde anti-fantôme). */
  toolIds?: Set<string>;
  /** Ressources réellement sondées côté serveur (on n'affirme que ce qu'on mesure). */
  resources: { database: boolean; authSecret: boolean };
}

export interface EngineHealth {
  id: string;
  name: string;
  family: string;
  maturity: string;
  validation: string;
  status: DiagStatus;
  missingDeps: string[];
  invalidSkills: string[];
  /** Outils déclarés en `toolRefs` mais absents du registre gouverné. */
  missingTools: string[];
  missingResources: string[];
  /** Libellé court ASSAINI (aucun secret, aucun chemin). */
  reason: string;
}

const OPERATIONAL_MATURITY = new Set(["PROVEN", "TESTED", "INTEGRATED"]);
const STRONG_VALIDATION = new Set(["PROVEN-LIVE", "E2E-PASSED", "INTEGRATION-PASSED", "UNIT-PASSED"]);
const DEAD_MATURITY = new Set(["BLOCKED", "DEPRECATED"]);

/** Évalue un moteur à partir du contexte (fonction pure). */
export function assessEngine(e: EngineEntry, ctx: EngineHealthContext): EngineHealth {
  const missingDeps = e.dependencies.filter((d) => !ctx.engineIds.has(d));
  const invalidSkills = e.skillRefs.filter((s) => !ctx.skillIds.has(s));
  // 051 — un moteur qui déclare un outil absent du registre ment sur son
  // activité réelle : référence cassée, comme une dépendance cassée.
  const missingTools = ctx.toolIds ? e.toolRefs.filter((t) => !ctx.toolIds!.has(t)) : [];

  const needsDb = e.resourceRequirements.some((r) => /DATABASE_URL/i.test(r));
  const needsSecret = e.resourceRequirements.some((r) => /RUNTIME_SECRET/i.test(r));
  const missingResources: string[] = [];
  if (needsDb && !ctx.resources.database) missingResources.push("base de données");
  if (needsSecret && !ctx.resources.authSecret) missingResources.push("secret de session");

  let status: DiagStatus;
  let reason: string;

  if (e.implementationStatus === "PLANNED") {
    status = "unavailable";
    reason = "moteur à construire";
  } else if (missingDeps.length > 0) {
    status = "fail";
    reason = `${missingDeps.length} dépendance(s) absente(s) du catalogue`;
  } else if (invalidSkills.length > 0) {
    status = "fail";
    reason = `${invalidSkills.length} référence(s) skill invalide(s)`;
  } else if (missingTools.length > 0) {
    status = "fail";
    reason = `${missingTools.length} outil(s) du registre absent(s) : ${missingTools.slice(0, 3).join(", ")}`;
  } else if (DEAD_MATURITY.has(e.implementationStatus)) {
    status = "fail";
    reason = "moteur bloqué / déprécié";
  } else if (OPERATIONAL_MATURITY.has(e.implementationStatus) && STRONG_VALIDATION.has(e.validationStatus)) {
    status = "ok";
    reason = missingResources.length > 0 ? "prouvé, ressource en attente" : "prouvé en direct";
  } else if (missingResources.length > 0) {
    status = "warn";
    reason = `${missingResources.join(", ")} absent(s)`;
  } else if (OPERATIONAL_MATURITY.has(e.implementationStatus)) {
    status = "warn";
    reason = "implémenté, validation partielle";
  } else {
    status = "warn";
    reason = `${e.implementationStatus.toLowerCase()} · ${e.validationStatus.toLowerCase()}`;
  }

  return {
    id: e.id,
    name: e.name,
    family: e.family,
    maturity: e.implementationStatus,
    validation: e.validationStatus,
    status,
    missingDeps,
    invalidSkills,
    missingTools,
    missingResources,
    reason,
  };
}

/** Balaye 100 % du catalogue (existant + futur) en santé par moteur. */
export function sweepEngines(engines: EngineEntry[], ctx: EngineHealthContext): EngineHealth[] {
  return engines.map((e) => assessEngine(e, ctx));
}

export interface EngineSweepSummary {
  total: number;
  ok: number;
  warn: number;
  fail: number;
  unavailable: number;
  /** Moteurs avec au moins une anomalie de référence (dépendance/skill/outil cassée). */
  brokenRefs: number;
}

export function summarizeSweep(list: EngineHealth[]): EngineSweepSummary {
  const s: EngineSweepSummary = { total: list.length, ok: 0, warn: 0, fail: 0, unavailable: 0, brokenRefs: 0 };
  for (const h of list) {
    s[h.status] += 1;
    if (h.missingDeps.length > 0 || h.invalidSkills.length > 0 || h.missingTools.length > 0) s.brokenRefs += 1;
  }
  return s;
}
