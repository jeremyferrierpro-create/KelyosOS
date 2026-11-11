/**
 * P072 / T011 — sonde **lecture seule** : DDL exact du tableau de bookkeeping, tel qu'il existe en
 * base. `apply-all.mjs` doit (a) écrire `(hash, created_at)` sans fournir `id`, donc `id` doit avoir
 * une **défaut** mesuré, et (b) créer le même objet sur une base vierge (D-5 : même script en CI).
 * Copier un DDL « de mémoire » fabriquerait un objet différent de celui de l'atelier : la définition
 * est donc **lue** (`pg_get_serial_sequence`, `col_description`, `pg_constraint`) et recopiée.
 *
 * Aucune écriture, aucun DDL exécuté, aucune valeur d'environnement affichée.
 */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";

config({ path: ".env.local" });

const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log(`DATABASE_URL présent : longueur ${String(url).length} (valeur jamais affichée)`);
const sql = neon(url);

const cols = await sql.query(
  `SELECT column_name, data_type, is_nullable, column_default
     FROM information_schema.columns
    WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'
    ORDER BY ordinal_position`,
);
for (const c of cols) {
  console.log(`colonne ${c.column_name} · ${c.data_type} · null=${c.is_nullable} · défaut=${c.column_default ?? "AUCUN"}`);
}
const seq = await sql.query(
  `SELECT pg_get_serial_sequence('drizzle.__drizzle_migrations', 'id') AS sequence`,
);
console.log(`sequence de id : ${seq[0].sequence ?? "AUCUNE"}`);
const cstr = await sql.query(
  `SELECT con.conname, pg_get_constraintdef(con.oid) AS def
     FROM pg_constraint con JOIN pg_class c ON c.oid = con.conrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'drizzle' AND c.relname = '__drizzle_migrations'`,
);
for (const k of cstr) console.log(`contrainte ${k.conname} · ${k.def}`);
const idx = await sql.query(
  `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'drizzle'`,
);
console.log(`index dans le schéma drizzle : ${idx.length}`);
for (const i of idx) console.log(`  ${i.indexname} · ${i.indexdef}`);
const other = await sql.query(
  `SELECT n.nspname AS schema, c.relname AS objet, c.relkind AS type
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'drizzle' ORDER BY c.relname`,
);
console.log(`objets du schéma drizzle : ${other.length}`);
for (const o of other) console.log(`  ${o.schema}.${o.objet} · relkind=${o.type}`);
process.exitCode = 0;
