/**
 * Feature 023 (P058) — contrat de navigation ENTRE applications, module PUR.
 *
 * Une cible est une INTENTION, pas une route : elle nomme une application, la nature de
 * l'objet visé et son identifiant — rien de plus. Trois choix qui comptent, et qui sont
 * exactement ceux que la spec 023 verrouille (D1/D4) :
 *
 *   - `kind` est une liste FERMÉE : une nature d'objet inconnue ne peut pas être construite,
 *     donc un écran ne peut pas recevoir une intention qu'il ne saurait pas honorer ;
 *   - `id` est un UUID opaque : aucun nom, montant ni numéro de pièce ne voyage comme clé —
 *     l'écran cible relit l'objet par sa route gouvernée, avec le tenant de la session ;
 *   - `epoch` est l'epoch de session au moment du clic : une cible construite sous une
 *     identité ne peut pas être appliquée sous une autre (FR-002, D4). C'est le seul
 *     mécanisme d'invalidation — pas de minuterie, pas de rejeu.
 *
 * Ce module n'importe NI React NI store : il est testable seul, et une régression de
 * contrat rougit sans monter une fenêtre.
 */
import { APPS, type AppId } from "@/lib/apps";

export const NAV_TARGET_KINDS = ["contact", "deal", "project", "document", "deliverable"] as const;
export type NavTargetKind = (typeof NAV_TARGET_KINDS)[number];

/** Libellé d'affichage : borné, jamais utilisé pour lire ou écrire quoi que ce soit. */
export const NAV_LABEL_MAX = 120;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP_IDS: readonly string[] = APPS.map((a) => a.id);

export interface NavTarget {
  to: AppId;
  kind: NavTargetKind;
  id: string;
  label: string;
  epoch: number;
  at: number;
}

export interface NavTargetInput {
  to: AppId;
  kind: NavTargetKind;
  id: string;
  label: string;
  epoch: number;
  /** Horodatage de construction ; injectable pour les tests, jamais lu par un écran. */
  at?: number;
}

export const NAV_KIND_LABEL: Record<NavTargetKind, string> = {
  contact: "Contact",
  deal: "Affaire",
  project: "Espace",
  document: "Pièce",
  deliverable: "Livrable",
};

export function isNavTargetKind(value: unknown): value is NavTargetKind {
  return typeof value === "string" && (NAV_TARGET_KINDS as readonly string[]).includes(value);
}

export function isAppId(value: unknown): value is AppId {
  return typeof value === "string" && APP_IDS.includes(value);
}

/** Nom affichable d'un objet : trimé, borné, et jamais vide (un blanc n'est pas un nom). */
export function navLabelOf(kind: NavTargetKind, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return NAV_KIND_LABEL[kind];
  return trimmed.length > NAV_LABEL_MAX ? `${trimmed.slice(0, NAV_LABEL_MAX - 1)}…` : trimmed;
}

/**
 * Construit une cible, ou `null` : une cible malformée ne doit pas exister à moitié.
 * `null` est rendu à l'appelant, qui décide de ne PAS naviguer (plutôt que d'ouvrir une
 * fenêtre sans repère — une navigation muette serait pire qu'un refus).
 */
export function buildNavTarget(input: NavTargetInput): NavTarget | null {
  if (!isAppId(input.to)) return null;
  if (!isNavTargetKind(input.kind)) return null;
  if (typeof input.id !== "string" || !UUID_RE.test(input.id)) return null;
  if (typeof input.epoch !== "number" || !Number.isSafeInteger(input.epoch) || input.epoch < 0) return null;
  const at = input.at ?? Date.now();
  if (!Number.isSafeInteger(at) || at < 0) return null;
  return {
    to: input.to,
    kind: input.kind,
    id: input.id,
    label: navLabelOf(input.kind, typeof input.label === "string" ? input.label : ""),
    epoch: input.epoch,
    at,
  };
}

/** Vrai si la cible concerne CETTE application SOUS CETTE identité — les deux, ou rien. */
export function navTargetApplies(
  target: NavTarget | null | undefined,
  to: AppId,
  epoch: number,
): target is NavTarget {
  return target !== null && target !== undefined && target.to === to && target.epoch === epoch;
}
