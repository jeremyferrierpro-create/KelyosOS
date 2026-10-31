#!/usr/bin/env node
/**
 * S-2 — Inspection **structurelle** d'un conteneur Factur-X / PDF/A-3.
 *
 * Ce script ne certifie PAS la conformité PDF/A-3 : il n'existe aucun validateur (veraPDF, PDF-A)
 * sur cette machine, et l'affirmer serait un mensonge. Il relit les octets d'un PDF et indique
 * PRÉCISÉMENT quels marqueurs de structure Factur-X sont présents, puis rend un verdict honnête.
 *
 * Utilisation :
 *   node scripts/inspect-pdfa3.mjs <chemin/du.pdf>
 *
 * Le PDF doit être enregistré sans « object streams » (cas de `renderInvoicePdf`/`embedFacturX`)
 * pour que les dictionnaires restent lisibles en clair.
 */
import { readFileSync } from "node:fs";
import process from "node:process";

function toLatin1(buf) {
  return buf.toString("latin1");
}

function extractEmbeddedNames(raw) {
  const names = new Set();
  const re = /\/Filespec\b[\s\S]{0,400}?\/[FU]F?\s*\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(raw)) !== null) if (m[1]) names.add(m[1].trim());
  if (names.size === 0 && raw.includes("/EmbeddedFile") && raw.includes("factur-x.xml")) {
    names.add("factur-x.xml");
  }
  return [...names];
}

function inspect(bytes) {
  const raw = toLatin1(bytes);
  const hasXmp = raw.includes("/Metadata") && raw.includes("<?xpacket");
  const partMatch = /pdfaid:part[>\s"]*?(\d)/.exec(raw);
  const pdfaidPart = partMatch ? Number.parseInt(partMatch[1], 10) : 0;
  const hasAF = /\/AF\b/.test(raw);
  const embeddedFiles = raw.includes("/EmbeddedFile") ? extractEmbeddedNames(raw) : [];
  const hasOutputIntent = /\/GTS_PDFA1\b/.test(raw) || /\/OutputIntents\b/.test(raw);
  const fontEmbedded = raw.includes("/FontFile2") || raw.includes("/FontFile3");
  return { hasXmp, pdfaidPart, hasAF, embeddedFiles, hasOutputIntent, fontEmbedded };
}

function verdict(i) {
  const present = [];
  if (i.hasXmp) present.push(`XMP (pdfaid:part=${i.pdfaidPart || "?"})`);
  if (i.hasAF) present.push("/AF");
  if (i.embeddedFiles.length) present.push(`pièce jointe [${i.embeddedFiles.join(", ")}]`);
  if (i.hasOutputIntent) present.push("OutputIntent /GTS_PDFA1");
  if (i.fontEmbedded) present.push("police embarquée (FontFile2)");
  if (present.length === 0) return "AUCUNE structure Factur-X observée.";
  return (
    `Structure Factur-X observée : ${present.join(", ")}. ` +
    "PDF/A-3 NON CERTIFIÉ — aucun validateur (veraPDF) exécuté, profil ICC non vérifié."
  );
}

function main() {
  const path = process.argv[2];
  if (!path) {
    console.error("Usage : node scripts/inspect-pdfa3.mjs <chemin/du.pdf>");
    process.exit(2);
  }
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (e) {
    console.error(`Lecture impossible : ${e.message}`);
    process.exit(2);
  }
  const header = bytes.slice(0, 5).toString("latin1");
  const isPdf = header.startsWith("%PDF");
  const i = inspect(bytes);
  console.log("=== INSPECTION PDF/A-3 (structurelle) ===");
  console.log(`fichier          : ${path}`);
  console.log(`octets           : ${bytes.length}`);
  console.log(`en-tête %PDF     : ${isPdf ? "OUI" : "NON"}`);
  console.log(`XMP /Metadata    : ${i.hasXmp ? "PRÉSENT" : "absent"}`);
  console.log(`pdfaid:part      : ${i.pdfaidPart || "non déclaré"}`);
  console.log(`/AF (association): ${i.hasAF ? "PRÉSENT" : "absent"}`);
  console.log(`pièces jointes   : ${i.embeddedFiles.length ? i.embeddedFiles.join(", ") : "aucune"}`);
  console.log(`OutputIntent     : ${i.hasOutputIntent ? "PRÉSENT (/GTS_PDFA1)" : "absent"}`);
  console.log(`police FontFile2 : ${i.fontEmbedded ? "EMBARQUÉE" : "absente"}`);
  console.log("------------------------------------------------");
  console.log(`VERDICT : ${verdict(i)}`);
  console.log("(Ce verdict ne vaut pas certification de conformité PDF/A-3.)");
}

main();
