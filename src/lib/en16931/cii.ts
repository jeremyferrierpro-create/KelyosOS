/**
 * Feature 027 — sérialisation **CII** (Cross Industry Invoice, UN/CEFACT D16B / Factur-X).
 *
 * Le CII est le format d'échange retenu en priorité (plan §3, étape 12). Ce module est PUR :
 * il reçoit le modèle canonique déjà validé par `model.ts` et rend un XML. Il ne valide plus
 * les mentions — c'est déjà fait — et n'invente AUCUNE valeur : tout ce qui sort d'ici est entré
 * dans le canonique. La monnaie passe des **centimes entiers** du dépôt aux **décimales** de la
 * norme (`renderAmount`), avec la conversion inverse exactement symétrique (test 13 relit et
 * compare, sans tolérance).
 *
 * Limite honnête, identique à celle du plan : ceci est une **structure** CII, pas une validation
 * par un validateur Factur-X externe. Le schéma et les éléments obligatoires sont produits ; la
 * conformité sémantique complète (toutes les règles BR) reste du ressort d'un profil validé.
 */
import type { CanonicalDocument, CanonicalParty, CanonicalAllowance } from "./model";

/** Échappement XML : aucun texte libre de l'opérateur ne peut casser le document ni injecter. */
export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Centimes entiers → chaîne décimale à 2 places (la monnaie de la norme). Pas de flottant. */
export function renderAmount(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const units = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  return `${sign}${units}.${frac}`;
}

/** Centièmes de quantité → décimales, zéros superflus retirés (`150` → `1.5`). */
export function renderQuantity(hundredths: number): string {
  const units = Math.floor(hundredths / 100);
  const frac = hundredths % 100;
  if (frac === 0) return String(units);
  return `${units}.${String(frac).padStart(2, "0").replace(/0+$/, "")}`;
}

/**
 * Points de base → pourcentage de la norme, sans virgule flottante :
 * `2000` → `20`, `550` → `5.5`, `0` → `0`.
 */
export function renderRatePercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, "0").replace(/0+$/, "")}`;
}

/** `AAAA-MM-JJ` → `AAAAMMJJ` (format 102 des dates UN/CEFACT). */
function toCiiDate(iso: string): string {
  return iso.replace(/-/g, "");
}

function addressBlock(party: CanonicalParty): string {
  const line2 = blank(party.line2) ? "" : `\n          <ram:LineTwo>${xmlEscape(party.line2 as string)}</ram:LineTwo>`;
  return `          <ram:PostalTradeAddress>
            <ram:PostcodeCode>${xmlEscape(party.postalCode)}</ram:PostcodeCode>
            <ram:LineOne>${xmlEscape(party.line1)}</ram:LineOne>${line2}
            <ram:CityName>${xmlEscape(party.city)}</ram:CityName>
            <ram:CountryID>${xmlEscape(party.countryCode)}</ram:CountryID>
          </ram:PostalTradeAddress>`;
}

function taxIdBlock(party: CanonicalParty): string {
  const out: string[] = [];
  if (!blank(party.taxId)) {
    out.push(
      `          <ram:SpecifiedTaxRegistration>\n            <ram:ID schemeID="${xmlEscape(party.taxScheme ?? "VAT")}">${xmlEscape(party.taxId as string)}</ram:ID>\n          </ram:SpecifiedTaxRegistration>`,
    );
  }
  if (!blank(party.siren)) {
    out.push(
      `          <ram:SpecifiedLegalOrganization>\n            <ram:ID schemeID="FC">${xmlEscape(party.siren as string)}</ram:ID>\n          </ram:SpecifiedLegalOrganization>`,
    );
  }
  return out.join("\n");
}

/** Coordonnée électronique (BT-34 schéma + BT-49 valeur) et contact (BG-5 : BT-41/42/43), si fournis. */
function partyElectronicBlock(party: CanonicalParty): string {
  if (blank(party.electronicValue)) return "";
  return `\n          <ram:URIUniversalCommunication>\n            <ram:URIID schemeID="${xmlEscape(party.electronicScheme ?? "EM")}">${xmlEscape(party.electronicValue as string)}</ram:URIID>\n          </ram:URIUniversalCommunication>`;
}

function partyContactBlock(party: CanonicalParty): string {
  if (blank(party.contactName) && blank(party.phone) && blank(party.email)) return "";
  const parts: string[] = [];
  if (!blank(party.contactName)) parts.push(`            <ram:PersonName>${xmlEscape(party.contactName as string)}</ram:PersonName>`);
  if (!blank(party.phone)) parts.push(`            <ram:DepartmentName/>\n            <ram:DirectTelephoneUniversalCommunication>\n              <ram:CompleteNumber>${xmlEscape(party.phone as string)}</ram:CompleteNumber>\n            </ram:DirectTelephoneUniversalCommunication>`);
  if (!blank(party.email)) parts.push(`            <ram:EmailURIUniversalCommunication>\n              <ram:URIID>${xmlEscape(party.email as string)}</ram:URIID>\n            </ram:EmailURIUniversalCommunication>`);
  return `\n          <ram:SpecifiedTradeContact>\n${parts.join("\n")}\n          </ram:SpecifiedTradeContact>`;
}

function partyBlock(tag: string, party: CanonicalParty): string {
  const tax = taxIdBlock(party);
  const electronic = partyElectronicBlock(party);
  const contact = partyContactBlock(party);
  return `        <ram:${tag}>
          <ram:Name>${xmlEscape(party.name)}</ram:Name>
${addressBlock(party)}${electronic}${tax ? "\n" + tax : ""}${contact}
        </ram:${tag}>`;
}

/**
 * TVA d'en-tête par (catégorie, taux) — BG-23 / BT-110..BT-117. La SOURCE est le découpage
 * PERSISTÉ (`doc.taxBreakdown`), recalculé serveur : il intègre déjà les remises/surtaxes,
 * contrairement à une agrégation brute des lignes. Chaque base (BT-116) et montant (BT-117) sort
 * d'ici, jamais d'un total déclaré par le client.
 */
function headerTaxBlocks(doc: CanonicalDocument): string {
  return doc.taxBreakdown
    .map(
      (g) => `        <ram:ApplicableTradeTax>
          <ram:CalculatedAmount>${renderAmount(g.taxAmountCents)}</ram:CalculatedAmount>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:BasisAmount>${renderAmount(g.taxableBaseCents)}</ram:BasisAmount>
          <ram:CategoryCode>${g.vatCategory}</ram:CategoryCode>
          <ram:RateApplicablePercent>${renderRatePercent(g.taxBps)}</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>`,
    )
    .join("\n");
}

/** Bloc BG-20/21 (document) ou BG-27 (ligne) : une remise ou une surtaxe, montant TOUJOURS résolu. */
function allowanceChargeBlock(a: CanonicalAllowance, indent: string): string {
  const isCharge = a.kind === "charge";
  const reasonCode = blank(a.reasonCode) ? "" : `\n${indent}  <ram:ReasonCode>${xmlEscape(a.reasonCode as string)}</ram:ReasonCode>`;
  const reasonText = blank(a.reasonText) ? "" : `\n${indent}  <ram:Reason>${xmlEscape(a.reasonText as string)}</ram:Reason>`;
  const percent =
    a.percentageBps === undefined || a.percentageBps === null
      ? ""
      : `\n${indent}  <ram:CalculationPercent>${renderRatePercent(a.percentageBps)}</ram:CalculationPercent>\n${indent}  <ram:BasisAmount>${renderAmount(a.basisAmountCents)}</ram:BasisAmount>`;
  return `${indent}<ram:ApplicableTradeAllowanceCharge>
${indent}  <ram:ChargeIndicator><udt:Indicator>${isCharge}</udt:Indicator></ram:ChargeIndicator>${percent}
${indent}  <ram:ActualAmount>${renderAmount(a.resolvedAmountCents)}</ram:ActualAmount>${reasonCode}${reasonText}
${indent}  <ram:CategoryTradeTax>
${indent}    <ram:TypeCode>VAT</ram:TypeCode>
${indent}    <ram:CategoryCode>${a.vatCategory}</ram:CategoryCode>
${indent}    <ram:RateApplicablePercent>${renderRatePercent(a.taxBps)}</ram:RateApplicablePercent>
${indent}  </ram:CategoryTradeTax>
${indent}</ram:ApplicableTradeAllowanceCharge>`;
}

/** Remises/surtaxes de DOCUMENT (BG-20/21) : celles qui n'ont pas de `lineIndex`. */
function documentAllowances(doc: CanonicalDocument): string {
  return doc.allowances
    .filter((a) => a.lineIndex === undefined)
    .map((a) => allowanceChargeBlock(a, "      "))
    .join("\n");
}

/** Les références documentaires (BT-17/22/25/11..) : chaque `kind` a son élément CII propre. */
function referenceElement(ref: { kind: string; value?: string; uri?: string }): string | null {
  const id = ref.value ?? ref.uri;
  if (id === undefined || id.trim() === "") return null;
  const esc = xmlEscape(id);
  switch (ref.kind) {
    case "order":
      return `        <ram:BuyerOrderReferencedDocument>\n          <ram:IssuerAssignedID>${esc}</ram:IssuerAssignedID>\n        </ram:BuyerOrderReferencedDocument>`;
    case "sales_order":
      return `        <ram:SellerOrderReferencedDocument>\n          <ram:IssuerAssignedID>${esc}</ram:IssuerAssignedID>\n        </ram:SellerOrderReferencedDocument>`;
    case "contract":
    case "tender":
      return `        <ram:ContractReferencedDocument>\n          <ram:IssuerAssignedID>${esc}</ram:IssuerAssignedID>\n        </ram:ContractReferencedDocument>`;
    case "project":
      return `        <ram:ProjectReferencedDocument>\n          <ram:IssuerAssignedID>${esc}</ram:IssuerAssignedID>\n        </ram:ProjectReferencedDocument>`;
    case "delivery_note":
      return `        <ram:DeliveryNoteReferencedDocument>\n          <ram:IssuerAssignedID>${esc}</ram:IssuerAssignedID>\n        </ram:DeliveryNoteReferencedDocument>`;
    case "previous_invoice":
      return `        <ram:BillingReference>\n          <ram:InvoiceReferencedDocument>\n            <ram:IssuerAssignedID>${esc}</ram:IssuerAssignedID>\n          </ram:InvoiceReferencedDocument>\n        </ram:BillingReference>`;
    default:
      // order_response / receipt / accounting_reference : référence acheteur (BT-19). 
      return `        <ram:BuyerAccountingReference>\n          <ram:ID>${esc}</ram:ID>\n        </ram:BuyerAccountingReference>`;
  }
}

/** Bloc de livraison (BG-13) : date réelle (BT-72) ou période (BT-73/74). Émis seulement si fourni. */
function deliveryBlock(doc: CanonicalDocument): string {
  const { meta } = doc;
  if (meta.deliveryDate === undefined && meta.deliveryPeriodStart === undefined) return "";
  const event =
    meta.deliveryDate !== undefined
      ? `\n      <ram:ActualDeliverySupplyChainEvent>\n        <ram:OccurrenceDateTime><udt:DateTimeString format="102">${toCiiDate(meta.deliveryDate)}</udt:DateTimeString></ram:OccurrenceDateTime>\n      </ram:ActualDeliverySupplyChainEvent>`
      : "";
  const period =
    meta.deliveryPeriodStart !== undefined && meta.deliveryPeriodEnd !== undefined
      ? `\n      <ram:DeliveryRelatedProductOccurrence>\n        <ram:DateTimePeriod>\n          <ram:StartDateTime><udt:DateTimeString format="102">${toCiiDate(meta.deliveryPeriodStart)}</udt:DateTimeString></ram:StartDateTime>\n          <ram:EndDateTime><udt:DateTimeString format="102">${toCiiDate(meta.deliveryPeriodEnd)}</udt:DateTimeString></ram:EndDateTime>\n        </ram:DateTimePeriod>\n      </ram:DeliveryRelatedProductOccurrence>`
      : "";
  return `    <ram:ApplicableHeaderTradeDelivery>${event}${period}
    </ram:ApplicableHeaderTradeDelivery>`;
}

/** Compte du créancier (BG-17 : BT-81 IBAN, BT-85 nom, BT-86 BIC), lu du rôle `payee` gelé. */
function payeeCreditorBlock(account: CanonicalParty): string {
  if (blank(account.iban)) return "";
  const name = blank(account.accountName)
    ? ""
    : `\n            <ram:AccountName>${xmlEscape(account.accountName as string)}</ram:AccountName>`;
  const head = `\n          <ram:PayeePartyCreditorFinancialAccount>\n            <ram:IBANID>${xmlEscape(account.iban as string)}</ram:IBANID>${name}\n          </ram:PayeePartyCreditorFinancialAccount>`;
  if (blank(account.bic)) return head;
  return `${head}\n          <ram:PayeeSpecifiedCreditorFinancialInstitution>\n            <ram:BICID>${xmlEscape(account.bic as string)}</ram:BICID>\n          </ram:PayeeSpecifiedCreditorFinancialInstitution>`;
}

/** Lignes CII : article (BT-153..186), unité (BT-130/131) et remises de ligne (BG-27). */
function productBlock(l: CanonicalDocument["lines"][number]): string {
  const name = l.itemName ?? l.description;
  const desc = blank(l.itemDescription) ? "" : `\n          <ram:Description>${xmlEscape(l.itemDescription as string)}</ram:Description>`;
  const gtin = blank(l.gtin) ? "" : `\n          <ram:GlobalLineIdentification>${xmlEscape(l.gtin as string)}</ram:GlobalLineIdentification>`;
  const sellerId = blank(l.sellerItemId) ? "" : `\n          <ram:SellerAssignedID>${xmlEscape(l.sellerItemId as string)}</ram:SellerAssignedID>`;
  const buyerId = blank(l.buyerItemId) ? "" : `\n          <ram:BuyerAssignedID>${xmlEscape(l.buyerItemId as string)}</ram:BuyerAssignedID>`;
  const origin = blank(l.originCountryCode)
    ? ""
    : `\n          <ram:OriginTradeCountry>\n            <ram:ID>${xmlEscape(l.originCountryCode as string)}</ram:ID>\n          </ram:OriginTradeCountry>`;
  return `        <ram:SpecifiedTradeProduct>${desc}${gtin}${sellerId}${buyerId}
          <ram:Name>${xmlEscape(name)}</ram:Name>${origin}
        </ram:SpecifiedTradeProduct>`;
}

function lineItems(doc: CanonicalDocument): string {
  return doc.lines
    .map((l) => {
      const unitCode = xmlEscape(l.unitCode ?? "H87");
      const lineAllowances = doc.allowances
        .filter((a) => a.lineIndex === l.position - 1)
        .map((a) => allowanceChargeBlock(a, "          "))
        .join("\n");
      const allowanceSection = lineAllowances ? "\n" + lineAllowances : "";
      const lineNote = blank(l.note) ? "" : `\n          <ram:LineNote>${xmlEscape(l.note as string)}</ram:LineNote>`;
      return `      <ram:SupplyChainTradeLineItem>
        <ram:AssociatedDocumentLineDocument>
          <ram:LineID>${l.position}</ram:LineID>${lineNote}
        </ram:AssociatedDocumentLineDocument>
${productBlock(l)}
        <ram:SpecifiedLineTradeAgreement>
          <ram:NetPriceProductTradePrice>
            <ram:ChargeAmount>${renderAmount(l.unitPriceCents)}</ram:ChargeAmount>
            <ram:BasisQuantity unitCode="${unitCode}">${renderQuantity(l.quantityHundredths)}</ram:BasisQuantity>
          </ram:NetPriceProductTradePrice>
        </ram:SpecifiedLineTradeAgreement>
        <ram:SpecifiedLineTradeSettlement>
          <ram:ApplicableTradeTax>
            <ram:TypeCode>VAT</ram:TypeCode>
            <ram:CategoryCode>${l.vatCategory}</ram:CategoryCode>
            <ram:RateApplicablePercent>${renderRatePercent(l.taxBps)}</ram:RateApplicablePercent>
          </ram:ApplicableTradeTax>${allowanceSection}
          <ram:BasisQuantity unitCode="${unitCode}">${renderQuantity(l.quantityHundredths)}</ram:BasisQuantity>
          <ram:SpecifiedTradeSettlementLineMonetaryTotal>
            <ram:LineTotalAmount>${renderAmount(l.lineTotalCents)}</ram:LineTotalAmount>
          </ram:SpecifiedTradeSettlementLineMonetaryTotal>
        </ram:SpecifiedLineTradeSettlement>
      </ram:SupplyChainTradeLineItem>`;
    })
    .join("\n");
}

/** Le bloc CII complet. Un document de test porte la mention, y compris dans le XML. */
export function toCii(doc: CanonicalDocument): string {
  const { meta } = doc;
  const testNote = meta.isTestData
    ? `\n      <ram:IncludedNote>\n        <ram:Content>DOCUMENT DE TEST — NE PAS TRANSMETTRE</ram:Content>\n      </ram:IncludedNote>`
    : "";
  const buyerRef = blank(meta.buyerReference) ? "" : `\n        <ram:BuyerReference>${xmlEscape(meta.buyerReference as string)}</ram:BuyerReference>`;
  const references = doc.references
    .map((ref) => referenceElement(ref))
    .filter((s): s is string => s !== null)
    .join("\n");
  const referencesBlock = references ? "\n" + references : "";
  const shipTo = doc.shipTo ? "\n" + partyBlock("ShipToTradeParty", doc.shipTo) : "";
  // Conditions de paiement (BG-19/BG-18) : échéance ET texte, réunis dans un seul bloc.
  const termsNote = blank(meta.paymentTerms) ? "" : `\n          <ram:Description>${xmlEscape(meta.paymentTerms as string)}</ram:Description>`;
  const paymentTermsBlock =
    blank(meta.dueOn) && termsNote === ""
      ? ""
      : `\n        <ram:ApplicableTradePaymentTerms>${termsNote}${blank(meta.dueOn) ? "" : `\n          <ram:DueDateDateTime><udt:DateTimeString format="102">${toCiiDate(meta.dueOn as string)}</udt:DateTimeString></ram:DueDateDateTime>`}\n        </ram:ApplicableTradePaymentTerms>`;
  const paymentReference = blank(meta.paymentGuideline)
    ? ""
    : `\n      <ram:PaymentReference>${xmlEscape(meta.paymentGuideline as string)}</ram:PaymentReference>`;
  // Moyens de paiement + compte du créancier (BG-17 : BT-81..85) lus du rôle `payee` gelé.
  const creditor = doc.payee ? payeeCreditorBlock(doc.payee) : "";
  const paymentMeans =
    blank(meta.paymentMeansCode) && creditor === ""
      ? ""
      : `\n        <ram:SpecifiedTradeSettlementPaymentMeans>${blank(meta.paymentMeansCode) ? "" : `\n          <ram:TypeCode>${xmlEscape(meta.paymentMeansCode as string)}</ram:TypeCode>`}${creditor}\n        </ram:SpecifiedTradeSettlementPaymentMeans>`;
  const payee = doc.payee ? "\n" + partyBlock("PayeeTradeParty", doc.payee) : "";
  const taxRep = doc.taxRepresentative ? "\n" + partyBlock("TaxRepresentativeTradeParty", doc.taxRepresentative) : "";
  // Remises/surtaxes de document (BG-20/21) et agrégats monétaires recomposés (BT-106/107/108/109).
  const docAllowancesBlock = documentAllowances(doc);
  const allowancesSection = docAllowancesBlock ? "\n" + docAllowancesBlock : "";
  const docAllow = doc.allowances
    .filter((a) => a.lineIndex === undefined && a.kind === "allowance")
    .reduce((s, a) => s + a.resolvedAmountCents, 0);
  const docCharge = doc.allowances
    .filter((a) => a.lineIndex === undefined && a.kind === "charge")
    .reduce((s, a) => s + a.resolvedAmountCents, 0);
  const lineTotalBT106 = doc.subtotalCents + docAllow - docCharge;
  const chargeTotal = docCharge === 0 ? "" : `\n        <ram:ChargeTotalAmount>${renderAmount(docCharge)}</ram:ChargeTotalAmount>`;
  const allowanceTotal = docAllow === 0 ? "" : `\n        <ram:AllowanceTotalAmount>${renderAmount(docAllow)}</ram:AllowanceTotalAmount>`;
  const delivery = deliveryBlock(doc);
  const deliverySection = delivery ? "\n" + delivery : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017#compliant#urn:factur-x:nsl:profile:extended</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${xmlEscape(meta.number)}</ram:ID>
    <ram:TypeCode>${xmlEscape(meta.documentTypeCode)}</ram:TypeCode>
    <ram:IssueDateTime><udt:DateTimeString format="102">${toCiiDate(meta.issuedOn)}</udt:DateTimeString></ram:IssueDateTime>${testNote}
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTradeTransaction>
    <ram:ApplicableHeaderTradeAgreement>${buyerRef}
${partyBlock("SellerTradeParty", doc.seller)}
${partyBlock("BuyerTradeParty", doc.buyer)}${shipTo}${referencesBlock}
    </ram:ApplicableHeaderTradeAgreement>${deliverySection}
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${xmlEscape(meta.currency)}</ram:InvoiceCurrencyCode>${paymentReference}${paymentMeans}${paymentTermsBlock}${payee}${taxRep}
${headerTaxBlocks(doc)}${allowancesSection}
      <ram:SpecifiedTradeSettlementMonetaryTotal>
        <ram:LineTotalAmount>${renderAmount(lineTotalBT106)}</ram:LineTotalAmount>${chargeTotal}${allowanceTotal}
        <ram:TaxBasisTotalAmount>${renderAmount(doc.subtotalCents)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${xmlEscape(meta.currency)}">${renderAmount(doc.taxCents)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${renderAmount(doc.totalCents)}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${renderAmount(doc.totalCents)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementMonetaryTotal>
    </ram:ApplicableHeaderTradeSettlement>
${lineItems(doc)}
  </rsm:SupplyChainTradeTransaction>
</rsm:CrossIndustryInvoice>
`;
}

function blank(value: string | undefined): boolean {
  return value === undefined || value.trim() === "";
}
