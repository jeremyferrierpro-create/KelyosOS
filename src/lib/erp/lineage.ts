/**
 * Feature 023 (P058) — lignée documentaire, module PUR (FR-008).
 *
 * Le dépôt expose déjà `source_quote_id` (index partiel unique : une facture ne peut être
 * issue que d'un devis, et une seule fois). L'écran Facturation, lui, n'affichait RIEN de
 * cette relation. Ce module dit ce que la liste chargée permet d'affirmer, et rien de plus :
 *
 *   - le devis d'origine n'est rendu que s'il est DANS la liste lue (sinon `null`, jamais un
 *     numéro inventé) ;
 *   - les factures issues sont celles dont `sourceQuoteId` désigne la pièce courante ;
 *   - une pièce ne se déclare jamais sa propre origine (garde défensive, pas arithmétique).
 *
 * Aucune I/O : la vérité reste la route gouvernée, ceci n'est qu'un rapprochement.
 */
export interface LineageDocument {
  id: string;
  kind: string;
  number: string;
  sourceQuoteId: string | null;
}

export interface Lineage {
  /** Devis d'origine si la pièce est une facture ET que le devis est dans la liste lue. */
  quote: LineageDocument | null;
  /** Factures issues de la pièce courante, présentes dans la liste lue. */
  invoices: LineageDocument[];
}

export function lineageOf(
  documents: readonly LineageDocument[],
  current: LineageDocument,
): Lineage {
  const quote =
    current.kind === "invoice" && current.sourceQuoteId && current.sourceQuoteId !== current.id
      ? documents.find((d) => d.id === current.sourceQuoteId && d.kind === "quote") ?? null
      : null;

  const invoices = documents.filter(
    (d) => d.kind === "invoice" && d.id !== current.id && d.sourceQuoteId === current.id,
  );

  return { quote, invoices };
}
