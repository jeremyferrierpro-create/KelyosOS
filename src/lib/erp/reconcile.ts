/**
 * Feature 044 — rapprocher des encaissements d'un échéancier (module PUR, sans I/O ni base).
 *
 * Ce que la base stocke : des lignes d'échéancier (`erp_document_installments`, `0032`), des
 * encaissements (`erp_payments`, avec leur nouveau `installment_id`). Ce que la base **ne stocke
 * pas** : l'état de chaque échéance. Il se **dérive** à chaque lecture, pour la raison déjà écrite dans
 * `erp/schedule.ts` (feature 018) — un état posé en base ment le lendemain de son écriture, et aucun
 * cron ne viendra le corriger ici.
 *
 * Deux disciplines de non-duplication, toutes deux tenues par test :
 *   * la **capacité restante** d'une échéance est `outstandingCents(montant, payé)` — la fonction de la
 *     feature 018, appelée telle quelle. Une seconde soustraction serait un second solde, et l'un des
 *     deux finirait par croire qu'un trop-perçu est un crédit ;
 *   * l'**état de règlement du document** est `settlementOf(...)` — le même que celui que rendent déjà
 *     `repository.ts:1321` et `finance-view.ts`. L'égalité des deux chemins sur les mêmes nombres est
 *    assertée, pas supposée.
 *
 * Un règlement qui ne pointe aucune échéance reste **au document** (`unassignedCents`) : rien n'est
 * réparti « au prorata » par défaut, parce qu'une répartition automatique engagerait le client sur une
 * échéance qu'il n'a pas réglée.
 */

import { isCollectable, outstandingCents, settlementOf, daysBetween } from "@/lib/erp/schedule";
import { isIsoDate } from "@/lib/crm/pipeline";
import type { DocKind } from "@/lib/erp/numbering";

/**
 * Liste fermée des trois états **dérivés**. Elle est exportée pour que le **navigateur** juge la
 * valeur relue au lieu de la deviner (`erpClient.ts`, T031) — même raison que `DUE_STATES` côté CRM :
 * un écran qui accepte n'importe quelle chaîne affiche `undefined` là où le serveur n'a rien produit.
 */
export const INSTALLMENT_STATES = ["unpaid", "partial", "paid"] as const;
export type InstallmentState = (typeof INSTALLMENT_STATES)[number];

export function isInstallmentState(value: unknown): value is InstallmentState {
  return typeof value === "string" && (INSTALLMENT_STATES as readonly string[]).includes(value);
}

export const INSTALLMENT_STATE_LABELS: Record<InstallmentState, string> = {
  unpaid: "Non réglée",
  partial: "Partiellement réglée",
  paid: "Réglée",
};

export function installmentStateLabel(state: string): string {
  return (INSTALLMENT_STATE_LABELS as Record<string, string>)[state] ?? state;
}

export type ReconcileRefusalCode = "RECONCILE_INSTALLMENT_UNKNOWN" | "RECONCILE_PLAN_TOTAL";

export class ReconcileError extends Error {
  readonly code: ReconcileRefusalCode;
  readonly details: Record<string, string | number | null>;

  constructor(code: ReconcileRefusalCode, message: string, details: Record<string, string | number | null> = {}) {
    super(`${code} — ${message}`);
    this.name = "ReconcileError";
    this.code = code;
    this.details = details;
  }
}

export interface ReconcileLine {
  id: string;
  amountCents: number;
  dueOn?: string | null;
}

export interface ReconcilePayment {
  installmentId: string | null;
  amountCents: number;
}

export interface ReconciledInstallment {
  id: string;
  amountCents: number;
  dueOn: string | null;
  paidCents: number;
  state: InstallmentState;
  /** Ce qu'il reste à encaisser **sur cette ligne** — la capacité que la route oppose à un nouveau règlement. */
  capacityCents: number;
  /** Jours de retard dérivés ; `0` si la ligne est soldée, sans date, ou si le document n'est pas opposable. */
  daysLate: number;
}

export interface ReconciledDocument {
  perInstallment: ReconciledInstallment[];
  paidCents: number;
  unassignedCents: number;
  outstandingCents: number;
  settlement: ReturnType<typeof settlementOf>;
  overPaidLines: Array<{ id: string; overCents: number }>;
  overdueCount: number;
  overdueCents: number;
}

/**
 * Capacité restante d'une échéance : **la fonction du document**, appliquée à une ligne.
 * Le corps n'a qu'une ligne parce que la loi n'en a qu'une — jamais de solde négatif.
 */
export function installmentCapacityCents(amountCents: number, paidCents: number): number {
  return outstandingCents(amountCents, paidCents);
}

/** État d'une échéance, dérivé de ce qui lui est rattaché. Une ligne à zéro centime est « réglée » par défaut. */
export function installmentStateOf(amountCents: number, paidCents: number): InstallmentState {
  if (amountCents <= 0) return "paid";
  if (paidCents <= 0) return "unpaid";
  return paidCents < amountCents ? "partial" : "paid";
}

/**
 * Le rapprochement. Les montants viennent **tels quels** de la base (colonnes `integer`, `CHECK > 0`
 * sur les règlements) : aucune validation d'argent ici, seulement de la soustraction entre entiers.
 */
export function reconcileDocument(input: {
  kind: DocKind;
  status: string;
  totalCents: number;
  lines: ReadonlyArray<ReconcileLine>;
  payments: ReadonlyArray<ReconcilePayment>;
  todayIso: string;
}): ReconciledDocument {
  const parLigne = new Map<string, number>();
  for (const l of input.lines) parLigne.set(l.id, 0);

  let unassignedCents = 0;
  for (const p of input.payments) {
    if (p.installmentId === null || p.installmentId === undefined || p.installmentId === "") {
      unassignedCents += p.amountCents;
      continue;
    }
    if (!parLigne.has(p.installmentId)) {
      throw new ReconcileError(
        "RECONCILE_INSTALLMENT_UNKNOWN",
        "un règlement pointe une échéance absente du plan du document",
        { champ: "installment_id", recu: p.installmentId, lignes: input.lines.length },
      );
    }
    parLigne.set(p.installmentId, (parLigne.get(p.installmentId) ?? 0) + p.amountCents);
  }

  const sommeLignes = input.lines.reduce((s, l) => s + l.amountCents, 0);
  if (sommeLignes !== input.totalCents) {
    throw new ReconcileError(
      "RECONCILE_PLAN_TOTAL",
      "la somme des échéances doit être le total du document, au centime",
      { champ: "total_cents", total: input.totalCents, somme_echeances: sommeLignes, ecart: input.totalCents - sommeLignes },
    );
  }

  const paidCents = input.payments.reduce((s, p) => s + p.amountCents, 0);
  // L'état du document **est** celui de la feature 018 — même fonction, mêmes arguments.
  const settlement = settlementOf({
    kind: input.kind,
    status: input.status,
    totalCents: input.totalCents,
    paidCents,
  });
  const opposable = isCollectable(settlement);

  const perInstallment: ReconciledInstallment[] = input.lines.map((l) => {
    const regle = parLigne.get(l.id) ?? 0;
    const dueOn = typeof l.dueOn === "string" && isIsoDate(l.dueOn) ? l.dueOn : null;
    const retarde =
      opposable && dueOn !== null && regle < l.amountCents && daysBetween(dueOn, input.todayIso) > 0;
    return {
      id: l.id,
      amountCents: l.amountCents,
      dueOn,
      paidCents: regle,
      state: installmentStateOf(l.amountCents, regle),
      capacityCents: installmentCapacityCents(l.amountCents, regle),
      daysLate: retarde && dueOn !== null ? daysBetween(dueOn, input.todayIso) : 0,
    };
  });

  const overPaidLines = perInstallment
    .filter((l) => l.paidCents > l.amountCents)
    .map((l) => ({ id: l.id, overCents: l.paidCents - l.amountCents }));

  const dues = perInstallment.filter((l) => l.daysLate > 0);

  return {
    perInstallment,
    paidCents,
    unassignedCents,
    outstandingCents: outstandingCents(input.totalCents, paidCents),
    settlement,
    overPaidLines,
    overdueCount: dues.length,
    overdueCents: dues.reduce((s, l) => s + installmentCapacityCents(l.amountCents, l.paidCents), 0),
  };
}
