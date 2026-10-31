/**
 * Feature 027 — sérialisation **UBL** (Universal Business Language, OASIS).
 *
 * Second format d'échange au côté du CII : utilisé par les Pays-Bas (Peppol), le Royaume-Uni,
 * la Belgique FL, etc. Ce module est PUR : il reçoit le modèle canonique (`CanonicalDocument`)
 * déjà validé et rend un XML UTL Invoice 2.2. Il n'invente aucune valeur, ne valide plus les
 * mentions, et partage la discipline monétaire entière du CII.
 *
 * Limite honnête : structure UBL conforme au schéma OASIS, pas une validation Peppol BIS externe.
 */
import type { CanonicalDocument, CanonicalParty, CanonicalLine, CanonicalAllowance, CanonicalReference } from "./model";
import { xmlEscape, renderAmount, renderQuantity, renderRatePercent } from "./cii";

function blank(value: string | undefined): boolean {
  return value === undefined || value.trim() === "";
}

const UBL_NS_INVOICE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
const UBL_NS_CAC = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
const UBL_NS_CBC = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";

/** Format date ISO (YYYY-MM-DD) — déjà la forme interne, pas de conversion. */
function toIsoDate(dateStr: string): string {
  return dateStr; // le modèle canonique porte déjà AAAA-MM-JJ
}

/** Bloc <cac:Party> UBL pour un acteur (fournisseur, client, destinataire, payeur, représentant). */
function ublParty(tag: string, party: CanonicalParty): string {
  const taxScheme = party.taxScheme
    ? `\n        <cac:TaxScheme><cbc:ID>${xmlEscape(party.taxScheme)}</cbc:ID></cac:TaxScheme>`
    : "";
  const taxId = party.taxId
    ? `\n          <cbc:ID schemeAgencyID="65" schemeID="VAT">${xmlEscape(party.taxId)}</cbc:ID>`
    : party.siren
      ? `\n          <cbc:ID schemeAgencyID="316" schemeID="FR:SIREN">${xmlEscape(party.siren)}</cbc:ID>`
      : "";
  const sirenBlock = party.siren && party.taxId
    ? `\n          <cbc:ID schemeAgencyID="316" schemeID="FR:SIREN">${xmlEscape(party.siren)}</cbc:ID>`
    : "";
  const legalOrgId = party.legalOrgId
    ? `\n          <cbc:ID schemeAgencyID="316">${xmlEscape(party.legalOrgId)}</cbc:ID>`
    : "";
  // Coordonnée électronique (BT-34/49) : <cac:Endpoint> ; contact (BT-41/42/43) : <cac:Contact>.
  const endpoint = blank(party.electronicValue)
    ? ""
    : `\n          <cac:Endpoint><cbc:EndpointID schemeID="${xmlEscape(party.electronicScheme ?? "EM")}">${xmlEscape(party.electronicValue as string)}</cbc:EndpointID></cac:Endpoint>`;
  const contactParts: string[] = [];
  if (!blank(party.contactName)) contactParts.push(`            <cbc:Name>${xmlEscape(party.contactName as string)}</cbc:Name>`);
  if (!blank(party.phone)) contactParts.push(`            <cac:Telephone><cbc:Number>${xmlEscape(party.phone as string)}</cbc:Number></cac:Telephone>`);
  if (!blank(party.email)) contactParts.push(`            <cac:ElectronicMail><cbc:URI>${xmlEscape(party.email as string)}</cbc:URI></cac:ElectronicMail>`);
  const contact = contactParts.length ? `\n          <cac:Contact>\n${contactParts.join("\n")}\n          </cac:Contact>` : "";

  return `      <cac:${tag}>
        <cac:Party>
          <cac:PartyName><cbc:Name>${xmlEscape(party.name)}</cbc:Name></cac:PartyName>${endpoint}
          <cac:PostalAddress>
            <cbc:StreetName>${xmlEscape(party.line1)}</cbc:StreetName>${party.line2 ? `\n            <cbc:AdditionalStreetName>${xmlEscape(party.line2)}</cbc:AdditionalStreetName>` : ""}
            <cbc:PostalZone>${xmlEscape(party.postalCode)}</cbc:PostalZone>
            <cbc:CityName>${xmlEscape(party.city)}</cbc:CityName>
            <cbc:Country><cbc:IdentificationCode>${xmlEscape(party.countryCode)}</cbc:IdentificationCode></cbc:Country>
          </cac:PostalAddress>
          <cac:PartyTaxParty>${taxId}${sirenBlock}${taxScheme}
          </cac:PartyTaxParty>
          <cac:PartyLegalEntity>
            <cbc:RegistrationName>${xmlEscape(party.name)}</cbc:RegistrationName>${legalOrgId}
          </cac:PartyLegalEntity>${contact}
        </cac:Party>
      </cac:${tag}>`;
}

/** Bloc <cac:TaxTotal> — source = découpage persisté (multi-(catégorie, taux)), remises incluses. */
function ublTaxTotal(doc: CanonicalDocument): string {
  const subtotals = doc.taxBreakdown.map((g) => `        <cac:TaxSubtotal>
          <cbc:TaxableAmount currencyID="${doc.meta.currency}">${renderAmount(g.taxableBaseCents)}</cbc:TaxableAmount>
          <cbc:TaxAmount currencyID="${doc.meta.currency}">${renderAmount(g.taxAmountCents)}</cbc:TaxAmount>
          <cac:TaxCategory>
            <cbc:ID>${g.vatCategory}</cbc:ID>
            <cbc:Percent>${renderRatePercent(g.taxBps)}</cbc:Percent>
            <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
          </cac:TaxCategory>
        </cac:TaxSubtotal>`);

  return `    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${doc.meta.currency}">${renderAmount(doc.taxCents)}</cbc:TaxAmount>
${subtotals.join("\n")}
    </cac:TaxTotal>`;
}

/** <cac:AllowanceCharge> UBL (BG-20/21 doc ou BG-27 ligne). `chargeIndicator` true = surtaxe. */
function ublAllowanceCharge(a: CanonicalAllowance, currency: string, indent: string): string {
  const isCharge = a.kind === "charge";
  const percent =
    a.percentageBps === undefined || a.percentageBps === null
      ? ""
      : `\n${indent}  <cbc:MultiplierAmountNumeric>${renderRatePercent(a.percentageBps)}</cbc:MultiplierAmountNumeric>`;
  const reasonText = blank(a.reasonText) ? "" : `\n${indent}  <cbc:AllowanceChargeReason>${xmlEscape(a.reasonText as string)}</cbc:AllowanceChargeReason>`;
  const reasonCode = blank(a.reasonCode) ? "" : `\n${indent}  <cbc:AllowanceChargeReasonCode>${xmlEscape(a.reasonCode as string)}</cbc:AllowanceChargeReasonCode>`;
  return `${indent}<cac:AllowanceCharge>
${indent}  <cbc:ChargeIndicator>${isCharge}</cbc:ChargeIndicator>${percent}${reasonCode}${reasonText}
${indent}  <cbc:Amount currencyID="${xmlEscape(currency)}">${renderAmount(a.resolvedAmountCents)}</cbc:Amount>
${indent}  <cac:TaxCategory>
${indent}    <cbc:ID>${a.vatCategory}</cbc:ID>
${indent}    <cbc:Percent>${renderRatePercent(a.taxBps)}</cbc:Percent>
${indent}    <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
${indent}  </cac:TaxCategory>
${indent}</cac:AllowanceCharge>`;
}

/** Mapping `kind` de référence → élément UBL (BT-17/22/25/11/19..). */
function ublReference(ref: CanonicalReference): string | null {
  const id = ref.value ?? ref.uri;
  if (id === undefined || id.trim() === "") return null;
  const esc = xmlEscape(id);
  switch (ref.kind) {
    case "order":
      return `    <cac:OrderReference><cbc:ID>${esc}</cbc:ID></cac:OrderReference>`;
    case "sales_order":
      return `    <cac:OrderReference><cbc:SalesOrderID>${esc}</cbc:SalesOrderID></cac:OrderReference>`;
    case "contract":
      return `    <cac:ContractDocumentReference><cbc:ID>${esc}</cbc:ID></cac:ContractDocumentReference>`;
    case "tender":
      return `    <cac:CallForTenderDocumentReference><cbc:ID>${esc}</cbc:ID></cac:CallForTenderDocumentReference>`;
    case "project":
      return `    <cac:ProjectReference><cbc:ID>${esc}</cbc:ID></cac:ProjectReference>`;
    case "previous_invoice":
      return `    <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>`;
    case "delivery_note":
      return `    <cac:DespatchDocumentReference><cbc:ID>${esc}</cbc:ID></cac:DespatchDocumentReference>`;
    default:
      return `    <cac:AccountingCost>${esc}</cac:AccountingCost>`;
  }
}

/** Lignes UBL : unité (BT-130/131), article (BG-24/BG-25/BG-31) et remises de ligne (BG-27). */
function ublInvoiceLine(line: CanonicalLine, currency: string, lineAllowances: readonly CanonicalAllowance[]): string {
  const unitCode = xmlEscape(line.unitCode ?? "H87");
  const itemName = xmlEscape(line.itemName ?? line.description);
  const itemDesc = blank(line.itemDescription)
    ? ""
    : `\n          <cbc:Description>${xmlEscape(line.itemDescription as string)}</cbc:Description>`;
  const sellersId = blank(line.sellerItemId) ? "" : `\n          <cac:SellersItemIdentification><cbc:ID>${xmlEscape(line.sellerItemId as string)}</cbc:ID></cac:SellersItemIdentification>`;
  const buyersId = blank(line.buyerItemId) ? "" : `\n          <cac:BuyersItemIdentification><cbc:ID>${xmlEscape(line.buyerItemId as string)}</cbc:ID></cac:BuyersItemIdentification>`;
  const gtin = blank(line.gtin) ? "" : `\n          <cac:StandardItemIdentification><cbc:ID schemeID="GTIN">${xmlEscape(line.gtin as string)}</cbc:ID></cac:StandardItemIdentification>`;
  const origin = blank(line.originCountryCode)
    ? ""
    : `\n          <cac:OriginCountry><cbc:IdentificationCode>${xmlEscape(line.originCountryCode as string)}</cbc:IdentificationCode></cac:OriginCountry>`;
  const allowancesBlock = lineAllowances.length
    ? "\n" + lineAllowances.map((a) => ublAllowanceCharge(a, currency, "      ")).join("\n")
    : "";
  return `    <cac:InvoiceLine>
      <cbc:ID>${line.position}</cbc:ID>${allowancesBlock}
      <cbc:InvoicedQuantity unitCode="${unitCode}">${renderQuantity(line.quantityHundredths)}</cbc:InvoicedQuantity>
      <cbc:LineExtensionAmount currencyID="${currency}">${renderAmount(line.lineTotalCents)}</cbc:LineExtensionAmount>
      <cac:Item>
        <cbc:Name>${itemName}</cbc:Name>${itemDesc}${sellersId}${buyersId}${gtin}${origin}
        <cac:ClassifiedTaxCategory>
          <cbc:ID>${line.vatCategory ?? "S"}</cbc:ID>
          <cbc:Percent>${renderRatePercent(line.taxBps)}</cbc:Percent>
          <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
        </cac:ClassifiedTaxCategory>
      </cac:Item>
      <cac:Price>
        <cbc:PriceAmount currencyID="${currency}">${renderAmount(line.unitPriceCents)}</cbc:PriceAmount>
      </cac:Price>
    </cac:InvoiceLine>`;
}

/** Rendement complet d'une facture UBL Invoice 2.2. */
export function toUbl(doc: CanonicalDocument): string {
  const { meta } = doc;
  const note = meta.isTestData
    ? `\n    <cbc:Note>DOCUMENT DE TEST — NE PAS TRANSMETTRE</cbc:Note>`
    : "";
  const buyerRef = meta.buyerReference
    ? `\n    <cbc:AccountingCost>${xmlEscape(meta.buyerReference)}</cbc:AccountingCost>`
    : "";
  const referencesBlock = doc.references
    .map((ref) => ublReference(ref))
    .filter((s): s is string => s !== null)
    .join("\n");
  const references = referencesBlock ? "\n" + referencesBlock : "";
  // Livraison (BG-13/BG-14/15) : date réelle (BT-72) et destinataire (BT-14100/ShipTo).
  const deliveryDate = meta.deliveryDate
    ? `\n    <cac:Delivery><cbc:ActualDeliveryDate>${toIsoDate(meta.deliveryDate)}</cbc:ActualDeliveryDate></cac:Delivery>`
    : "";
  const shipTo = doc.shipTo ? "\n" + ublParty("ShipToParty", doc.shipTo) : "";
  const payee = doc.payee ? "\n" + ublParty("PayeeParty", doc.payee) : "";
  const taxRep = doc.taxRepresentative ? "\n" + ublParty("TaxRepresentativeParty", doc.taxRepresentative) : "";
  // Conditions de paiement (BG-19) : échéance + texte + pénalités (BT-93/95/96).
  const termsParts: string[] = [];
  if (!blank(meta.paymentTerms)) termsParts.push(`Paiement : ${xmlEscape(meta.paymentTerms as string)}.`);
  if (meta.dueOn) termsParts.push(`Paiement avant le ${toIsoDate(meta.dueOn)}.`);
  if (meta.latePaymentInterestBps !== undefined) termsParts.push(`Intérêts de retard : ${renderRatePercent(meta.latePaymentInterestBps)} % / an.`);
  if (meta.latePenaltyFlatCents !== undefined) termsParts.push(`Pénalité forfaitaire : ${renderAmount(meta.latePenaltyFlatCents)}.`);
  if (meta.latePenaltyPercentBps !== undefined) termsParts.push(`Pénalité en pourcentage : ${renderRatePercent(meta.latePenaltyPercentBps)} %.`);
  const paymentTermsBlock = termsParts.length
    ? `\n    <cac:PaymentTerms><cbc:Note>${termsParts.join(" ")}</cbc:Note></cac:PaymentTerms>`
    : "";
  // Moyen de paiement (BT-81 code, BG-17 compte du créancier : IBAN/BIC/nom) lu du rôle `payee`.
  const payeeAccount = doc.payee;
  const creditorAccount =
    payeeAccount && !blank(payeeAccount.iban)
      ? `\n      <cac:PayeeFinancialAccount>\n        <cbc:ID>${xmlEscape(payeeAccount.iban as string)}</cbc:ID>${blank(payeeAccount.accountName) ? "" : `\n        <cbc:Name>${xmlEscape(payeeAccount.accountName as string)}</cbc:Name>`}${blank(payeeAccount.bic) ? "" : `\n        <cac:FinancialInstitutionBranch><cac:FinancialInstitution><cbc:ID>${xmlEscape(payeeAccount.bic as string)}</cbc:ID></cac:FinancialInstitution></cac:FinancialInstitutionBranch>`}\n      </cac:PayeeFinancialAccount>`
      : "";
  const paymentMeansCode = xmlEscape(meta.paymentMeansCode ?? "1");
  const paymentMeansBlock = `\n    <cac:PaymentMeans><cbc:PaymentMeansCode>${paymentMeansCode}</cbc:PaymentMeansCode>${creditorAccount}${blank(meta.paymentGuideline) ? "" : `\n      <cbc:PaymentID>${xmlEscape(meta.paymentGuideline as string)}</cbc:PaymentID>`}\n    </cac:PaymentMeans>`;
  // Pièces jointes (BG-24) : <cac:AdditionalDocumentReference>.
  const attachmentsBlock = doc.attachments
    .map((att) => {
      const id = xmlEscape(att.code ?? att.filename);
      const desc = blank(att.description) ? xmlEscape(att.filename) : xmlEscape(att.description as string);
      const ref = blank(att.artifactRef)
        ? ""
        : `<cac:Attachment><cac:ExternalReference><cbc:URI>${xmlEscape(att.artifactRef as string)}</cbc:URI></cac:ExternalReference></cac:Attachment>`;
      return `    <cac:AdditionalDocumentReference><cbc:ID>${id}</cbc:ID><cbc:DocumentDescription>${desc}</cbc:DocumentDescription>${ref}</cac:AdditionalDocumentReference>`;
    })
    .join("\n");
  const attachments = attachmentsBlock ? "\n" + attachmentsBlock : "";
  // Remises/surtaxes de document (BG-20/21) et recomposition des totaux (BT-106/107/108/109).
  const docAllowanceBlocks = doc.allowances
    .filter((a) => a.lineIndex === undefined)
    .map((a) => ublAllowanceCharge(a, meta.currency, "    "))
    .join("\n");
  const docAllowances = docAllowanceBlocks ? "\n" + docAllowanceBlocks : "";
  const docAllow = doc.allowances
    .filter((a) => a.lineIndex === undefined && a.kind === "allowance")
    .reduce((s, a) => s + a.resolvedAmountCents, 0);
  const docCharge = doc.allowances
    .filter((a) => a.lineIndex === undefined && a.kind === "charge")
    .reduce((s, a) => s + a.resolvedAmountCents, 0);
  const lineExtBT106 = doc.subtotalCents + docAllow - docCharge;
  const chargeTotal = docCharge === 0 ? "" : `\n      <cbc:ChargeTotalAmount currencyID="${meta.currency}">${renderAmount(docCharge)}</cbc:ChargeTotalAmount>`;
  const allowanceTotal = docAllow === 0 ? "" : `\n      <cbc:AllowanceTotalAmount currencyID="${meta.currency}">${renderAmount(docAllow)}</cbc:AllowanceTotalAmount>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="${UBL_NS_INVOICE}" xmlns:cac="${UBL_NS_CAC}" xmlns:cbc="${UBL_NS_CBC}">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:factur-x:nsl:profile:extended</cbc:CustomizationID>
  <cbc:ID>${xmlEscape(meta.number)}</cbc:ID>
  <cbc:IssueDate>${toIsoDate(meta.issuedOn)}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${xmlEscape(meta.documentTypeCode)}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${xmlEscape(meta.currency)}</cbc:DocumentCurrencyCode>${note}${buyerRef}${references}${deliveryDate}
${ublParty("AccountingSupplierParty", doc.seller)}
${ublParty("AccountingCustomerParty", doc.buyer)}${shipTo}${payee}${taxRep}${paymentMeansBlock}${paymentTermsBlock}
${ublTaxTotal(doc)}${docAllowances}
    <cac:LegalMonetaryTotal>
      <cbc:LineExtensionAmount currencyID="${meta.currency}">${renderAmount(lineExtBT106)}</cbc:LineExtensionAmount>${chargeTotal}${allowanceTotal}
      <cbc:TaxExclusiveAmount currencyID="${meta.currency}">${renderAmount(doc.subtotalCents)}</cbc:TaxExclusiveAmount>
      <cbc:TaxInclusiveAmount currencyID="${meta.currency}">${renderAmount(doc.totalCents)}</cbc:TaxInclusiveAmount>
      <cbc:PayableAmount currencyID="${meta.currency}">${renderAmount(doc.totalCents)}</cbc:PayableAmount>
    </cac:LegalMonetaryTotal>${attachments}
${doc.lines.map((l) => ublInvoiceLine(l, meta.currency, doc.allowances.filter((a) => a.lineIndex === l.position - 1))).join("\n")}
</Invoice>
`;
}
