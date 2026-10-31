/**
 * Feature 019 — temps passé, en **minutes entières** (module PUR, sans I/O).
 *
 * FR-003 est la règle cardinale : aucun flottant n'entre dans un cumul. C'est la même
 * discipline que les centimes de l'ERP (0018) appliquée à une autre grandeur — un temps
 * saisi en « 1,5 h » deviendrait `1.5` en binaire, et deux chemins de calcul (serveur,
 * écran) pourraient sommer deux valeurs légèrement différentes. En minutes entières, la
 * somme est une seule chose, et elle est reproductible.
 *
 * LA BORNE HAUTE EST UNE DÉCISION, PAS UNE FORMALITÉ : `1440` minutes = une journée. Une
 * durée au-delà est une erreur de saisie (des secondes entrées dans un champ de minutes,
 * un coller-collé), et l'accepter revient à gonfler un cumul avec du bruit. La base juge la
 * même borne (`prd_time_entries_minutes_chk`, migration 0019) — le DUO est là aussi.
 *
 * LE TOTAL NE SE STOCKE PAS : `prd_time_entries` ne porte que des écritures. Un cumul écrit
 * serait un cumul qu'il faut réparer à chaque suppression d'entrée ; la somme se relit depuis
 * les écritures, ce qui la rend juste sans aucune écriture de correction.
 *
 * `minutesLabel` fait la conversion en **division et modulo entiers**. Un écran qui écrirait
 * `total / 60` produirait un flottant — exactement ce que ce module vient interdire.
 */

export const MIN_MINUTES = 1;
/** Une journée : au-delà, la saisie est erronée, pas longue. `CHECK` de la base (0019). */
export const MAX_MINUTES_PER_ENTRY = 1440;

const MINUTES_PER_HOUR = 60;

export function isMinutesInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= MIN_MINUTES && value <= MAX_MINUTES_PER_ENTRY;
}

export type MinutesSum = { ok: true; total: number } | { ok: false; reason: string; index: number };

/**
 * Somme des durées. Un seul nombre non entier fait ROUGIR la somme au lieu de la rendre
 * approximative : sur un cumul, une valeur douteuse contamine tout ce qu'elle touche, et le
 * dire vaut mieux qu'afficher un total qui a l'air juste.
 */
export function sumMinutes(values: readonly number[]): MinutesSum {
  let total = 0;
  for (let index = 0; index < values.length; index += 1) {
    const v = values[index];
    if (typeof v !== "number" || !Number.isSafeInteger(v)) {
      return { ok: false, reason: `Entrée de temps ${index} : durée non entière (minutes attendues).`, index };
    }
    total += v;
    if (!Number.isSafeInteger(total)) {
      return { ok: false, reason: `Somme de minutes hors bornes sûres (ligne ${index}).`, index };
    }
  }
  return { ok: true, total };
}

/** Cumul par livrable, plus la part rattachée au seul projet (`deliverableId` NULL). */
export interface TimeByDeliverable {
  byDeliverable: Record<string, number>;
  /** Minutes comptées sur l'espace sans livrable nommé — elles existent, elles se disent. */
  projectOnlyMinutes: number;
  totalMinutes: number;
}

export type TimeBreakdown = { ok: true; breakdown: TimeByDeliverable } | { ok: false; reason: string };

/**
 * Répartition du temps. La MÊME fonction sert au serveur pour sa réponse et à l'écran pour
 * ce qu'il affiche (US6.3) : deux arithmétiques différentes finissent par diverger d'une
 * minute, et un désaccord de ce genre sur un bordereau d'honoraires n'est pas un détail.
 */
export function breakDownTime(
  entries: readonly { deliverableId: string | null; minutesInt: number }[],
): TimeBreakdown {
  const values = entries.map((e) => e.minutesInt);
  const sum = sumMinutes(values);
  if (!sum.ok) return { ok: false, reason: sum.reason };

  const byDeliverable: Record<string, number> = {};
  let projectOnlyMinutes = 0;
  for (const e of entries) {
    if (e.deliverableId === null) {
      projectOnlyMinutes += e.minutesInt;
      continue;
    }
    byDeliverable[e.deliverableId] = (byDeliverable[e.deliverableId] ?? 0) + e.minutesInt;
  }
  return { ok: true, breakdown: { byDeliverable, projectOnlyMinutes, totalMinutes: sum.total } };
}

/**
 * Habillage lisible d'un cumul de minutes, en arithmétique ENTÈRE uniquement.
 * `0` → « 0 min » (un cumul vide se dit, il ne devient pas « — » ni « faux »).
 */
export function minutesLabel(totalMinutes: number): string {
  if (!Number.isSafeInteger(totalMinutes) || totalMinutes < 0) return "—";
  if (totalMinutes < MINUTES_PER_HOUR) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  const rest = totalMinutes % MINUTES_PER_HOUR;
  return rest === 0 ? `${hours} h` : `${hours} h ${String(rest).padStart(2, "0")}`;
}

/** Heures décimales ? NON : le rendu d'une durée se fait en heures + minutes, jamais en flottant. */
export function hoursAndMinutes(totalMinutes: number): { hours: number; minutes: number } | null {
  if (!Number.isSafeInteger(totalMinutes) || totalMinutes < 0) return null;
  return { hours: Math.floor(totalMinutes / MINUTES_PER_HOUR), minutes: totalMinutes % MINUTES_PER_HOUR };
}
