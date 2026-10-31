/**
 * Applique la migration 0025 (socle sémantique EN 16931 complet — P062 / C-106) sur Neon.
 *
 * Même discipline que les apply-{00XX}.mjs : hachage, application instruction par instruction,
 * enregistrement dans drizzle.__drizzle_migrations, puis VÉRIFICATION RÉELLE en base de chaque
 * objet (table, colonne, contrainte, index, seed). La preuve de résidu porte sur les écarts
 * constatés en base, pas sur le texte du fichier.
 *
 * N.B. — contrairement à `apply-0024.mjs`, le découpeur n'utilise PAS une liste de mots-clés : il
 * retire les lignes de commentaire et exécute tout bloc non vide. Un bloc `INSERT` (le seed de
 * `ref_unit_codes`) serait sinon filtré silencieusement, et une référence d'unités vide ferait
 * échouer toute FK d'unité plus bas sans que le script le dise.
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
const MIGRATION_FILE = "drizzle/0025_en16931_full.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — déjà enregistrée. hash=" + hash.slice(0, 12));
} else {
  const statements = text
    .split("--> statement-breakpoint")
    .map((chunk) =>
      chunk
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((s) => s.length > 0);
  console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
  for (const stmt of statements) {
    await sql.query(stmt);
    const label = stmt.split("\n").find((l) => l.trim()) ?? "";
    console.log("  OK:", label.trim().slice(0, 72));
  }
  await sql.query(
    `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
  );
  console.log("RECORDED hash=" + hash.slice(0, 12));
}

// --- Vérification réelle -----------------------------------------------------
let problems = 0;
const fail = (msg) => {
  console.error("  ✗ " + msg);
  problems += 1;
};

const tableExists = async (name) => {
  const rows = await sql.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='${name}'`,
  );
  return rows.length > 0;
};

const columnsOf = async (table) => {
  const rows = await sql.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='${table}'`,
  );
  return new Set(rows.map((r) => r.column_name));
};

const constraintExists = async (table, conname) => {
  const rows = await sql.query(
    `SELECT conname FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid
     WHERE t.relname='${table}' AND c.conname='${conname}'`,
  );
  return rows.length > 0;
};

// 1. Tables nouvelles
const NEW_TABLES = [
  "ref_unit_codes",
  "erp_document_references",
  "erp_document_allowances",
  "erp_line_allowances",
  "erp_document_tax_breakdown",
  "erp_line_attributes",
  "erp_document_attachments",
];
for (const t of NEW_TABLES) {
  if (!(await tableExists(t))) fail(`table ${t} ABSENTE`);
  else console.log(`table ${t}: présente`);
}

// 2. Colonnes ajoutées
const docCols = await columnsOf("erp_documents");
for (const col of [
  "delivery_date",
  "delivery_period_start",
  "delivery_period_end",
  "payment_terms",
  "discount_terms_bps",
  "discount_due_date",
  "late_payment_interest_bps",
  "late_penalty_flat_cents",
  "late_penalty_percent_bps",
  "payment_reference",
]) {
  if (!docCols.has(col)) fail(`erp_documents.${col} ABSENTE`);
}
console.log(`erp_documents: ${docCols.size} colonnes (0025 ajouté 10)`);

const lineCols = await columnsOf("erp_document_lines");
for (const col of [
  "item_name",
  "item_description",
  "seller_item_id",
  "buyer_item_id",
  "gtin",
  "origin_country_code",
  "gross_weight_grams",
  "net_weight_grams",
  "unit_code",
]) {
  if (!lineCols.has(col)) fail(`erp_document_lines.${col} ABSENTE`);
}
console.log(`erp_document_lines: ${lineCols.size} colonnes (0025 ajouté 9)`);

const contactCols = await columnsOf("crm_contacts");
for (const col of [
  "electronic_address_scheme",
  "electronic_address_value",
  "contact_name",
  "contact_phone",
  "contact_email",
]) {
  if (!contactCols.has(col)) fail(`crm_contacts.${col} ABSENTE`);
}

const partyCols = await columnsOf("erp_document_parties");
for (const col of [
  "email",
  "phone",
  "contact_name",
  "electronic_scheme",
  "electronic_value",
  "legal_org_id",
  "iban",
  "bic",
  "account_name",
]) {
  if (!partyCols.has(col)) fail(`erp_document_parties.${col} ABSENTE`);
}

// 3. Rôle ÉLARGI : l'ancienne contrainte est remplacée par le sur-ensemble
const roleChk = await sql.query(
  `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conrelid::regclass::text='erp_document_parties' AND conname='erp_document_parties_role_chk'`,
);
if (roleChk.length === 0) fail("CHECK erp_document_parties_role_chk ABSENT");
else {
  const def = roleChk[0].def;
  for (const role of ["ship_to", "payee", "tax_representative", "seller", "buyer"]) {
    if (!def.includes(role)) fail(`role_chk ne couvre pas « ${role} » : ${def}`);
  }
  console.log("erp_document_parties_role_chk: élargi (5 rôles)");
}

// 4. Contraintes clés (bornes + FK composites)
const KEY_CONSTRAINTS = [
  ["erp_document_allowances", "erp_doc_allowances_base_chk"],
  ["erp_line_allowances", "erp_line_allowances_line_fk"],
  ["erp_document_tax_breakdown", "erp_doc_tax_breakdown_unique"],
  ["erp_document_references", "erp_document_references_document_fk"],
  ["erp_document_attachments", "erp_document_attachments_artifact_fk"],
  ["erp_document_lines", "erp_document_lines_unit_code_fk"],
  ["ref_unit_codes", "ref_unit_codes_code_chk"],
];
for (const [table, conname] of KEY_CONSTRAINTS) {
  if (!(await constraintExists(table, conname))) fail(`contrainte ${table}.${conname} ABSENTE`);
}
console.log("contraintés clés 0025: vérifiées");

// 5. Seed `ref_unit_codes` : H87 DOIT exister (défaut d'unité), et le jeu être non vide.
const seedCount = await sql.query(`SELECT count(*)::int AS n FROM ref_unit_codes`);
const n = seedCount[0]?.n ?? 0;
console.log(`ref_unit_codes: ${n} codes semés`);
if (n < 15) fail(`ref_unit_codes sous-peuplé (${n} < 15)`);
const h87 = await sql.query(`SELECT 1 FROM ref_unit_codes WHERE code='H87'`);
if (h87.length === 0) fail("ref_unit_codes.H87 ABSENT (défaut d'unité requis)");

console.log(problems === 0 ? "\n0025 : VÉRIFICATION OK" : `\n0025 : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
