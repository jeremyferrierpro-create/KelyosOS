/**
 * Feature 018 — agrégats financiers (module PUR, sans I/O).
 *
 * FR-009 : la vue financière est calculée par la **même fonction pure** côté serveur et côté
 * navigateur. Deux arithmétiques de totals (une qui compte pour le serveur, une autre pour
 * l'écran) finissent toujours par diverger d'un centime, et le jour où elles divergent,
 * l'opérateur ne sait plus lequel des deux chiffres il doit payer.
 *
 * PAS DE TOTAL GÉNÉRAL, et c'est le point structurant : les montants sont **groupés par
 * devise** et jamais sommés à travers elles. Additionner 1 000 EUR et 1 000 USD produirait
 * un nombre faux qui a l'air juste — le pire format d'erreur pour un tableau de bord.
 *
 * TOUT EST DÉRIVÉ À LA LECTURE : encours, retard et état de règlement viennent de
 * `schedule.ts`, sur la date du jour passée en paramètre. La fonction ne lit ni horloge ni
 * base — donc elle est testable sur un jour fixe, et le serveur comme le navigateur lui
 * transmettent `asOf` pour qu'ils comptent sur le même jour.
 */
import type { DocKind } from "./numbering";
import { isOverdue, outstandingCents, settlementOf } from "./schedule";

/** Ce qu'une lecture de document doit fournir pour être agrégée. */
export interface FinanceDocument {
  kind: DocKind;
  status: string;
  currency: string;
  issuedOn: string;
  dueOn: string | null;
  totalCents: number;
  paidCents: number;
}

export interface CurrencyBucket {
  currency: string;
  /** Factures émises (`sent`) : total TTC engagé. Un brouillon n'est pas une créance. */
  invoicedCents: number;
  invoicedCount: number;
  /** Somme des règlements enregistrés sur ces factures émises. */
  collectedCents: number;
  /** Partie restant à encaisser, jamais négative. */
  outstandingCents: number;
  /** Encours des factures dont l'échéance est passée au jour `asOf`. */
  overdueCents: number;
  overdueCount: number;
  /** Devis en cours (brouillon, envoyé ou accepté) : chiffre d'affaires prospecté. */
  quotesCents: number;
  quotesCount: number;
}

export interface FinanceView {
  /** Le jour sur lequel le retard a été jugé — affiché, pour qu'un chiffre se rejoue. */
  asOf: string;
  currencies: CurrencyBucket[];
  /** Nombre de documents réellement couverts par l'agrégat. */
  coveredDocuments: number;
}

function emptyBucket(currency: string): CurrencyBucket {
  return {
    currency,
    invoicedCents: 0,
    invoicedCount: 0,
    collectedCents: 0,
    outstandingCents: 0,
    overdueCents: 0,
    overdueCount: 0,
    quotesCents: 0,
    quotesCount: 0,
  };
}

/**
 * Tri par code devise : un tableau de bord dont l'ordre change à chaque rafraîchissement
 * est illisible, et un test qui compare deux rendus devient faux à cause de l'ordre.
 */
export function buildFinanceView(
  documents: readonly FinanceDocument[],
  asOf: string,
): FinanceView {
  const buckets = new Map<string, CurrencyBucket>();

  for (const doc of documents) {
    const currency = typeof doc.currency === "string" && doc.currency.length > 0 ? doc.currency : "EUR";
    let bucket = buckets.get(currency);
    if (!bucket) {
      bucket = emptyBucket(currency);
      buckets.set(currency, bucket);
    }

    if (doc.kind === "quote") {
      // Un devis annulé n'est plus une opportunité ; les autres états restent prospectés.
      if (doc.status !== "cancelled" && doc.status !== "refused") {
        bucket.quotesCents += doc.totalCents;
        bucket.quotesCount += 1;
      }
      continue;
    }

    // Une facture `cancelled` n'engage plus rien : elle sort de l'engagé comme de l'encours.
    if (doc.status !== "sent") continue;

    const remaining = outstandingCents(doc.totalCents, doc.paidCents);
    bucket.invoicedCents += doc.totalCents;
    bucket.invoicedCount += 1;
    bucket.collectedCents += doc.totalCents - remaining;
    bucket.outstandingCents += remaining;

    if (
      remaining > 0 &&
      isOverdue({
        kind: doc.kind,
        status: doc.status,
        dueOn: doc.dueOn,
        paidCents: doc.paidCents,
        totalCents: doc.totalCents,
        todayIso: asOf,
      })
    ) {
      bucket.overdueCents += remaining;
      bucket.overdueCount += 1;
    }
  }

  return {
    asOf,
    currencies: [...buckets.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
    coveredDocuments: documents.length,
  } satisfies FinanceView;
}

/**
 * Filtre de période sur `issued_on` (bornes incluses, `AAAA-MM-JJ`, `null` = sans borne).
 * Séparé de l'agrégation pour que le serveur et l'écran filtrent exactement de la même façon.
 */
export function filterByPeriod(
  documents: readonly FinanceDocument[],
  from?: string | null,
  to?: string | null,
): FinanceDocument[] {
  return documents.filter((doc) => {
    if (from && doc.issuedOn < from) return false;
    if (to && doc.issuedOn > to) return false;
    return true;
  });
}

/** L'état de règlement d'une ligne de liste, par la même fonction que le serveur. */
export function settlementOfDocument(doc: FinanceDocument): string {
  return settlementOf(doc);
}

/** Un tableau de bord vide, à la date du jour — pour qu'un écran n'invente pas ses zéros. */
export function emptyFinanceView(asOf: string): FinanceView {
  return { asOf, currencies: [], coveredDocuments: 0 };
}
