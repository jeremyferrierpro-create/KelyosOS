/**
 * Applique la migration 0024 (documents et reçus — P062 / C-106) sur Neon.
 *
 * Même discipline que les apply-{00XX}.mjs : hachage, application instruction par instruction,
 * enregistrement dans drizzle.__drizzle_migrations, VÉRIFICATION RÉELLE.
 */
import { neon } from "@neondatabase/serverless";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { config } from "dotenv";

config({ path: ".env.local" });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0024_documents_and_inbound.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — déjà enregistrée. hash=" + hash.slice(0, 12));
} else {
  const statements = text
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("--") || (s && s.includes("ALTER") || s.includes("DO $$") || s.includes("CREATE") || s.includes("UPDATE")));
  console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
  for (const stmt of statements) {
    await sql.query(stmt);
    const label = stmt.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
    console.log("  OK:", label.trim().slice(0, 72));
  }
  await sql.query(
    `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
  );
  console.log("RECORDED hash=" + hash.slice(0, 12));
}

// --- Vérification réelle -----------------------------------------------------
let problems = 0;
const fail = (msg) => { console.error("  ✗ " + msg); problems += 1; };

// Bloc 1 : colonnes sur erp_documents
const docCols = await sql.query(
  `SELECT column_name FROM information_schema.columns
   WHERE table_schema='public' AND table_name='erp_documents' AND column_name IN
   ('operation_nature','document_type_code','payment_means_code','buyer_reference','seller_country_code','language')`,
);
const foundDocCols = new Set(docCols.map((c) => c.column_name));
for (const col of ["operation_nature", "document_type_code", "payment_means_code", "buyer_reference", "seller_country_code", "language"]) {
  if (!foundDocCols.has(col)) fail(`erp_documents.${col} ABSENTE`);
}
console.log(`erp_documents colonnes 0024: ${foundDocCols.size}/6`);

// Bloc 2 : tax_rate_id sur erp_document_lines + FK
const lineCols = await sql.query(
  `SELECT column_name FROM information_schema.columns
   WHERE table_schema='public' AND table_name='erp_document_lines' AND column_name='tax_rate_id'`,
);
if (lineCols.length === 0) fail("erp_document_lines.tax_rate_id ABSENT");
else console.log("erp_document_lines.tax_rate_id: présent");

const lineFk = await sql.query(
  `SELECT conname FROM pg_constraint WHERE conrelid::regclass::text = 'erp_document_lines' AND contype='f' AND conname='erp_document_lines_tax_rate_fk'`,
);
if (lineFk.length === 0) fail("FK erp_document_lines_tax_rate_fk ABSENTE");
else console.log("FK erp_document_lines_tax_rate_fk: présente");

// Bloc 3 : l'ancien CHECK hexagonal est retiré
const oldChk = await sql.query(
  `SELECT conname FROM pg_constraint WHERE conrelid::regclass::text = 'erp_document_lines' AND conname='erp_document_lines_tax_chk'`,
);
if (oldChk.length > 0) fail("CHECK erp_document_lines_tax_chk ENCORE PRÉSENT (bloc 3 non appliqué)");
else console.log("CHECK erp_document_lines_tax_chk: retiré");

// Bloc 4 : erp_document_parties
const partiesCols = await sql.query(
  `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='erp_document_parties'`,
);
if (partiesCols.length < 10) fail(`erp_document_parties: ${partiesCols.length} colonnes (< 10 attendu)`);
else console.log(`erp_document_parties: ${partiesCols.length} colonnes`);

// Bloc 5 : erp_inbound_documents
const inboundCols = await sql.query(
  `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='erp_inbound_documents'`,
);
if (inboundCols.length < 10) fail(`erp_inbound_documents: ${inboundCols.length} colonnes (< 10 attendu)`);
else console.log(`erp_inbound_documents: ${inboundCols.length} colonnes`);

// Lignes orphelines (tax_rate_id NULL après backfill)
const [residual] = await sql.query(
  `SELECT count(*)::int AS n FROM erp_document_lines WHERE tax_rate_id IS NULL`,
);
console.log(`résidu tax_rate_id NULL: ${residual.n}`);
if (residual.n > 0) {
  console.log("  NOTE: lignes sans taux FR correspondant — à résoudre avant l'obligation NOT NULL");
}

console.log(problems === 0 ? "\n0024 : VÉRIFICATION OK" : `\n0024 : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
