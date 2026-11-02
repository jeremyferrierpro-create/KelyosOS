/**
 * KelyOS kernel — Feature 008 (moteur #09) : classification du risque et
 * empreinte d'invocation.
 *
 * Ce module est PUR et DÉTERMINISTE : aucun appel LLM/provider (ADR-0001),
 * aucune I/O base. Il fournit ce qui gouverne le portail d'approbation :
 *  - la décision de palier de risque (posture « par palier de risque ») ;
 *  - l'empreinte (SHA-256) liant une approbation à une invocation EXACTE
 *    (outil + arguments canoniques), pour empêcher tout rejeu.
 *
 * La règle lit le champ `risk` du contrat d'outil (générique), JAMAIS une liste
 * d'identifiants codée en dur : elle s'applique donc d'office à tout futur outil
 * high-risk. Traverser la garde n'accorde aucun scope supplémentaire (principe III).
 */
import { createHash } from "node:crypto";
import { KernelError } from "./errors";

/**
 * Vocabulaire de l'approbation — **listes exécutées, sources des types** (Feature 020,
 * FR-006) : le client navigateur peut être comparé au serveur par test, pas copié « en
 * faisant confiance ». Les unions résultantes sont strictement identiques à celles
 * déclarées auparavant (`low|medium|high`, `pending|approved|denied|expired`,
 * `approve|deny`) ; seul le sens de définition change.
 */
export const RISK_TIERS = ["low", "medium", "high"] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

export const APPROVAL_STATUSES = ["pending", "approved", "denied", "expired"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const APPROVAL_DECISIONS = ["approve", "deny"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

export type GateDecision = "auto" | "require_approval";

/**
 * Feature 039 (C-118) — scope d'approbation. Seul `projectId` était porté
 * aujourd'hui : c'est l'ancre qui rend une approbation d'écriture **non rejouable
 * d'un projet à l'autre**. `undefined` = pas de scope (comportement d'avant, proofs 008/055).
 *
 * Feature 045 (C-124, D-FK-11) — `stepId` ADDITIF : dans le chemin orchestré, l'unité
 * d'approbation est le **pas**. Un pas `high` aux mêmes arguments qu'un autre pas porte
 * une empreinte **distincte** grâce au `stepId`. Le chemin mono ne passe jamais de
 * `stepId` → ses octets d'empreinte sont **inchangés** (rétro-compat prouvée par test).
 */
export interface ApprovalScope {
  projectId?: string;
  stepId?: string;
}

/** Ce que la garde exige, par palier : high → approbation humaine ; low/medium → auto. */
export function riskRequiresApproval(risk: RiskTier): boolean {
  return risk === "high";
}

/** Décision de garde pour un outil (à partir de son contrat de risque). */
export function gateForTool(tool: { id: string; risk: RiskTier; readOnly: boolean }): {
  decision: GateDecision;
  reason: string;
} {
  if (riskRequiresApproval(tool.risk)) {
    return {
      decision: "require_approval",
      reason: `Outil à risque élevé (${tool.id}) : approbation humaine requise avant exécution.`,
    };
  }
  return { decision: "auto", reason: `Palier « ${tool.risk} » : poursuite automatique.` };
}

/**
 * Forme canonique des arguments : clés triées récursivement pour que deux objets
 * sémantiquement égaux (ordre de clés différent) produisent la MÊME empreinte.
 * Échoue fail-closed sur un cycle (non canonnisable) — on n'approuve jamais sur
 * une empreinte ambiguë.
 */
function canonicalize(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value !== "object") return value ?? null;
  if (seen.has(value as object)) {
    throw KernelError.invalidInput("Arguments non canonnisables (structure cyclique).");
  }
  seen.add(value as object);
  if (Array.isArray(value)) return value.map((v) => canonicalize(v, seen));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    out[key] = canonicalize((value as Record<string, unknown>)[key], seen);
  }
  seen.delete(value as object);
  return out;
}

/** Borne de volume de la forme canonique (anti-DoS sur le hachage). */
const MAX_CANONICAL_BYTES = 64 * 1024;

export function canonicalizeArgs(args: unknown): string {
  const canonical = canonicalize(args ?? {}, new Set());
  const json = JSON.stringify(canonical);
  if (typeof json !== "string") {
    throw KernelError.invalidInput("Arguments non sérialisables pour l'empreinte.");
  }
  if (json.length > MAX_CANONICAL_BYTES) {
    throw KernelError.invalidInput("Arguments trop volumineux pour l'empreinte.");
  }
  return json;
}

/** Un objet a au moins une clé **définie** (≠ `undefined`) — pour distinguer un vrai scope d'un `{}`. */
function hasDefinedKey(obj: ApprovalScope): boolean {
  return Object.keys(obj).some((k) => obj[k as keyof ApprovalScope] !== undefined);
}

/**
 * Outils dont l'approbation doit être **liée au projet** (confinement FR-009).
 * `file.write` uniquement : son empreinte porte le `projectId` pour qu'une approbation
 * ne soit **jamais** rejouée sur un autre projet, ni sans projet. Un outil hors projet
 * (lecture, `code.execute` sandboxé) n'a pas de scope de projet.
 */
export function toolRequiresProjectScope(toolId: string): boolean {
  return toolId === "file.write";
}

/**
 * Scope d'approbation effectif d'un outil, **rétro-compatible** : `undefined` sauf pour
 * `file.write` **avec** un `projectId` résolu. Un `file.write` sans `projectId` reste
 * sans scope (empreinte d'aujourd'hui) : la garde de projet **s'ajoute**, elle ne réécrit
 * pas l'histoire (preuves 008/055 non touchées).
 */
export function approvalScopeForTool(
  toolId: string,
  projectId?: string | null,
): ApprovalScope | undefined {
  if (toolRequiresProjectScope(toolId) && projectId) return { projectId };
  return undefined;
}

/**
 * Feature 045 (C-124) — scope d'approbation d'un PAS orchestré : le `stepId` rend
 * l'empreinte distincte entre deux pas `high` de la même mission ; le `projectId`
 * conserve le confinement FR-009 (non rejouable d'un projet à l'autre) quand il existe.
 * Un `projectId` absent (`null`/`undefined` — mission hors projet) ne **supprime** pas
 * la distinctivité du pas : `stepId` reste porté.
 */
export function orchestratedApprovalScope(
  projectId: string | null | undefined,
  stepId: string,
): ApprovalScope {
  return projectId ? { projectId, stepId } : { stepId };
}

/**
 * Empreinte d'invocation = SHA-256 hex de `tool + NUL + canonical(args)`
 * (+ `NUL + canonical(scope)` **seulement** si un `scope` est porté).
 *
 * Lie une approbation à EXACTEMENT une invocation (outil + arguments [+ scope]) :
 * des arguments différents → empreinte différente → nouvelle approbation requise.
 *
 * Feature 039 (C-118) — FR-009 : pour un outil lié au projet (`file.write`), le
 * `scope` porte le `projectId`. Ainsi une approbation **d'un autre projet**, ou
 * **sans projet**, ne **rejoue jamais** l'empreinte d'un `file.write` projet-scopé.
 * **Rétro-compatibilité** (preuves 008/055) : `scope` absent ou entièrement vide →
 * l'empreinte est **strictement identique** à celle d'aujourd'hui (mêmes octets).
 */
export function argsHash(tool: string, args: unknown, scope?: ApprovalScope): string {
  const canonical = canonicalizeArgs(args);
  let payload = `${tool}\u0000${canonical}`;
  if (scope && hasDefinedKey(scope)) {
    payload += `\u0000${canonicalizeArgs(scope)}`;
  }
  return createHash("sha256").update(payload, "utf8").digest("hex");
}

/* ───────────────────────── Échéance fail-closed (FR-009) ───────────────────────── */

const DEFAULT_APPROVAL_TTL_MS = 15 * 60 * 1000; // 15 min (V1)
const MIN_APPROVAL_TTL_MS = 60 * 1000; // 1 min
const MAX_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000; // 24 h

/**
 * Durée de validité d'une approbation. Défaut 15 min ; `APPROVAL_TTL_MS` permet
 * la surcharge (typée et bornée) — une valeur invalide retombe sur le défaut.
 * Sans lecture/affichage du contenu de `.env`.
 */
export function approvalTtlMs(): number {
  const raw = process.env.APPROVAL_TTL_MS;
  if (!raw) return DEFAULT_APPROVAL_TTL_MS;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_APPROVAL_TTL_MS;
  return Math.min(MAX_APPROVAL_TTL_MS, Math.max(MIN_APPROVAL_TTL_MS, n));
}
