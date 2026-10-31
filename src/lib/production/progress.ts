/**
 * Feature 019 — avancement DÉRIVÉ (module PUR, sans I/O).
 *
 * FR-004 est la règle cardinale de ce fichier : un pourcentage **ne se stocke pas et ne se
 * saisit pas**. Il se déduit des états réellement en base, à la lecture. Un avancement écrit
 * serait un avancement figé — US2.3 l'exige pourtant : passer un livrable de `terminé` à
 * `en cours` doit le faire **redescendre**.
 *
 * LE POURCENTAGE EST UN ENTIER, ARRONDI À L'INFÉRIEUR, et ce n'est pas une paresse : 1
 * livrable terminé sur 3 vaut 33 % et non 33,333… Un arrondi supérieur annoncerait du
 * travail fini qui ne l'est pas. Dans un suivi de production, l'erreur tolérable est celle
 * qui sous-dit l'avancement, jamais celle qui le surdit.
 *
 * ZÉRO LIVRABLE = 0 %, PAS `NaN`. Diviser par un effectif nul est un cas DÉFINI par la spec
 * (edge case) : un espace neuf n'est ni à 100 % (rien à faire) ni en erreur. C'est la seule
 * voie honnête, et elle est écrite ici plutôt qu'abandonnée à un `/` entre deux `undefined`.
 *
 * LE COMPTAGE EST AVEUGLE À L'INCONNU : un état qui n'est pas dans la liste fermée n'entre
 * dans aucun case et n'entre donc pas dans le dénominateur implicite — `total` compte les
 * états connus. Un état inconnu en base est une anomalie que la migration rend impossible
 * (`prd_deliverables_state_chk`) ; s'il arrivait quand même par une lecture mal formée, il
 * se tait plutôt que d'inventer une catégorie.
 *
 * `todayIsoUtc` et `daysBetween` sont RÉUTILISÉS (`erp/schedule`) et non recopiés : un second
 * calendrier du « jour du jour » dans le dépôt serait deux jours différents selon l'import.
 */
import { isIsoDate } from "@/lib/crm/pipeline";
import { daysBetween, todayIsoUtc } from "@/lib/erp/schedule";
import { DELIVERABLE_STATES, isDeliverableState, type DeliverableState } from "./states";

/** Compte par état. Quatre clés, aucune de plus : la liste est fermée par la base. */
export type StateCounts = Record<DeliverableState, number>;

export function emptyCounts(): StateCounts {
  return { todo: 0, doing: 0, done: 0, blocked: 0 };
}

/** Répartition des états. Les valeurs hors liste sont ignorées, jamais devinées. */
export function countByState(states: readonly string[]): StateCounts {
  const counts = emptyCounts();
  for (const state of states) {
    if (isDeliverableState(state)) counts[state] += 1;
  }
  return counts;
}

/**
 * Le pourcentage, entier, arrondi à l'inférieur. Un effectif nul rend `0` — et surtout pas un
 * `NaN` qui se propagerait dans une interface en affichant « NaN % ».
 */
export function progressPercent(counts: StateCounts): number {
  const total = DELIVERABLE_STATES.reduce((sum, state) => sum + counts[state], 0);
  if (total === 0) return 0;
  return Math.floor((counts.done * 100) / total);
}

export interface ProductionProgress {
  /** Nombre de livrables aux états connus — le dénominateur réel du pourcentage. */
  total: number;
  counts: StateCounts;
  /** Entier 0..100, arrondi à l'inférieur. Jamais `NaN`, jamais saisi ni stocké. */
  percent: number;
  /** Faux = l'espace n'a encore aucun livrable : `percent` vaut alors 0 par définition. */
  hasDeliverables: boolean;
}

/** L'avancement d'un espace, calculé depuis la seule matière utile : ses états. */
export function buildProgress(states: readonly string[]): ProductionProgress {
  return progressFromCounts(countByState(states));
}

/**
 * L'avancement depuis des EFFECTIFS déjà constitués. DEUX chemins, UNE arithmétique : la route
 * passe les comptes rendus par la `GROUP BY` de la base (population entière, sans troncature)
 * et l'écran passe les comptes qu'on lui a servis — `progressPercent` est la même, donc les deux
 * rendent le même entier (FR-007). Sans cette entrée, il faudrait relire tous les états pour
 * recalculer un pourcentage, c'est-à-dire renoncer à l'agrégat exact sur population entière.
 */
export function progressFromCounts(counts: StateCounts): ProductionProgress {
  const total = DELIVERABLE_STATES.reduce((sum, state) => sum + counts[state], 0);
  return { total, counts, percent: progressPercent(counts), hasDeliverables: total > 0 };
}

/**
 * Un livrable est en retard s'il n'est PAS terminé et que son échéance est passée. `done`
 * sort du calcul : une livraison faite le 12 pour une échéance du 10 est en retard SUR LE
 * PAPIER, mais elle n'est plus une action attendue — le suivi de production dit ce qui reste
 * à faire, pas ce qui a été fait tard (c'est le rôle du temps passé, `time.ts`).
 */
export function isDeliverableOverdue(input: { state: string; dueOn: string | null; todayIso: string }): boolean {
  if (input.state === "done") return false;
  if (!input.dueOn || !isIsoDate(input.dueOn) || !isIsoDate(input.todayIso)) return false;
  return daysBetween(input.dueOn, input.todayIso) > 0;
}

/** Combien de livrables sont en retard, sur le jour jugé. Le jour se rend avec le nombre. */
export function countOverdue(
  deliverables: readonly { state: string; dueOn: string | null }[],
  todayIso: string = todayIsoUtc(),
): { overdue: number; asOf: string } {
  let overdue = 0;
  for (const d of deliverables) {
    if (isDeliverableOverdue({ state: d.state, dueOn: d.dueOn, todayIso })) overdue += 1;
  }
  return { overdue, asOf: todayIso };
}

/**
 * Blocs d'un tableau d'avancement, en pourcentage entier. La somme des parts n'est PAS
 * forcée à 100 : forcer la somme, c'est attribuer à un état un arrondi qu'il n'a pas.
 */
export function progressByState(counts: StateCounts): StateCounts {
  const total = DELIVERABLE_STATES.reduce((sum, state) => sum + counts[state], 0);
  if (total === 0) return emptyCounts();
  const out = emptyCounts();
  for (const state of DELIVERABLE_STATES) out[state] = Math.floor((counts[state] * 100) / total);
  return out;
}
