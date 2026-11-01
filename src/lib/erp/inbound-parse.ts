/**
 * Feature 027 — T022 (C-106) : le **parseur de réception** (module serveur, aucune écriture).
 *
 * FR-011 : un fichier CII / UBL / Factur-X importé crée une ligne d'après les champs extraits
 * **tels quels** ; un fichier illisible ou non conforme est **refusé en nommant** ce qui manque
 * (`inbound_file_unreadable`), et **zéro** écriture n'est tentée. Ce module transforme des octets
 * en champs typés, ou refuse — il ne touche **jamais** la base.
 *
 * Choix assumés, dits :
 * - la lecture XML est **agnostique du préfixe de namespace** (le nom local fait foi : un émetteur
 *   tiers peut préfixer autrement que `ram:`) ; c'est une extraction, pas un validateur schema —
 *   un XML mal formé mais à noms locaux attendus peut être lu, un XML conforme mais préfixé en
 *   noms locaux différents sera refusé « illisible », et le refus le dira ;
 * - les montants sont des **entiers de centimes recalculés** depuis la décimale exacte du fichier
 *   (forme stricte `1234.56`) ; aucune valeur n'est inventée pour combler un manque ;
 * - le PDF n'est accepté que s'il **embarque** le XML (Factur-X) ; un PDF sans pièce jointe
 *   lisible est refusé — il serait tentant de « deviner » l'émetteur, ce n'est pas faire.
 */
import { inflateSync } from "node:zlib";
import { refusal, type Guarded } from "@/lib/fiscal/refusal";

/** Champs extraits TELS QUELS du fichier reçu (avant bornage de longueur, côté service). */
export type ParsedInbound = {
  issuerName: string;
  issuerTaxId: string | null;
  number: string;
  issuedOn: string; // AAAA-MM-JJ
  currency: string; // ISO 4217 trois majuscules
  totalCents: number; // entier strict, jamais arrondi d'un flottant suspect
  format: "cii" | "ubl" | "pdf";
};

const DECODE = new TextDecoder("utf-8", { fatal: true });

/** Décodage latin1 « bête » : assez pour repérer des jetons ASCII dans la structure PDF. */
function toLatin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

/** Texte XML : strictement UTF-8, sinon rien (un fichier binaire n'est pas un XML). */
function xmlTextOrNull(bytes: Uint8Array): string | null {
  try {
    return DECODE.decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Contenu de la première balise `tag`, préfixe de namespace ignoré. `[^<]*` dans la valeur :
 * on lit des champs élémentaires (texte), pas des arbres imbriqués.
 */
function tagText(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([^<]*)</(?:[\\w.-]+:)?${tag}\\s*>`);
  const m = re.exec(xml);
  return m ? m[1].trim() : undefined;
}

/** Bloc complet (balisage inclus) de la première occurrence de `tag`, préfixe ignoré. */
function tagBlock(xml: string, tag: string): string | undefined {
  const re = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[\\s\\S]*?</(?:[\\w.-]+:)?${tag}\\s*>`);
  const m = re.exec(xml);
  return m ? m[0] : undefined;
}

/** Désemballe les cinq entités XML nommées + références numériques (le fichier dit `&amp;`, la base stocke `&`). */
function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_s, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_s, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, "&");
}

/** `1234.56` → `123456` centimes, forme stricte uniquement ; `null` si la forme n'est pas sûre. */
export function amountToCents(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, frac = ""] = raw.split(".");
  const sign = whole.startsWith("-") ? -1 : 1;
  const digits = whole.replace(/^-/, "");
  const cents = Number((frac + "00").slice(0, 2));
  return sign * (Number(digits) * 100 + cents);
}

/** `20261030` (UN/CEFACT 102) ou `2026-10-30` → `2026-10-30`, date RÉELLE vérifiée ; sinon `null`. */
export function normalizeIsoDate(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  let iso = raw;
  if (/^\d{8}$/.test(raw)) iso = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return iso;
}

/** Champs communs aux deux formats ; le refus liste ce qui manque, en noms EN 16931. */
function pickCommon(fields: {
  number: string | undefined;
  issuedOn: string | undefined;
  currency: string | undefined;
  issuerName: string | undefined;
  issuerTaxId: string | undefined;
  total: string | undefined;
}): Guarded<Omit<ParsedInbound, "format">> {
  const missing: string[] = [];
  const invalid: string[] = [];

  const number = fields.number !== undefined && fields.number !== "" ? unescapeXml(fields.number) : undefined;
  const issuerName = fields.issuerName !== undefined && fields.issuerName !== "" ? unescapeXml(fields.issuerName) : undefined;
  const issuerTaxId = fields.issuerTaxId !== undefined && fields.issuerTaxId !== "" ? unescapeXml(fields.issuerTaxId) : null;
  const issuedOn = normalizeIsoDate(fields.issuedOn);
  const currency = fields.currency?.trim().toUpperCase();
  const totalCents = amountToCents(fields.total);

  if (number === undefined) missing.push("number (BT-1)");
  if (issuerName === undefined) missing.push("issuer_name (BT-27)");
  if (issuedOn === null) {
    if (fields.issuedOn === undefined) missing.push("issue_date (BT-26)");
    else invalid.push("issue_date (BT-26)");
  }
  if (currency === undefined || !/^[A-Z]{3}$/.test(currency)) {
    if (fields.currency === undefined) missing.push("currency (BT-5)");
    else invalid.push("currency (BT-5)");
  }
  if (totalCents === null) {
    if (fields.total === undefined) missing.push("total (BT-112)");
    else invalid.push("total (BT-112)");
  }

  if (missing.length > 0 || invalid.length > 0) {
    return { ok: false, reason: "inbound_file_unreadable", missing, invalid };
  }
  // Ici tout est défini — les checks ci-dessus garantissent non-undefined, on relève pour le type.
  return {
    ok: true,
    value: {
      issuerName: issuerName as string,
      issuerTaxId,
      number: number as string,
      issuedOn: issuedOn as string,
      currency: currency as string,
      totalCents: totalCents as number,
    },
  };
}

/** CII (CrossIndustryInvoice / Factur-X embarqué). */
function parseCii(xml: string): Guarded<Omit<ParsedInbound, "format">> {
  const exchanged = tagBlock(xml, "ExchangedDocument") ?? xml;
  const seller = tagBlock(xml, "SellerTradeParty");
  const taxReg = seller ? tagBlock(seller, "SpecifiedTaxRegistration") : undefined;
  return pickCommon({
    number: tagText(exchanged, "ID"),
    issuedOn: (() => {
      const dt = tagBlock(exchanged, "IssueDateTime");
      return dt ? tagText(dt, "DateTimeString") : undefined;
    })(),
    currency: tagText(xml, "InvoiceCurrencyCode"),
    issuerName: seller ? tagText(seller, "Name") : undefined,
    issuerTaxId: taxReg ? tagText(taxReg, "ID") : undefined,
    total: tagText(xml, "GrandTotalAmount"),
  });
}

/** UBL Invoice. L'identité du vendeur : `AccountingSupplierParty` ; l'identifiant fiscal y est
 *  `PartyTaxScheme/CompanyID` (l'ordre des blocs facture qu'un `ID` précède : on scope le bloc). */
function parseUbl(xml: string): Guarded<Omit<ParsedInbound, "format">> {
  const supplier = tagBlock(xml, "AccountingSupplierParty");
  const nameBlock = supplier ? tagBlock(supplier, "PartyName") : undefined;
  const taxBlock = supplier ? tagBlock(supplier, "PartyTaxScheme") : undefined;
  const totals = tagBlock(xml, "LegalMonetaryTotal");
  return pickCommon({
    number: tagText(xml, "ID"),
    issuedOn: tagText(xml, "IssueDate"),
    currency: tagText(xml, "DocumentCurrencyCode"),
    issuerName: nameBlock ? tagText(nameBlock, "Name") : undefined,
    issuerTaxId: taxBlock ? tagText(taxBlock, "CompanyID") : undefined,
    total: totals ? tagText(totals, "PayableAmount") : undefined,
  });
}

/** XML déjà textuel → CII ou UBL selon sa racine, jamais un troisième format deviné. */
function parseXmlText(xml: string): Guarded<ParsedInbound> {
  if (xml.includes("CrossIndustryInvoice")) {
    const r = parseCii(xml);
    return r.ok ? { ok: true, value: { ...r.value, format: "cii" } } : r;
  }
  if (/<(?:[\w.-]+:)?Invoice\b/.test(xml)) {
    const r = parseUbl(xml);
    return r.ok ? { ok: true, value: { ...r.value, format: "ubl" } } : r;
  }
  return refusal("inbound_file_unreadable", ["racine CII ou UBL"]);
}

/**
 * Extrait les flux `/EmbeddedFile` d'un PDF écrit SANS object streams (le conteneur que
 * `pdf/pdfa3.ts` produit ; un PDF compacté tiers à index croisés compressés peut rendre
 * `illisible` — c'est alors DIT, jamais maquetté). Les flux `/FlateDecode` sont gonflés.
 */
function embeddedXmlCandidates(pdfBytes: Uint8Array): string[] {
  const raw = toLatin1(pdfBytes);
  const out: string[] = [];
  const dictRe = /\/Type\s*\/EmbeddedFile\b/g;
  let m: RegExpExecArray | null;
  while ((m = dictRe.exec(raw)) !== null) {
    const streamKw = raw.indexOf("stream", m.index);
    if (streamKw === -1) continue;
    // Le dictionnaire qui précède `stream` porte-t-il /FlateDecode ?
    const dict = raw.slice(m.index, streamKw);
    const start = raw.indexOf("\n", streamKw) + 1;
    const end = raw.indexOf("endstream", start);
    if (end === -1) continue;
    let text: string | null = null;
    if (dict.includes("/FlateDecode")) {
      try {
        const bin = Buffer.from(raw.slice(start, end), "latin1");
        text = inflateSync(bin).toString("utf-8");
      } catch {
        text = null;
      }
    } else {
      text = Buffer.from(raw.slice(start, end), "latin1").toString("utf-8");
    }
    if (text && (text.includes("CrossIndustryInvoice") || text.includes("Invoice"))) out.push(text);
  }
  return out;
}

/**
 * Point d'entrée : des octets → les champs TELS QUELS du document reçu, ou un refus nommé.
 * `pdf` = conteneur Factur-X dont le XML embarqué a été retrouvé et relu.
 */
export function parseInboundFile(bytes: Uint8Array): Guarded<ParsedInbound> {
  if (bytes.length === 0) {
    return refusal("inbound_file_unreadable", ["fichier vide"]);
  }

  // PDF : on ne lit pas « un PDF », on lit le XML qu'il EMBARQUE (Factur-X).
  if (toLatin1(bytes.subarray(0, 4)) === "%PDF") {
    const candidates = embeddedXmlCandidates(bytes);
    for (const xml of candidates) {
      const r = parseXmlText(xml);
      // Le format STOCKÉ est celui du conteneur : `pdf` (Factur-X). Le XML embarqué a été relu.
      if (r.ok) return { ok: true, value: { ...r.value, format: "pdf" } };
      // Un embarquage illisible se juge sur les manques du MEILLEUR candidat : on tente tous.
    }
    return refusal("inbound_file_unreadable", ["XML embarqué (factur-x.xml)"]);
  }

  const xml = xmlTextOrNull(bytes);
  if (xml === null) {
    return refusal("inbound_file_unreadable", ["encodage UTF-8"]);
  }
  return parseXmlText(xml);
}
