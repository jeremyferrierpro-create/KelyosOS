/**
 * Feature 018 — échéances, règlement et retard (module PUR, sans I/O).
 *
 * DEUX ÉTATS QUI NE SONT PAS STOCKÉS, et c'est le cœur de ce fichier : l'état de
 * règlement et le retard sont **dérivés** des règlements et de la date du jour. Les
 * stocker produirait une écriture qui ment le lendemain — une facture payée hier et
 * marquée « en retard » aujourd'hui le reste en base jusqu'à la prochaine planification,
 * et rien dans le système ne viendra la corriger. Une valeur calculée à chaque lecture
 * ne peut pas être fausse : elle n'existe pas assez longtemps pour ça.
 *
 * CONSÉQUENCE ASSUMÉE : aucune tâche de fond, aucun cron, aucun réveil nocturne n'est
 * requis pour que le suivi d'impayés soit juste. Il est juste par construction.
 *
 * Le calcul ne devine pas l'argent : il additionne des entiers de centimes déjà validés
 * par `money.ts`. La date se traite en UTC, en `AAAA-MM-JJ` ; le fuseau du navigateur
 * n'entre nulle part, sinon une échéance changerait de jour selon l'heure locale.
 */
import { isIsoDate } from "@/lib/crm/pipeline";
import type { DocKind } from "./numbering";

/** Délai de paiement par défaut : 30 jours, la règle professionnelle usuelle. */
export const DEFAULT_PAYMENT_TERM_DAYS = 30;
export const MAX_PAYMENT_TERM_DAYS = 365;

/**
 * Ce qu'il reste à encaisser. Jamais négatif : un trop-perçu est une anomalie à dire,
 * pas un solde créditeur inventé par la soustraction (le dépôt refuse un règlement qui
 * dépasserait le total, FR-008).
 */
export function outstandingCents(totalCents: number, paidCents: number): number {
  const remaining = totalCents - paidCents;
  return remaining > 0 ? remaining : 0;
}

export const SETTLEMENTS = ["none", "unpaid", "partial", "paid"] as const;
export type Settlement = (typeof SETTLEMENTS)[number];

const SETTLEMENT_LABELS: Record<Settlement, string> = {
  none: "—",
  unpaid: "Impayée",
  partial: "Partiellement payée",
  paid: "Payée",
};

/**
 * État de règlement DÉRIVÉ. Un devis n'est pas une somme due — il le deviendra par la
 * conversion en facture. Une facture à l'état `draft` n'est pas encore opposable : le
 * dépôt refuse d'ailleurs tout règlement dessus (`canReceivePayment`), donc rien ici ne
 * peut être « impayé » avant l'émission.
 */
export function settlementOf(input: {
  kind: DocKind;
  status: string;
  totalCents: number;
  paidCents: number;
}): Settlement {
  if (input.kind !== "invoice") return "none";
  if (input.status !== "sent") return "none";
  if (input.totalCents <= 0) return "none";
  if (input.paidCents <= 0) return "unpaid";
  return input.paidCents < input.totalCents ? "partial" : "paid";
}

export function settlementLabel(settlement: string): string {
  return (SETTLEMENT_LABELS as Record<string, string>)[settlement] ?? settlement;
}

/** Une échéance reste-t-elle recouvrable ? (`unpaid` et `partial` seulement) */
export function isCollectable(settlement: Settlement): boolean {
  return settlement === "unpaid" || settlement === "partial";
}

/**
 * Retard DÉDUIT de la date du jour, jamais stocké. Une facture annulée n'est pas en
 * retard, un devis n'est pas en retard, et une facture soldée le 15 n'est plus en retard
 * le 16 — sans qu'aucune écriture n'ait eu à le décider.
 */
export function isOverdue(input: {
  kind: DocKind;
  status: string;
  dueOn: string | null;
  paidCents: number;
  totalCents: number;
  todayIso: string;
}): boolean {
  const settlement = settlementOf(input);
  if (!isCollectable(settlement)) return false;
  if (!input.dueOn || !isIsoDate(input.dueOn) || !isIsoDate(input.todayIso)) return false;
  return daysBetween(input.dueOn, input.todayIso) > 0;
}

/** Jours de retard (positif si l'échéance est passée), `0` si la facture est à jour. */
export function overdueDays(input: {
  kind: DocKind;
  status: string;
  dueOn: string | null;
  paidCents: number;
  totalCents: number;
  todayIso: string;
}): number {
  if (!isOverdue(input) || !input.dueOn) return 0;
  return daysBetween(input.dueOn, input.todayIso);
}

/** `issued_on + délai` en UTC. `null` si la date de départ est invalide. */
export function computeDueOn(issuedOnIso: string, paymentTermDays: number): string | null {
  if (!isIsoDate(issuedOnIso)) return null;
  if (!Number.isSafeInteger(paymentTermDays) || paymentTermDays < 0 || paymentTermDays > MAX_PAYMENT_TERM_DAYS) {
    return null;
  }
  return addDaysIso(issuedOnIso, paymentTermDays);
}

/** Addition de jours en UTC, sur des `AAAA-MM-JJ`. Un jour inexistant est refusé. */
export function addDaysIso(iso: string, days: number): string | null {
  if (!isIsoDate(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  const shifted = date.toISOString().slice(0, 10);
  return isIsoDate(shifted) ? shifted : null;
}

/** Écart en jours entiers entre deux dates UTC (`from` puis `to`). Nul si invalide. */
export function daysBetween(fromIso: string, toIso: string): number {
  if (!isIsoDate(fromIso) || !isIsoDate(toIso)) return 0;
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/** Le jour du jour en UTC, au format des colonnes `date`. Source unique de la « date du jour ». */
export function todayIsoUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
