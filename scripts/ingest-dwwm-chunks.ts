/**
 * Ingestion bornée des chunks DWWM (specs/062 T004).
 *
 * Ne touche QUE les modules `priority <= maxPriority` du catalogue
 * (défaut 1) et seulement les fichiers texte bornés (.md/.txt, ≤ 200 Ko).
 * Chunking ~1200 car. Chevauchement 150. Hygiène : les lignes ressemblant
 * à des secrets (clés API, mots de passe) sont écartées du chunk.
 * Idempotent : upsert sur (source_path, chunk_index).
 *   npx tsx scripts/ingest-dwwm-chunks.ts [--max-priority 1] [--dry]
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import fs from "node:fs";
import path from "node:path";
import { getDb, isDatabaseConfigured, dwwmChunks, dwwmModuleCatalog } from "../src/lib/db";
import { DWWM_MODULE_CATALOG } from "../src/lib/dwwm/module-catalog";
import { extractPdfText } from "../src/lib/dwwm/pdf-extract";
import { sql } from "drizzle-orm";

const ROOT = process.env.DWWM_MODULES_PATH ?? "D:\\FORMATION\\MODULES";
const MAX_FILE = 200 * 1024;
const MAX_PDF = 30 * 1024 * 1024;
const CHUNK = 1200;
const OVERLAP = 150;
const MAX_CHUNKS_PER_MODULE = 400;
const EXTS = new Set([".md", ".txt", ".pdf"]);
const SECRET_RE = /(api[_-]?key|secret|password|mot de passe|bearer\s+[a-z0-9]|sk-[a-z0-9]{20})/i;

function* walk(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (EXTS.has(path.extname(e.name).toLowerCase())) yield p;
  }
}

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : d;
};
const maxPriority = Number(arg("--max-priority", "1"));
const dry = process.argv.includes("--dry");

async function main() {
  if (!isDatabaseConfigured()) { console.error("DATABASE_URL absente"); process.exit(2); }
  if (!fs.existsSync(ROOT)) { console.error(`Corpus absent : ${ROOT}`); process.exit(2); }
  const db = getDb();
  const targets = DWWM_MODULE_CATALOG.filter((m) => m.priority <= maxPriority);
  console.log(`modules prioritaires (≤${maxPriority}) : ${targets.map((m) => m.slug).join(", ")}`);

  let totalFiles = 0, totalChunks = 0;
  for (const mod of targets) {
    const dir = path.join(ROOT, mapDirName(mod.slug));
    if (!fs.existsSync(dir)) { console.log(`  ${mod.slug}: dossier absent (${dir})`); continue; }
    let files = 0, chunks = 0;
    for (const file of walk(dir)) {
      if (chunks >= MAX_CHUNKS_PER_MODULE) break;
      const st = fs.statSync(file);
      const isPdf = path.extname(file).toLowerCase() === ".pdf";
      if ((!isPdf && st.size > MAX_FILE) || (isPdf && st.size > MAX_PDF) || st.size === 0) continue;
      let clean: string;
      try {
        if (isPdf) {
          const buf = fs.readFileSync(file);
          const r = await extractPdfText(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
          clean = r.text;
        } else {
          clean = fs.readFileSync(file, "utf8");
        }
      } catch { continue; }
      clean = clean.split(/\r?\n/).filter((l) => !SECRET_RE.test(l)).join("\n").trim();
      if (clean.length < 200) continue;
      const rel = path.relative(ROOT, file).replace(/\\/g, "/");
      for (let i = 0, idx = 0; i < clean.length && idx < MAX_CHUNKS_PER_MODULE - chunks; i += CHUNK - OVERLAP, idx++) {
        const piece = clean.slice(i, i + CHUNK).trim();
        if (piece.length < 100) continue;
        if (!dry) {
          await db.execute(sql`
            insert into dwwm_chunks (module_code, source_path, chunk_index, chunk_text, token_count)
            values (${mod.slug}, ${rel}, ${idx}, ${piece}, ${Math.ceil(piece.length / 4)})
            on conflict (source_path, chunk_index) do nothing
          `);
        }
        chunks++;
      }
      files++;
    }
    console.log(`  ${mod.slug}: ${files} fichiers → ${chunks} chunks`);
    totalFiles += files; totalChunks += chunks;
    if (!dry) {
      await db.execute(sql`update dwwm_module_catalog set file_count = ${files}, ingested_at = now(), updated_at = now() where module_slug = ${mod.slug} and tenant_id is null`);
    }
  }
  console.log(`${dry ? "[dry] " : ""}total : ${totalFiles} fichiers, ${totalChunks} chunks`);
}

/** slug catalogue → nom de dossier réel sous MODULES (casse/espaces). */
function mapDirName(slug: string): string {
  const map: Record<string, string> = {
    cahier_des_charges: "CAHIER DES CHARGES", gestion_de_projet: "GESTION DE PROJET",
    infra_reseaux_hard_soft: "infra_reseaux_hard_soft",
  };
  if (map[slug]) return map[slug];
  // essaie slug tel quel puis en MAJUSCULES
  const direct = path.join(ROOT, slug);
  if (fs.existsSync(direct)) return slug;
  const upper = fs.readdirSync(ROOT).find((d) => d.toLowerCase() === slug.toLowerCase());
  return upper ?? slug;
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
