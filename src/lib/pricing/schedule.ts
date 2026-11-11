/**
 * specs/043 T015 — famille 11 de FR-004 : l'**échéancier**. Module **PUR** (FR-003).
 *
 * Deux faits écrits dans `drizzle/0031` commandent ce module :
 *  - `erp_payment_term_lines_kind_chk` impose **pourcentage OU montant**, jamais les deux (une somme
 *    qui double) et jamais ni l'un ni l'autre (une échéance qui n'existe pas) ;
 *  - la **somme** des parts doit faire **exactement 10 000 bps**, et un `CHECK` **ne voit pas les
 *    autres lignes** (précédent `isLegalRate()`, feature 027) : c'est donc ici que la somme est
 *    jugée, avec preuve live à l'appui (`scripts/verify-pricing-live.ts`, FR-008).
 *
 * Le découpage du total porte une troisième exigence, non négociable : la somme des montants
 * d'échéances **est** le total. La dernière ligne prend le **solde** — ce n'est pas un second
 * arrondi (D-1), c'est une égalité forcée sur un reste exact.
 *
 * Ce que cette unité **ne livre pas** : l'échéance **portée sur une affaire** (dates réelles,
 * relances, encaissements) — c'est `specs/044` (C-123), et `plan.md` § 5 l'écrit comme écart.
 */

import { bpsOfCents, sumCents } from "./money";
import { BPS_FULL, PricingError } from "./refs";

export type ScheduleLine = {
  position: number;
  shareBps: number | null;
  amountCents: number | null;
};

/** La structure d'un échéancier : positions ordonnées, et une part **ou** un montant par ligne. */
export function assertScheduleLines(lines: readonly ScheduleLine[]): { ok: true; totalBps: number } {
  if (lines.length === 0) {
    throw new PricingError("SCHEDULE_SHARE_SUM", "un échéancier sans ligne n'est pas un échéancier", {
      lignes: 0,
      attendu: BPS_FULL,
    });
  }
  const positions = new Set<number>();
  let totalBps = 0;
  for (const l of lines) {
    if (!Number.isInteger(l.position) || l.position < 1) {
      throw new PricingError("PRICING_INPUT_INVALID", "une position d'échéance est un entier ≥ 1", {
        champ: "position",
        recu: String(l.position),
        contrainte: "erp_payment_term_lines_position_chk",
      });
    }
    if (positions.has(l.position)) {
      throw new PricingError("PRICING_INPUT_INVALID", "deux lignes à la même position : l'ordre n'est pas décoratif", {
        champ: "position",
        recu: l.position,
        contrainte: "erp_payment_term_lines_term_position_unique",
      });
    }
    positions.add(l.position);

    const aPart = l.shareBps !== null && l.shareBps !== undefined;
    const aMontant = l.amountCents !== null && l.amountCents !== undefined;
    if (aPart === aMontant) {
      throw new PricingError(
        "SCHEDULE_LINE_KIND",
        `une ligne d'échéance porte **soit** une part en bps, **soit** un montant (position ${l.position})`,
        {
          champ: "share_bps / amount_cents",
          position: l.position,
          part: String(l.shareBps),
          montant: String(l.amountCents),
          contrainte: "erp_payment_term_lines_kind_chk",
        },
      );
    }
    if (aPart) {
      if (!Number.isInteger(l.shareBps) || (l.shareBps as number) < 1 || (l.shareBps as number) > BPS_FULL) {
        throw new PricingError("PRICING_INPUT_INVALID", "une part est un entier de 1 à 10 000 bps", {
          champ: "share_bps",
          recu: String(l.shareBps),
          contrainte: "erp_payment_term_lines_share_chk",
        });
      }
      totalBps += l.shareBps as number;
    }
  }
  if (totalBps !== 0 && totalBps !== BPS_FULL) {
    throw new PricingError("SCHEDULE_SHARE_SUM", "les parts d'un échéancier font exactement 10 000 bps", {
      somme_bps: totalBps,
      attendu: BPS_FULL,
    });
  }
  // Un échéancier **entièrement en montants** n'a pas de somme de parts à juger : c'est `scheduleAmounts`
  // qui juge la somme des montants contre le total.
  return { ok: true, totalBps: totalBps === 0 ? BPS_FULL : totalBps };
}

/**
 * Les montants entiers de chaque échéance, **dont la somme est le total**.
 * Ligne en montant : elle s'additionne telle quelle ; ligne en part : `bpsOfCents`, et la dernière
 * ligne reçoit le solde.
 */
export function scheduleAmounts(o: {
  totalCents: number;
  lines: ReadonlyArray<{ shareBps?: number | null; amountCents?: number | null }>;
}): number[] {
  const dernier = o.lines.length - 1;
  const montants: number[] = [];
  o.lines.forEach((l, i) => {
    if (l.amountCents !== null && l.amountCents !== undefined) {
      if (!Number.isInteger(l.amountCents) || l.amountCents <= 0) {
        throw new PricingError("PRICING_INPUT_INVALID", "une échéance en montant est un entier strictement positif", {
          champ: "amount_cents",
          recu: String(l.amountCents),
          contrainte: "erp_payment_term_lines_amount_chk",
        });
      }
      montants.push(l.amountCents);
      return;
    }
    if (l.shareBps === null || l.shareBps === undefined) {
      throw new PricingError("SCHEDULE_LINE_KIND", "une échéance ne peut être ni en part ni en montant", {
        champ: "share_bps / amount_cents",
      });
    }
    // **Le solde va à la dernière ligne** : trois parts en bps sur un total impair ne peuvent pas
    // rendre trois entiers exacts, et une somme d'échéances qui « approche » le total n'est pas
    // un échéancier. Ce n'est pas un second arrondi (D-1) : c'est une égalité forcée sur le reste.
    if (i === dernier) {
      const deja = montants.reduce((a, b) => a + b, 0);
      const solde = o.totalCents - deja;
      if (solde <= 0) {
        throw new PricingError("SCHEDULE_SHARE_SUM", "le solde de la dernière échéance n'est plus positif", {
          total: o.totalCents,
          deja_sommes: deja,
        });
      }
      montants.push(solde);
      return;
    }
    montants.push(bpsOfCents(o.totalCents, l.shareBps, "echeance_bps"));
  });

  const somme = sumCents(montants, "somme_echeances");
  if (somme !== o.totalCents) {
    throw new PricingError("SCHEDULE_SHARE_SUM", "la somme des échéances doit être le total, au centime", {
      somme: somme,
      total: o.totalCents,
      ecart: o.totalCents - somme,
    });
  }
  return montants;
}
