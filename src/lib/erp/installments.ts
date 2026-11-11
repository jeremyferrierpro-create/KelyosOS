/**
 * Feature 044 — poser un échéancier **sur une facture** (module PUR, sans I/O ni base).
 *
 * `specs/043` a livré la **modalité de paiement** (`erp_payment_terms(_lines)`) et jugé la somme des
 * parts (`pricing/schedule.ts`), mais son propre `plan.md` § 5 écrivait comme écart ce que ce fichier
 * vient combler : l'échéance datée, rangée, rattachée à un document.
 *
 * Deux règles commandent toute la page :
 *
 *  1. **ce module ne décide aucune somme.** La règle des `10 000 bps`, le solde forcé sur la dernière
 *     ligne et l'égalité « la somme des échéances **est** le total » sont **rappelés** de
 *     `pricing/schedule.ts` — `assertScheduleLines` et `scheduleAmounts` sont appelées, pas copiées.
 *     Un second moteur de somme dans le dépôt serait un moteur invisible : on en corrigerait un,
 *     l'autre continuerait d'avoir tort. Les codes `SCHEDULE_SHARE_SUM` / `SCHEDULE_LINE_KIND` rendus
 *     ici viennent donc **du moteur de 043**, et un test le vérifie.
 *  2. **la date ne se devine pas.** Une échéance `on_delivery` à trente jours n'a de jour que si
 *     l'ancre (la livraison **constatée**) est **apportée**. Sans ancre, le module refuse : calculer
 *     depuis « aujourd'hui » fabriquerait une date qui n'est engagée nulle part.
 *
 * Rien ici n'est stocké d'autre que l'engagement : l'état de chaque ligne se dérive (`reconcile.ts`),
 * comme `erp/schedule.ts` l'a édicté pour les documents — un état écrit mentirait dès le lendemain.
 */

import { assertScheduleLines, scheduleAmounts } from "@/lib/pricing/schedule";
import { addDaysIso } from "@/lib/erp/schedule";
import { isIsoDate } from "@/lib/crm/pipeline";

/** Miroir exact de `erp_document_installments_trigger_chk` (`drizzle/0032`). */
export const INSTALLMENT_TRIGGERS = ["on_acceptance", "on_delivery", "date"] as const;
export type InstallmentTrigger = (typeof INSTALLMENT_TRIGGERS)[number];

export const INSTALLMENT_TRIGGER_LABELS: Record<InstallmentTrigger, string> = {
  on_acceptance: "À l'acceptation",
  on_delivery: "À la livraison",
  date: "À date fixe",
};

export const INSTALLMENT_LABEL_MAX = 120;
export const INSTALLMENT_DUE_DAYS_MAX = 3650;

export function isInstallmentTrigger(value: unknown): value is InstallmentTrigger {
  return typeof value === "string" && (INSTALLMENT_TRIGGERS as readonly string[]).includes(value);
}

export function installmentTriggerLabel(trigger: string): string {
  return isInstallmentTrigger(trigger) ? INSTALLMENT_TRIGGER_LABELS[trigger] : trigger;
}

export type InstallmentRefusalCode =
  | "INSTALLMENT_TRIGGER_UNKNOWN"
  | "INSTALLMENT_LINE_KIND"
  | "INSTALLMENT_DATE_SHAPE"
  | "INSTALLMENT_LABEL_LENGTH"
  | "INSTALLMENT_POSITION"
  | "INSTALLMENT_ANCHOR_MISSING"
  | "INSTALLMENT_TOTAL_MISSING";

/** Même forme que `PricingError` : un code, un motif lisible, la colonne en cause. */
export class InstallmentError extends Error {
  readonly code: InstallmentRefusalCode;
  readonly details: Record<string, string | number | null>;

  constructor(code: InstallmentRefusalCode, message: string, details: Record<string, string | number | null> = {}) {
    super(`${code} — ${message}`);
    this.name = "InstallmentError";
    this.code = code;
    this.details = details;
  }
}

/** La ligne telle que l'écran et la route l'écrivent — une part **ou** un montant, jamais les deux. */
export interface InstallmentLineInput {
  position: number;
  label: string;
  shareBps: number | null;
  amountCents: number | null;
  triggerCode: string;
  dueAfterDays: number | null;
  dueOn: string | null;
  sourceTermsCode?: string | null;
}

/**
 * La **forme** d'une ligne d'échéancier, jugée ligne à ligne contre les `CHECK` de `0032`.
 * Le jugement d'**ensemble** (somme des parts, solde, total) appartient à `pricing/schedule.ts` et est
 * appelé par `buildInstallments` — cette fonction ne voit jamais qu'une ligne à la fois, comme un `CHECK`.
 */
export function assertInstallmentPlan(input: { lines: ReadonlyArray<InstallmentLineInput> }): { ok: true } {
  const vues = new Set<number>();
  for (const l of input.lines) {
    if (!Number.isInteger(l.position) || l.position < 1 || vues.has(l.position)) {
      throw new InstallmentError(
        "INSTALLMENT_POSITION",
        "le rang d'une échéance est un entier ≥ 1, unique dans le document",
        { champ: "position", recu: String(l.position), contrainte: "erp_document_installments_position_chk" },
      );
    }
    vues.add(l.position);

    const label = typeof l.label === "string" ? l.label.replace(/\s+/g, " ").trim() : "";
    if (label.length === 0 || label.length > INSTALLMENT_LABEL_MAX) {
      throw new InstallmentError(
        "INSTALLMENT_LABEL_LENGTH",
        `l'intitulé d'une échéance fait 1 à ${INSTALLMENT_LABEL_MAX} caractères`,
        { champ: "label", longueur: label.length, position: l.position, contrainte: "erp_document_installments_label_chk" },
      );
    }

    if (!isInstallmentTrigger(l.triggerCode)) {
      throw new InstallmentError(
        "INSTALLMENT_TRIGGER_UNKNOWN",
        `déclencheur d'échéance hors liste : ${INSTALLMENT_TRIGGERS.join(", ")}`,
        { champ: "trigger_code", recu: String(l.triggerCode), contrainte: "erp_document_installments_trigger_chk" },
      );
    }

    const aPart = l.shareBps !== null && l.shareBps !== undefined;
    const aMontant = l.amountCents !== null && l.amountCents !== undefined;
    if (aPart === aMontant) {
      throw new InstallmentError(
        "INSTALLMENT_LINE_KIND",
        `une échéance porte **soit** une part en bps, **soit** un montant (position ${l.position})`,
        { champ: "share_bps / amount_cents", position: l.position, contrainte: "erp_document_installments_kind_chk" },
      );
    }

    const dateFixe = l.triggerCode === "date";
    const forme = dateFixe
      ? l.dueOn !== null && l.dueAfterDays === null && isIsoDate(l.dueOn ?? "")
      : l.dueOn === null &&
        l.dueAfterDays !== null &&
        Number.isInteger(l.dueAfterDays) &&
        l.dueAfterDays >= 0 &&
        l.dueAfterDays <= INSTALLMENT_DUE_DAYS_MAX;
    if (!forme) {
      throw new InstallmentError(
        "INSTALLMENT_DATE_SHAPE",
        dateFixe
          ? "une échéance « à date fixe » porte un `due_on` réel et aucun décalage"
          : "une échéance conditionnelle porte un décalage de 0 à " + INSTALLMENT_DUE_DAYS_MAX + " jours et aucun `due_on`",
        {
          champ: dateFixe ? "due_on" : "due_after_days",
          position: l.position,
          declencheur: l.triggerCode,
          due_on: l.dueOn ?? null,
          due_apres_jours: l.dueAfterDays ?? null,
          contrainte: "erp_document_installments_date_chk",
        },
      );
    }
  }
  return { ok: true };
}

/**
 * Le jour réellement dû. `anchorIso` s'appelle **acceptation** ou **livraison constatée** : elle est
 * apportée par l'appelant (le store la lit du document), jamais déduite de l'horloge du module.
 */
export function resolveInstallmentDate(input: {
  triggerCode: string;
  dueOn: string | null;
  dueAfterDays: number | null;
  anchorIso: string | null;
}): string {
  if (input.triggerCode === "date") {
    if (!input.dueOn || !isIsoDate(input.dueOn)) {
      throw new InstallmentError("INSTALLMENT_DATE_SHAPE", "l'échéance à date fixe n'a pas de date réelle", {
        champ: "due_on",
        recu: input.dueOn ?? null,
      });
    }
    return input.dueOn;
  }
  if (!isInstallmentTrigger(input.triggerCode)) {
    throw new InstallmentError("INSTALLMENT_TRIGGER_UNKNOWN", "déclencheur d'échéance inconnu", {
      champ: "trigger_code",
      recu: String(input.triggerCode),
    });
  }
  if (input.anchorIso === null || !isIsoDate(input.anchorIso)) {
    throw new InstallmentError(
      "INSTALLMENT_ANCHOR_MISSING",
      `une échéance « ${installmentTriggerLabel(input.triggerCode)} » attend la date ${
        input.triggerCode === "on_acceptance" ? "d'acceptation" : "de livraison"
      } : sans elle, la date serait inventée`,
      {
        champ: "ancre",
        declencheur: input.triggerCode,
        recu: input.anchorIso ?? null,
        due_apres_jours: input.dueAfterDays ?? null,
      },
    );
  }
  const jours = input.dueAfterDays ?? 0;
  const calculee = addDaysIso(input.anchorIso, jours);
  if (calculee === null) {
    throw new InstallmentError("INSTALLMENT_ANCHOR_MISSING", "le décalage ne rend pas une date réelle", {
      champ: "due_after_days",
      recu: jours,
      ancre: input.anchorIso,
    });
  }
  return calculee;
}

export interface ResolvedInstallment extends InstallmentLineInput {
  amountCents: number;
}

/**
 * La **projection** d'un échéancier : la forme (ici), puis la somme et le découpage **rappelés** du
 * moteur de tarification. L'ordre importe : `assertInstallmentPlan` nomme la ligne fautive,
 * `assertScheduleLines` juge l'ensemble.
 */
export function buildInstallments(input: {
  totalCents: number;
  lines: ReadonlyArray<InstallmentLineInput>;
}): ResolvedInstallment[] {
  if (!Number.isInteger(input.totalCents) || input.totalCents <= 0) {
    throw new InstallmentError("INSTALLMENT_TOTAL_MISSING", "un échéancier se pose sur un total existant, en centimes entiers", {
      champ: "total_cents",
      recu: String(input.totalCents),
    });
  }
  assertInstallmentPlan({ lines: input.lines });
  assertScheduleLines(
    input.lines.map((l) => ({ position: l.position, shareBps: l.shareBps, amountCents: l.amountCents })),
  );
  const montants = scheduleAmounts({
    totalCents: input.totalCents,
    lines: input.lines.map((l) => ({ shareBps: l.shareBps, amountCents: l.amountCents })),
  });
  return input.lines.map((l, i) => ({ ...l, amountCents: montants[i] }));
}
