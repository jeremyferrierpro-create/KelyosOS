/**
 * Feature 027 — **contrôle structurel** d'un conteneur Factur-X / PDF/A-3 (lecture seule).
 *
 * Ce module ne certifie PAS la conformité PDF/A-3 : il n'y a pas de validateur (veraPDF) sur la
 * machine, et le dire serait un mensonge. Il se contente de RELIRE les octets d'un PDF enregistré
 * sans object streams (position de `pdfa3.ts`/`invoice.ts`) et d'indiquer PRÉCISÉMENT quels
 * marqueurs de structure sont présents. C'est ce que le mandat autorise : « la structure est
 * prouvée, pas la conformité ».
 *
 * Les marqueurs recherchés sont des jetons du dictionnaire PDF qui restent en clair quand le
 * fichier n'utilise pas de flux d'objets compressés : `/Metadata`, `pdfaid:part`, `/AF`,
 * `/EmbeddedFile`, `factur-x.xml`, `/FontFile2`.
 */

/** Verdict d'inspection — chaque champ dit ce qui a été OBSERVÉ, rien de plus. */
export interface PdfInspection {
  readonly hasXmp: boolean;
  /** Numéro de partie PDF/A déclaré par le XMP (`3` pour PDF/A-3) ; `0` si absent/non parsé. */
  readonly pdfaidPart: number;
  readonly hasAF: boolean;
  readonly embeddedFiles: string[];
  readonly hasOutputIntent: boolean;
  readonly fontEmbedded: boolean;
}

/** Décodage latin1 : suffisant pour repérer des jetons ASCII dans la structure PDF. */
function toLatin1(bytes: Uint8Array): string {
  // Buffer absent côté navigateur ; ici on est en Node (script + tests). On fait un décodage
  // manuel pour rester sans dépendance.
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

/** Repère le nom de fichier des `/Filespec` embarqués (jeton `/F (nom)`). */
function extractEmbeddedNames(raw: string): string[] {
  const names = new Set<string>();
  const re = /\/Filespec\b[\s\S]{0,400}?\/[FU]F?\s*\(([^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m[1]) names.add(m[1].trim());
  }
  if (names.size === 0 && raw.includes("/EmbeddedFile") && raw.includes("factur-x.xml")) {
    names.add("factur-x.xml");
  }
  return [...names];
}

/**
 * Inspecte la structure d'un PDF. Pure lecture, aucune écriture, aucune affirmation de conformité.
 * Le verdict d'ensemble est laissé à l'appelant (script / test) qui doit rester honnête.
 */
export function inspectPdf(bytes: Uint8Array): PdfInspection {
  const raw = toLatin1(bytes);
  const hasXmp = raw.includes("/Metadata") && raw.includes("<?xpacket");
  const pdfaidMatch = /pdfaid:part[>\s"]*?(\d)/.exec(raw) ?? /<pdfaid:part>(\d)<\/pdfaid:part>/.exec(raw);
  const pdfaidPart = pdfaidMatch ? Number.parseInt(pdfaidMatch[1], 10) : 0;
  const hasAF = /\/AF\b/.test(raw);
  const embeddedFiles = raw.includes("/EmbeddedFile") ? extractEmbeddedNames(raw) : [];
  const hasOutputIntent = /\/GTS_PDFA1\b/.test(raw) || /\/OutputIntents\b/.test(raw);
  const fontEmbedded = raw.includes("/FontFile2") || raw.includes("/FontFile3");

  return { hasXmp, pdfaidPart, hasAF, embeddedFiles, hasOutputIntent, fontEmbedded };
}

/**
 * Résume l'inspection en un verdict **honnête** : jamais le mot « conforme ». Au mieux
 * « structure Factur-X observée », en précisant ce qui manque à la certification.
 */
export function honestVerdict(insp: PdfInspection): string {
  const present: string[] = [];
  if (insp.hasXmp) present.push(`XMP (pdfaid:part=${insp.pdfaidPart || "?"})`);
  if (insp.hasAF) present.push("/AF");
  if (insp.embeddedFiles.length > 0) present.push(`pièce jointe [${insp.embeddedFiles.join(", ")}]`);
  if (insp.hasOutputIntent) present.push("OutputIntent /GTS_PDFA1");
  if (insp.fontEmbedded) present.push("police embarquée (FontFile2)");

  if (present.length === 0) return "AUCUNE structure Factur-X observée.";
  return (
    `Structure Factur-X observée : ${present.join(", ")}. ` +
    `PDF/A-3 NON CERTIFIÉ — aucun validateur (veraPDF) exécuté, profil ICC non embarqué.`
  );
}
