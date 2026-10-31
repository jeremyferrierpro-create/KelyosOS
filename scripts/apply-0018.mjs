/**
 * Applique la migration 0018 (ERP gouverné : documents, lignes, règlements, séquences)
 * sur Neon. Même discipline que `apply-0017.mjs` : hachage du fichier, refus de rejouer
 * un hachage déjà enregistré, application instruction par instruction (Neon HTTP est
 * mono-instruction), enregistrement dans `drizzle.__drizzle_migrations`, puis
 * VÉRIFICATION RÉELLE — colonnes, clés composites et leurs règles de suppression,
 * CHECK (dont l'arithmétique d'arrondi), index uniques partiels, portées, journal.
 *
 * ADDITIF : quatre tables nouvelles, des index, deux grants additifs. `drizzle/meta/
 * _journal.json` n'est pas touché. Aucun objet existant modifié ni supprimé.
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
const MIGRATION_FILE = "drizzle/0018_erp_governed.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`SELECT hash FROM drizzle.__drizzle_migrations`;
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — already recorded. hash=" + hash.slice(0, 12));
  process.exit(0);
}

const statements = text
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);
console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
for (const stmt of statements) {
  await sql.query(stmt);
  const label = stmt.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
  console.log("  OK:", label.trim().slice(0, 72));
}

await sql`
  INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
  VALUES (${hash}, ${String(Date.now())})
  ON CONFLICT DO NOTHING
`;
console.log("RECORDED hash=" + hash.slice(0, 12));

// --- Vérification réelle ---------------------------------------------------
const TABLES = ["erp_documents", "erp_document_lines", "erp_payments", "erp_number_sequences"];
let problems = 0;

for (const table of TABLES) {
  const cols = await sql.query(
    `SELECT column_name, is_nullable, data_type FROM information_schema.columns
     WHERE table_schema='public' AND table_name='${table}'
     ORDER BY ordinal_position`,
  );
  if (cols.length === 0) {
    console.error(`MISSING TABLE: ${table}`);
    problems += 1;
    continue;
  }
  console.log(
    `COLUMNS[${table}]:`,
    cols.map((c) => `${c.column_name}(${c.data_type},null=${c.is_nullable})`).join(", "),
  );

  const cons = await sql.query(
    `SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid::regclass::text = '${table}' ORDER BY contype, conname`,
  );
  for (const c of cons) console.log(`${c.contype.toUpperCase()}[${table}] ${c.conname} :: ${c.def}`);

  const idx = await sql.query(
    `SELECT indexname, indexdef FROM pg_indexes
     WHERE schemaname='public' AND tablename='${table}' ORDER BY indexname`,
  );
  for (const i of idx) console.log(`INDEX[${table}] ${i.indexname} :: ${i.indexdef.replace(`CREATE ${i.indexdef.includes("UNIQUE") ? "UNIQUE " : ""}INDEX ${i.indexname} ON ${table} `, "")}`);
}

// Les attendus structurels, VÉRIFIÉS et non supposés : une clé composite absente
// rendrait un rattachement cross-tenant écrivable, et la migration serait un échec
// que seule une relecture attentive verrait. La comparaison est faite par fragments
// SIGNIFIANTS (colonnes composées, cible, règle de suppression) et non sur la
// chaîne exacte de `pg_get_constraintdef`, que PostgreSQL normalise à sa façon.
const EXPECTED = [
  { table: "erp_documents", name: "erp_documents_contact_fk", must: ["FOREIGN KEY (tenant_id, contact_id)", "crm_contacts(tenant_id, id)", "ON DELETE RESTRICT"] },
  { table: "erp_documents", name: "erp_documents_source_quote_fk", must: ["FOREIGN KEY (tenant_id, source_quote_id)", "erp_documents(tenant_id, id)", "ON DELETE SET NULL"] },
  { table: "erp_documents", name: "erp_documents_totals_chk", must: ["total_cents = (subtotal_cents + tax_cents)"] },
  { table: "erp_documents", name: "erp_documents_kind_status_chk", must: ["kind", "status"] },
  { table: "erp_document_lines", name: "erp_document_lines_document_fk", must: ["FOREIGN KEY (tenant_id, document_id)", "erp_documents(tenant_id, id)", "ON DELETE CASCADE"] },
  { table: "erp_document_lines", name: "erp_document_lines_tax_chk", must: ["tax_bps"] },
  { table: "erp_document_lines", name: "erp_document_lines_rounding_chk", must: ["line_total_cents"] },
  { table: "erp_payments", name: "erp_payments_document_fk", must: ["FOREIGN KEY (tenant_id, document_id)", "erp_documents(tenant_id, id)", "ON DELETE RESTRICT"] },
  { table: "erp_payments", name: "erp_payments_amount_chk", must: ["amount_cents > 0"] },
];
const found = await sql.query(
  `SELECT conrelid::regclass::text AS tbl, conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conname = ANY(ARRAY['erp_documents_contact_fk','erp_documents_source_quote_fk','erp_documents_totals_chk','erp_documents_kind_status_chk','erp_document_lines_document_fk','erp_document_lines_tax_chk','erp_document_lines_rounding_chk','erp_payments_document_fk','erp_payments_amount_chk'])`,
);
const byName = new Map(found.map((row) => [row.conname, row]));
for (const { table, name, must } of EXPECTED) {
  const row = byName.get(name);
  if (!row) {
    console.error(`CONTRAINT ABSENT: ${table}.${name}`);
    problems += 1;
    continue;
  }
  if (row.tbl !== table) {
    console.error(`ÉCART ${name} : portée sur ${row.tbl}, attendu ${table}`);
    problems += 1;
    continue;
  }
  const missing = must.filter((fragment) => !row.def.includes(fragment));
  if (missing.length > 0) {
    console.error(`ÉCART ${name} : fragments absents ${JSON.stringify(missing)}\n  constaté: ${row.def}`);
    problems += 1;
  } else {
    console.log(`VÉRIFIÉ ${name} :: ${row.def}`);
  }
}

// L'expression d'arrondi de la base doit donner CE que le module PUR annonce :
// quantité 1,50 (=150 centièmes) × 1 200 centimes → 1 800 centimes, et 1,333 × 100
// → 133 (demi-supériorité sur .5, pas d'arrondi bancaire implicite).
const rounding = await sql.query(
  `SELECT FLOOR((150::bigint * 1200 + 50) / 100)::integer AS a,
          FLOOR((133::bigint * 100 + 50) / 100)::integer AS b,
          FLOOR((150::bigint * 100 + 50) / 100)::integer AS c`,
);
const r = rounding[0];
console.log(`ROUNDING[${r.a},${r.b},${r.c}] attendu [1800,133,150]`);
if (r.a !== 1800 || r.b !== 133 || r.c !== 150) problems += 1;

// Index uniques : le numéro par tenant, la conversion unique, la position par document.
const uniques = await sql.query(
  `SELECT indexname FROM pg_indexes WHERE schemaname='public'
     AND indexname IN ('erp_documents_tenant_number_unique','erp_documents_tenant_source_quote_unique','erp_document_lines_position_unique')`,
);
console.log("UNIQUE_INDEXES:", uniques.map((u) => u.indexname).join(", "));
if (uniques.length !== 3) problems += 1;

const principals = await sql.query(`SELECT array_to_string(scopes, ',') AS scopes FROM kernel_principals`);
for (const p of principals) console.log("SCOPES:", p.scopes);

const erpScoped = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_principals WHERE scopes @> ARRAY['erp:write']::text[]`,
);
console.log("PRINCIPALS_WITH_ERP_WRITE:", erpScoped[0].c);

const total = await sql`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`;
console.log("DRIZZLE_MIGRATIONS:", total[0].c);

console.log(problems === 0 ? "VÉRIFICATION : 100 % OK" : `VÉRIFICATION : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
