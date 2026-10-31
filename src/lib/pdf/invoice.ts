/**
 * Feature 027 — rendu **PDF lisible** d'un document canonique EN 16931 (module avec I/O maîtrisée).
 *
 * Ce module transforme le modèle canonique DÉJÀ validé (`toCanonical`) en une page A4 facturable.
 * Il n'invente aucune valeur et ne revalide rien : si le modèle arrive, c'est que la garde des
 * mentions est passée. La discipline monétaire entière vient des helpers partagés du CII
 * (`renderAmount`, `renderQuantity`, `renderRatePercent`) — un seul calcul, deux rendus qui ne
 * peuvent pas se contredire.
 *
 * Limite honnête : ici on produit un **PDF visible**. La couche PDF/A-3 (embarquement du XML,
 * métadonnées XMP, `/AF`, OutputIntent) est traitée dans `pdfa3.ts`, et le contrôle reste
 * STRUCTUREL — la conformité PDF/A-3 n'est pas certifiée faute de validateur sur la machine.
 *
 * La police est embarquée (`FontFile2`) via `@pdf-lib/fontkit` + subset, depuis `assets/fonts/`
 * (Geist, OFL 1.1) — plus aucune dépendance à un chemin interne de `next`.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PageSizes, rgb } from "@pdfme/pdf-lib";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { CanonicalDocument } from "@/lib/en16931/model";
import { renderAmount, renderQuantity, renderRatePercent } from "@/lib/en16931/cii";

/** Chemin de la police embarquée, relative à la racine du dépôt. */
export const FONT_PATH = "assets/fonts/Geist-Regular.ttf";

/** Refus typé : sans police, pas de glyphes, pas de `€` — on nomme le manque, on n'invente rien. */
export class PdfFontMissingError extends Error {
  readonly reason = "pdfa3_font_missing";
  constructor(path: string = FONT_PATH) {
    super(`pdfa3_font_missing: police absente ou vide (${path})`);
    this.name = "PdfFontMissingError";
  }
}

/**
 * Lit les octets de la police depuis `assets/fonts/`. Lève `PdfFontMissingError` (nommé) si le
 * fichier est absent ou vide — jamais de repli silencieux sur une police standard qui n'a pas le
 * glyphe `€` garanti ni la licence embarquée.
 */
export function loadGeistFont(baseDir: string = process.cwd()): Uint8Array {
  const abs = resolve(baseDir, FONT_PATH);
  let bytes: Buffer;
  try {
    bytes = readFileSync(abs);
  } catch {
    throw new PdfFontMissingError(abs);
  }
  if (bytes.length === 0) throw new PdfFontMissingError(abs);
  return new Uint8Array(bytes);
}

/**
 * Construit les **lignes de texte** lisibles du document (module pur, testable sans PDF).
 * C'est la source unique du contenu visuel : le rendu n'ajoute rien, il dispose. On peut donc
 * prouver la présence du `€`, des montants et de la mention « DOCUMENT DE TEST » sans extracteur
 * de texte, et le PDF se contente de dessiner ces mêmes lignes.
 */
export function invoiceTextRows(doc: CanonicalDocument): string[] {
  const { meta } = doc;
  const cur = meta.currency === "EUR" ? "€" : meta.currency;
  const rows: string[] = [];

  rows.push(meta.kind === "invoice" ? "FACTURE" : "DEVIS");
  rows.push(`N° ${meta.number}`);
  if (meta.isTestData) rows.push("DOCUMENT DE TEST — NE PAS TRANSMETTRE");
  rows.push(`Date : ${meta.issuedOn}`);
  if (meta.dueOn) rows.push(`Échéance : ${meta.dueOn}`);
  rows.push(`Devise : ${meta.currency}`);
  if (meta.buyerReference) rows.push(`Référence acheteur : ${meta.buyerReference}`);
  rows.push("");

  // Références document (BG-13..24 : commande, contrat, projet, appel d'offres…) — relu, jamais deviné.
  const refs = doc.references.filter((r) => (r.value ?? r.uri) !== undefined);
  if (refs.length > 0) {
    rows.push("Références");
    for (const r of refs) rows.push(`- ${REFERENCE_LABELS[r.kind] ?? r.kind} : ${r.value ?? ""}${r.uri ? ` (${r.uri})` : ""}`);
    rows.push("");
  }

  rows.push("Fournisseur");
  pushParty(rows, doc.seller);

  rows.push("Client");
  pushParty(rows, doc.buyer);

  // Destinataire (BG-14) — seulement s'il a été gelé (adresse de livraison distincte).
  if (doc.shipTo) {
    rows.push("Livraison (destinataire)");
    pushParty(rows, doc.shipTo);
  }

  // Représentant fiscal (BG-11) — partie complète s'il est présent.
  if (doc.taxRepresentative) {
    rows.push("Représentant fiscal");
    pushParty(rows, doc.taxRepresentative);
  }

  // Livraison : date (BT-72) et/ou période (BT-73/74).
  if (meta.deliveryDate || meta.deliveryPeriodStart || meta.deliveryPeriodEnd) {
    if (meta.deliveryDate) rows.push(`Date de livraison : ${meta.deliveryDate}`);
    if (meta.deliveryPeriodStart && meta.deliveryPeriodEnd) {
      rows.push(`Période de livraison : ${meta.deliveryPeriodStart} au ${meta.deliveryPeriodEnd}`);
    } else if (meta.deliveryPeriodStart) {
      rows.push(`Début de période de livraison : ${meta.deliveryPeriodStart}`);
    } else if (meta.deliveryPeriodEnd) {
      rows.push(`Fin de période de livraison : ${meta.deliveryPeriodEnd}`);
    }
    rows.push("");
  }

  rows.push("Détail");
  for (const line of doc.lines) {
    rows.push(
      `${line.position}. ${line.description} — ${renderQuantity(line.quantityHundredths)}${line.unitCode ? ` ${line.unitCode}` : ""} × ` +
        `${renderAmount(line.unitPriceCents)} ${cur} @ ${renderRatePercent(line.taxBps)} %` +
        ` = ${renderAmount(line.netLineTotalCents)} ${cur}`,
    );
    // Nom article / ids / GTIN / origine : facultatifs, rendus seulement s'ils existent.
    const itemBits: string[] = [];
    if (line.itemName && line.itemName !== line.description) itemBits.push(`article « ${line.itemName} »`);
    if (line.sellerItemId) itemBits.push(`réf. vendeur ${line.sellerItemId}`);
    if (line.buyerItemId) itemBits.push(`réf. acheteur ${line.buyerItemId}`);
    if (line.gtin) itemBits.push(`GTIN ${line.gtin}`);
    if (line.originCountryCode) itemBits.push(`origine ${line.originCountryCode}`);
    if (itemBits.length > 0) rows.push(`   ${itemBits.join(" · ")}`);
  }
  rows.push("");

  // Remises / surtaxes (BG-20/21/27) — montant résolu PAR LE SERVEUR, rendu tel quel.
  const docAllowances = doc.allowances.filter((a) => a.lineIndex === undefined);
  const lineAllowances = doc.allowances.filter((a) => a.lineIndex !== undefined);
  for (const a of lineAllowances) {
    rows.push(`Ligne ${(a.lineIndex ?? 0) + 1} — ${a.kind === "allowance" ? "remise" : "surtaxe"} ${allowanceLabel(a, cur)}`);
  }
  rows.push(`Total HT : ${renderAmount(doc.subtotalCents)} ${cur}`);
  for (const a of docAllowances) {
    rows.push(`${a.kind === "allowance" ? "Remise" : "Surtaxe"} document : ${allowanceLabel(a, cur)}`);
  }

  // Découpage TVA par (catégorie, taux) (BG-23) — LA source des `ApplicableTradeTax`, recalculée serveur.
  if (doc.taxBreakdown.length > 0) {
    rows.push("Détail TVA");
    for (const b of doc.taxBreakdown) {
      rows.push(
        `- ${renderRatePercent(b.taxBps)} % (${b.vatCategory}) : base ${renderAmount(b.taxableBaseCents)} ${cur}, ` +
          `TVA ${renderAmount(b.taxAmountCents)} ${cur}`,
      );
    }
  }
  rows.push(`TVA : ${renderAmount(doc.taxCents)} ${cur}`);
  rows.push(`Total TTC : ${renderAmount(doc.totalCents)} ${cur}`);
  rows.push("");

  // Conditions de paiement, escompte/pénalités, référence (BG-18/19/20) — faits déclarés, jamais inventés.
  const conditions: string[] = [];
  if (meta.paymentTerms) conditions.push(`Conditions de paiement : ${meta.paymentTerms}`);
  if (meta.paymentGuideline) conditions.push(`Référence à rappeler : ${meta.paymentGuideline}`);
  if (meta.latePaymentInterestBps !== undefined) conditions.push(`Intérêt de retard : ${renderRatePercent(meta.latePaymentInterestBps)} %`);
  if (meta.latePenaltyFlatCents !== undefined) conditions.push(`Pénalité forfaitaire : ${renderAmount(meta.latePenaltyFlatCents)} ${cur}`);
  if (meta.latePenaltyPercentBps !== undefined) conditions.push(`Pénalité proportionnelle : ${renderRatePercent(meta.latePenaltyPercentBps)} %`);
  if (conditions.length > 0) {
    rows.push(...conditions);
    rows.push("");
  }

  // Bénéficiaire / compte (BG-17) — IBAN/BIC gelés depuis le profil, lus en base.
  if (doc.payee && (doc.payee.iban || doc.payee.accountName)) {
    rows.push("Compte à créditer");
    if (doc.payee.accountName) rows.push(`Titulaire : ${doc.payee.accountName}`);
    if (doc.payee.iban) rows.push(`IBAN : ${doc.payee.iban}`);
    if (doc.payee.bic) rows.push(`BIC : ${doc.payee.bic}`);
    rows.push("");
  }

  // Pièces jointes (BG-24) — le descripteur seulement ; le binaire reste dans les artefacts.
  if (doc.attachments.length > 0) {
    rows.push("Pièces jointes");
    for (const att of doc.attachments) rows.push(`- ${att.filename}${att.description ? ` : ${att.description}` : ""}`);
  }

  return rows;
}

/** Libellés lisibles des types de référence (les mêmes termes que l'écran, sans dépendre du client). */
const REFERENCE_LABELS: Record<string, string> = {
  order: "Commande",
  order_response: "Accusé de commande",
  contract: "Contrat",
  sales_order: "Commande interne",
  project: "Projet",
  tender: "Appel d'offres",
  accounting_reference: "Référence comptable",
  delivery_note: "Bon de livraison",
  receipt: "Bon de réception",
  previous_invoice: "Facture antérieure",
};

/** Rend une partie (nom, adresse, identifiants, contact, adresse électronique) — seulement ce qui existe. */
function pushParty(rows: string[], p: CanonicalDocument["seller"]): void {
  rows.push(p.name);
  if (p.line1) rows.push(p.line1);
  if (p.line2) rows.push(p.line2);
  if (p.postalCode || p.city) rows.push(`${p.postalCode} ${p.city} ${p.countryCode}`.trim());
  if (p.taxId) rows.push(`TVA : ${p.taxId}`);
  else if (p.siren) rows.push(`SIREN : ${p.siren}`);
  if (p.contactName) rows.push(`Contact : ${p.contactName}${p.phone ? ` · ${p.phone}` : ""}${p.email ? ` · ${p.email}` : ""}`);
  else if (p.email) rows.push(`Courriel : ${p.email}`);
  if (p.electronicValue) rows.push(`Adresse électronique : ${p.electronicScheme ? `${p.electronicScheme} ` : ""}${p.electronicValue}`);
  rows.push("");
}

/** Résumé lisible d'une remise/surtaxe : montant en tiers résolu, et sa base si pourcentage. */
function allowanceLabel(a: CanonicalDocument["allowances"][number], cur: string): string {
  const amount = `${renderAmount(a.resolvedAmountCents)} ${cur}`;
  if (a.percentageBps !== undefined) {
    const reason = a.reasonText ? ` (${a.reasonText})` : "";
    return `${renderRatePercent(a.percentageBps)} % → ${amount}${reason}`;
  }
  const reason = a.reasonText ? ` (${a.reasonText})` : "";
  return amount + reason;
}

/** Dessine les lignes sur une page A4, en découpant proprement si elles débordent. */
async function drawRows(pdf: PDFDocument, fontBytes: Uint8Array, rows: string[]): Promise<void> {
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const [, h] = PageSizes.A4;
  const margin = 48;
  const lineHeight = 16;
  const top = h - margin;
  let y = top;

  let page = pdf.addPage(PageSizes.A4);
  for (const row of rows) {
    if (y < margin) {
      // saut de page : pdf-lib n'a pas de « page courante » implicite, on en ajoute une nouvelle.
      page = pdf.addPage(PageSizes.A4);
      y = top;
    }
    const isHeading = row === "FACTURE" || row === "DEVIS";
    if (row.length > 0) {
      page.drawText(row, {
        x: margin,
        y,
        size: isHeading ? 18 : 11,
        font,
        color: rgb(0.1, 0.1, 0.12),
      });
    }
    y -= lineHeight;
  }
}

/**
 * Rend un **PDF lisible** (A4) du document canonique. Retourne les octets du fichier.
 * Échoue en nommant le manque si la police est absente (`pdfa3_font_missing`) — le `€` et les
 * accents ne sont pas garantis sans la police embarquée et sous-ensemblée.
 */
export async function renderInvoicePdf(doc: CanonicalDocument, fontBytes: Uint8Array): Promise<Uint8Array> {
  if (!fontBytes || fontBytes.length === 0) throw new PdfFontMissingError();
  const pdf = await PDFDocument.create(); // create() est async dans @pdfme/pdf-lib
  pdf.registerFontkit(fontkit);
  const rows = invoiceTextRows(doc);
  await drawRows(pdf, fontBytes, rows);
  pdf.setTitle(`Facture ${doc.meta.number}${doc.meta.isTestData ? " [TEST]" : ""}`);
  pdf.setProducer("Kelyos — module facturation EN 16931");
  // useObjectStreams:false garde les objets top-level lisibles : c'est ce qui permet le contrôle
  // structurel (FontFile2, /Metadata, /AF) par `inspect.ts` sans décompresser une xref stream.
  return pdf.save({ useObjectStreams: false });
}
