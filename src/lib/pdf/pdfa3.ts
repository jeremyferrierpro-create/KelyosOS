/**
 * Feature 027 — conteneur **hybride Factur-X / PDF/A-3** (couche structurelle).
 *
 * Factur-X = un PDF lisible + le XML CII/UBL **embarqué** dedans, déclaré comme pièce jointe
 * associée (`/AF`) et annoncé par une métadonnée XMP qui prétend au profil PDF/A-3. Ce module
 * fait exactement cela, au niveau **structurel** : il injecte le paquet XMP (`pdfaid:part = 3`),
 * le flux `/EmbeddedFile` (le XML), le `/Filespec` avec `/AFRelationship /Supplement`, l'entrée
 * dans l'arbre `Names/EmbeddedFiles`, le tableau `/AF` du catalogue et un `/OutputIntents`
 * `/GTS_PDFA1`.
 *
 * LIMITE HONNÊTE (verbatim du plan) : **aucun validateur PDF/A n'est présent sur la machine**
 * (veraPDF absent). On produit et on inspecte la **structure**, on ne **certifie pas** la
 * conformité. L'`OutputIntent` déclaré n'embarque pas de profil ICC (aucun ICC source disponible) :
 * c'est une des raisons pour lesquelles le verdict du script d'inspection refuse d'écrire
 * « conforme ». Le XML, lui, est bien présent et relisible.
 */
import { PDFDocument, PDFName, PDFString, PDFDict, PDFArray, PDFNumber } from "@pdfme/pdf-lib";
import type { PDFContext, PDFRef } from "@pdfme/pdf-lib";

/** Métadonnées du paquet XMP et de la pièce jointe. */
export interface FacturXMeta {
  /** Numéro de facture (BT-1) — repris dans le XMP pour la traçabilité. */
  readonly number: string;
  /** Version du profil Factur-X : `1.0` (recommandation la plus courante). */
  readonly profileVersion?: string;
  /** Identifiant de l'objet (tenant) — jamais une donnée personnelle en clair. */
  readonly documentId?: string;
}

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Paquet XMP minimal mais bien formé, déclarant `pdfaid:part = 3` et le profil Factur-X. */
function buildXmpPacket(meta: FacturXMeta): string {
  return [
    `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
    `<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">`,
    `<pdfaid:part>3</pdfaid:part>`,
    `<pdfaid:conformance>B</pdfaid:conformance>`,
    `</rdf:Description>`,
    `<rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryInvoice:100">`,
    `<fx:DocumentType>380</fx:DocumentType>`,
    `<fx:DocumentId>${xmlEscapeText(meta.number)}</fx:DocumentId>`,
    `</rdf:Description>`,
    `<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">`,
    `<pdf:Producer>Kelyos — module facturation EN 16931 (structurel, non certifié)</pdf:Producer>`,
    `</rdf:Description>`,
    `</rdf:RDF>`,
    `</x:xmpmeta>`,
    `<?xpacket end="w"?>`,
    // bourrage d'espace réservé : un lecteur XMP doit pouvoir réécrire le paquet sans déplacer
    // les offsets ; on laisse une marge explicite.
    `% padding\n`.repeat(200),
  ].join("\n");
}

function xmlEscapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Embarque le XML (CII ou UBL) dans un PDF existant pour en faire un conteneur Factur-X
 * structurel. Retourne les octets du nouveau PDF. N'écrase pas une pièce jointe existante du
 * même nom : elle est remplacée proprement (idempotence du ré-émission).
 *
 * @param pdfBytes PDF lisible issu de `renderInvoicePdf` (enregistré SANS object streams).
 * @param xml      contenu XML (Chaîne) du document électronique.
 * @param meta     identification pour le XMP.
 */
export async function embedFacturX(pdfBytes: Uint8Array, xml: string, meta: FacturXMeta): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const ctx = pdf.context;
  const catalog = pdf.catalog;

  // --- 1. Métadonnées XMP (/Metadata), flux XML non compressé pour rester inspectable ---
  const xmpBytes = utf8(buildXmpPacket(meta));
  const metadata = ctx.register(ctx.stream(xmpBytes, { Type: "Metadata", Subtype: "XML" }));
  catalog.set(PDFName.of("Metadata"), metadata);

  // --- 2. Flux /EmbeddedFile : le XML facturable ---
  const xmlBytes = utf8(xml);
  const efStream = ctx.register(
    ctx.stream(xmlBytes, { Type: "EmbeddedFile", Params: buildEfParams(ctx, xmlBytes.length) }),
  );

  // --- 3. /Filespec de la pièce jointe, avec /AFRelationship /Supplement (exigé par Factur-X) ---
  const filespec = PDFDict.withContext(ctx);
  filespec.set(PDFName.of("Type"), PDFName.of("Filespec"));
  filespec.set(PDFName.of("F"), PDFString.of("factur-x.xml"));
  filespec.set(PDFName.of("UF"), PDFString.of("factur-x.xml"));
  filespec.set(PDFName.of("Desc"), PDFString.of("Factur-X / CrossIndustryInvoice XML"));
  filespec.set(PDFName.of("AFRelationship"), PDFName.of("Supplement"));
  const efDict = PDFDict.withContext(ctx);
  efDict.set(PDFName.of("F"), efStream);
  efDict.set(PDFName.of("UF"), efStream);
  filespec.set(PDFName.of("EF"), efDict);
  const filespecRef = ctx.register(filespec);

  // --- 4. Arbre Names/EmbeddedFiles (accessibilité via un lecteur standard) ---
  const namesDict = PDFDict.withContext(ctx);
  namesDict.set(PDFName.of("EmbeddedFiles"), registerNameTree(ctx, "factur-x.xml", filespecRef));
  catalog.set(PDFName.of("Names"), ctx.register(namesDict));

  // --- 5. /AF du catalogue : la pièce jointe est une « association » du document ---
  const af = PDFArray.withContext(ctx);
  af.push(filespecRef);
  catalog.set(PDFName.of("AF"), af);

  // --- 6. /OutputIntents /GTS_PDFA1 (déclaration d'intention PDF/A ; sans ICC embarqué) ---
  const intent = PDFDict.withContext(ctx);
  intent.set(PDFName.of("Type"), PDFName.of("OutputIntent"));
  intent.set(PDFName.of("S"), PDFName.of("GTS_PDFA1"));
  intent.set(PDFName.of("OutputConditionIdentifier"), PDFString.of("sRGB IEC61966-2.1"));
  intent.set(PDFName.of("Info"), PDFString.of("sRGB (profil ICC non embarque)"));
  const intents = PDFArray.withContext(ctx);
  intents.push(ctx.register(intent));
  catalog.set(PDFName.of("OutputIntents"), intents);

  // Enregistré sans object streams : les marqueurs structurels (/AF, /EmbeddedFile, /Metadata,
  // /FontFile2) restent en clair pour `inspect.ts`.
  return pdf.save({ useObjectStreams: false });
}

/** /Params d'un /EmbeddedFile : taille du flux (exigé par PDF/A-3 pour la pièce jointe). */
function buildEfParams(ctx: PDFContext, size: number) {
  const params = PDFDict.withContext(ctx);
  params.set(PDFName.of("Size"), PDFNumber.of(size));
  return ctx.register(params);
}

/** Arbre de noms minimal `/Names [clé valeur ...]` enregistré, pour un seul fichier. */
function registerNameTree(ctx: PDFContext, key: string, valueRef: PDFRef) {
  const names = PDFArray.withContext(ctx);
  names.push(PDFString.of(key));
  names.push(valueRef);
  const tree = PDFDict.withContext(ctx);
  tree.set(PDFName.of("Names"), names);
  return ctx.register(tree);
}
