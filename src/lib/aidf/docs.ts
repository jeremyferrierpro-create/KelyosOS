/**
 * KelyOS — harnais AIDF embarqué : documents de gouvernance `.aidf/docs/`
 * (specs/065 phase 3, FR-009 / T202).
 *
 * Module SERVEUR (I/O fs borné, jamais importé côté client). Contrats :
 *  - seuls les documents ENREGISTRÉS dans `.aidf/config.json` sont
 *    lisibles/écrivables — la liste est la source de vérité AIDF, aucune
 *    invention de document ;
 *  - nom de document = clé de `config.documents` (PRD, TRD, APPFLOW,
 *    UI-UX, BACKEND, PLAN, SECURITY, CONVENTIONS, constitution, DECISIONS,
 *    CHANGELOG) — validation stricte, pas de traversal possible ;
 *  - le corps soumis est du MARKDOWN DE CORPS : le front-matter
 *    (`--- … ---`) est préservé côté serveur, jamais écrit par le client —
 *    `status:`/`validated_by:` ne peuvent être changés que via le paramètre
 *    `status` dédié, qui recopie la sémantique `aidf docs status` (config
 *    + front-matter) ;
 *  - écritures bornées (≤ 256 Kio), audit JSONL dans `.aidf/logs/`.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const AIDF_ROOT = path.resolve(process.cwd(), ".aidf");
export const AIDF_DOCS_DIR = path.join(AIDF_ROOT, "docs");
export const AIDF_CONFIG = path.join(AIDF_ROOT, "config.json");
export const AIDF_LOG = path.join(AIDF_ROOT, "logs", "aidf-doc-writes.jsonl");

/** Emplacements surchargeables (tests) — défaut = le vrai `.aidf/` du dépôt. */
export interface AidfFsPaths {
  docsDir: string;
  configPath: string;
  logPath: string;
}
export const AIDF_DEFAULT_PATHS: AidfFsPaths = { docsDir: AIDF_DOCS_DIR, configPath: AIDF_CONFIG, logPath: AIDF_LOG };
const fsPaths = (p?: Partial<AidfFsPaths>): AidfFsPaths => ({ ...AIDF_DEFAULT_PATHS, ...p });

export const AIDF_DOC_STATUSES = ["DRAFT", "VALIDATED", "BLOCKED", "OUTDATED", "NOT_APPLICABLE"] as const;
export type AidfDocStatus = (typeof AIDF_DOC_STATUSES)[number];

export const MAX_DOC_BYTES = 256 * 1024;
/** Intent kernel de la proposition #09 pour une écriture de document. */
export const AIDF_DOC_TOOL = "aidf.doc.update";

export interface AidfDocEntry {
  doc: string;
  file: string;
  status: string;
  validatedBy: string | null;
  validatedAt: string | null;
  note: string;
  exists: boolean;
  bytes: number;
}

interface AidfConfigShape {
  documents?: Record<string, { status?: string; validatedBy?: string | null; validatedAt?: string | null; note?: string }>;
}

function readConfig(configPath: string): AidfConfigShape {
  try {
    return JSON.parse(readFileSync(configPath, "utf8")) as AidfConfigShape;
  } catch {
    return {};
  }
}

/** Clés de documents enregistrés — ordre de lecture du config, jamais inventé. */
export function aidfDocNames(configPath: string = AIDF_CONFIG): string[] {
  return Object.keys(readConfig(configPath).documents ?? {});
}

/** Validation stricte : la clé doit être un document AIDF enregistré. */
export function isAidfDocName(doc: string, configPath: string = AIDF_CONFIG): boolean {
  return /^[A-Za-z0-9_-]{1,32}$/.test(doc) && aidfDocNames(configPath).includes(doc);
}

function docPath(doc: string, docsDir: string): string {
  return path.join(docsDir, `${doc}.md`);
}

export function listAidfDocs(paths?: Partial<AidfFsPaths>): AidfDocEntry[] {
  const p = fsPaths(paths);
  const config = readConfig(p.configPath);
  return aidfDocNames(p.configPath).map((doc) => {
    const reg = config.documents?.[doc] ?? {};
    const file = docPath(doc, p.docsDir);
    const exists = existsSync(file);
    return {
      doc,
      file: `${doc}.md`,
      status: reg.status ?? "UNKNOWN",
      validatedBy: reg.validatedBy ?? null,
      validatedAt: reg.validatedAt ?? null,
      note: reg.note ?? "",
      exists,
      bytes: exists ? statSync(file).size : 0,
    };
  });
}

export interface AidfDocContent {
  doc: string;
  status: string;
  content: string;
  bytes: number;
}

export function readAidfDoc(doc: string, paths?: Partial<AidfFsPaths>): AidfDocContent | null {
  const p = fsPaths(paths);
  if (!isAidfDocName(doc, p.configPath)) return null;
  const file = docPath(doc, p.docsDir);
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, "utf8");
  if (Buffer.byteLength(raw, "utf8") > MAX_DOC_BYTES) return null;
  const config = readConfig(p.configPath);
  return {
    doc,
    status: config.documents?.[doc]?.status ?? "UNKNOWN",
    content: raw,
    bytes: Buffer.byteLength(raw, "utf8"),
  };
}

/* ─────────── front-matter : sous-ensemble YAML plat `clé: valeur` ─────────── */

export interface AidfFrontmatter {
  /** Lignes `clé: valeur` dans l'ordre du fichier. */
  fields: { key: string; value: string }[];
  /** Bloc brut entre les balises `---` (sans les balises). */
  raw: string;
}

/** Sépare `---\n…\n---\n\n corps`. null si pas de front-matter. */
export function splitAidfFrontmatter(text: string): { fm: AidfFrontmatter | null; body: string } {
  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!src.startsWith("---\n")) return { fm: null, body: src };
  const end = src.indexOf("\n---", 4);
  if (end === -1) return { fm: null, body: src };
  const raw = src.slice(4, end + 1);
  const bodyStart = src.indexOf("\n", end + 4);
  const body = bodyStart === -1 ? "" : src.slice(bodyStart + 1);
  const fields: AidfFrontmatter["fields"] = [];
  for (const line of raw.split("\n")) {
    const m = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (m) fields.push({ key: m[1], value: m[2].trim() });
  }
  return { fm: { fields, raw }, body };
}

/** Remplace ou insère un champ `clé: valeur` dans le bloc front-matter. */
export function setFrontmatterField(fm: AidfFrontmatter, key: string, value: string): AidfFrontmatter {
  const lines = fm.raw.replace(/\n$/, "").split("\n");
  const idx = lines.findIndex((l) => new RegExp(`^${key}\\s*:`).test(l));
  const entry = `${key}: ${value}`;
  if (idx >= 0) lines[idx] = entry;
  else lines.push(entry);
  return { fields: fm.fields, raw: lines.join("\n") + "\n" };
}

/** Compose le document final : front-matter serveur + corps soumis. */
export function composeAidfDoc(fm: AidfFrontmatter, body: string): string {
  return `---\n${fm.raw}---\n\n${body.replace(/^\n+/, "")}`;
}

/* ─────────────────────────── écriture gouvernée ─────────────────────────── */

export interface AidfWriteInput {
  doc: string;
  /** Corps markdown (front-matter géré par le serveur). */
  body: string;
  /** Transition de statut demandée — recopie `aidf docs status`. */
  status?: AidfDocStatus;
  /** Nom d accountable pour VALIDATED (obligatoire, comme --by du CLI). */
  validatedBy?: string;
  note?: string;
  now?: Date;
}

export type AidfWriteResult =
  | { ok: true; doc: string; status: string; bytes: number }
  | { ok: false; reason: string };

/**
 * Applique l'écriture d'un document : corps + statut optionnel.
 * PRÉCONDITION : l'appelant a déjà validé doc/portée/approbation #09
 * consommée — cette fonction ne fait que la mécanique bornée.
 */
export function applyAidfDocWrite(input: AidfWriteInput, paths?: Partial<AidfFsPaths>): AidfWriteResult {
  const p = fsPaths(paths);
  const { doc, body } = input;
  if (!isAidfDocName(doc, p.configPath)) return { ok: false, reason: `document inconnu ou non enregistré : « ${doc} »` };
  if (typeof body !== "string" || body.trim() === "") return { ok: false, reason: "corps vide — refusé" };
  if (Buffer.byteLength(body, "utf8") > MAX_DOC_BYTES) return { ok: false, reason: `corps > ${MAX_DOC_BYTES} octets — refusé` };

  const file = docPath(doc, p.docsDir);
  if (!existsSync(file)) return { ok: false, reason: `fichier absent : ${doc}.md` };
  const existing = readFileSync(file, "utf8");
  const { fm } = splitAidfFrontmatter(existing);
  if (!fm) return { ok: false, reason: `${doc}.md : front-matter absent — écriture refusée (gouvernance)` };

  const now = input.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  let fmNext = fm;
  let statusNext: string | undefined;

  if (input.status !== undefined) {
    if (!(AIDF_DOC_STATUSES as readonly string[]).includes(input.status)) {
      return { ok: false, reason: `statut inconnu : « ${input.status} »` };
    }
    if (input.status === "VALIDATED" && !input.validatedBy?.trim()) {
      return { ok: false, reason: "VALIDATED exige validatedBy (comptabilité humaine, comme --by du CLI)" };
    }
    fmNext = setFrontmatterField(fmNext, "status", input.status);
    fmNext = setFrontmatterField(fmNext, "updated", today);
    if (input.status === "VALIDATED") {
      fmNext = setFrontmatterField(fmNext, "validated_by", input.validatedBy!.trim());
      fmNext = setFrontmatterField(fmNext, "validated_at", now.toISOString());
    }
    statusNext = input.status;
  }

  const content = composeAidfDoc(fmNext, body);
  if (Buffer.byteLength(content, "utf8") > MAX_DOC_BYTES + 4096) {
    return { ok: false, reason: "document résultant trop volumineux — refusé" };
  }

  // Miroir de `setDocumentStatus` (framework config.mjs) : registry + front-matter.
  if (statusNext) {
    const config = readConfig(p.configPath) as AidfConfigShape & { documents?: Record<string, Record<string, unknown>> };
    const reg = { ...(config.documents?.[doc] ?? {}) };
    reg.status = statusNext;
    if (input.status === "VALIDATED") {
      reg.validatedBy = input.validatedBy!.trim();
      reg.validatedAt = now.toISOString();
    }
    if (input.note?.trim()) reg.note = input.note.trim();
    config.documents = { ...(config.documents ?? {}), [doc]: reg };
    writeFileSync(p.configPath, JSON.stringify(config, null, 2) + "\n", "utf8");
  }

  writeFileSync(file, content, "utf8");
  auditAidfDocWrite({ doc, status: statusNext ?? null, bytes: Buffer.byteLength(content, "utf8"), by: input.validatedBy ?? null, at: now.toISOString() }, p.logPath);
  return { ok: true, doc, status: statusNext ?? (readConfig(p.configPath).documents?.[doc]?.status ?? "UNKNOWN"), bytes: Buffer.byteLength(content, "utf8") };
}

/** Journal d'audit JSONL — chaque écriture #09 consommée laisse une ligne. */
export function auditAidfDocWrite(entry: { doc: string; status: string | null; bytes: number; by: string | null; at: string }, logPath: string = AIDF_LOG): void {
  try {
    mkdirSync(path.dirname(logPath), { recursive: true });
    writeFileSync(logPath, JSON.stringify({ kind: "aidf_doc_write", ...entry }) + "\n", { flag: "a" });
  } catch {
    // l'audit ne doit jamais faire échouer une écriture déjà décidée — mais
    // on ne la prétend pas non plus : l'appelant journalise l'erreur.
  }
}

/** Liste des documents présents sur disque (diagnostic borné). */
export function aidfDocFilesOnDisk(docsDir: string = AIDF_DOCS_DIR): string[] {
  try {
    return readdirSync(docsDir).filter((f) => f.endsWith(".md")).sort();
  } catch {
    return [];
  }
}
