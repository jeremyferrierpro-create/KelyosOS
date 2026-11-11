/**
 * Sonde LECTURE SEULE — inventaire complet des clés étrangères `ON DELETE SET NULL` du schéma
 * public, et repérage de celles qui cassent à l'exécution.
 *
 * Pourquoi : `ON DELETE SET NULL` **non qualifié** met NULL sur **toutes** les colonnes locales
 * de la contrainte — y compris le porteur du tenant, `NOT NULL`. Le DDL est ACCEPTÉ, seule une
 * suppression le révèle (défaut D-FK-01, mesuré le 29/10 sur Neon). La liste doit donc être
 * relue dans `pg_constraint`, pas supposée.
 *
 * Rien n'est écrit : aucun `INSERT`, aucun `UPDATE`, aucun `DELETE`, aucun DDL.
 * Aucune valeur d'environnement n'est affichée (seulement la présence de `DATABASE_URL`).
 */
import { neon } from "@neondatabase/serverless";
import { config } from "dotenv";

config({ path: ".env.local" });
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log("DATABASE_URL present : longueur", url.length, "(valeur jamais affichée)");

const sql = neon(url);

const rows = await sql`
  SELECT
    con.conname                                          AS constraint_name,
    rel.relname                                          AS table_name,
    confrel.relname                                      AS ref_table,
    con.confdeltype                                      AS on_delete,
    con.conkey::text                                       AS local_attnums,
    (
      SELECT string_agg(att.attname, ',' ORDER BY u.ord)
      FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = u.attnum
    )                                                    AS local_columns,
    (
      SELECT string_agg(
               (CASE WHEN att.attnotnull THEN 'NOT NULL' ELSE 'nullable' END), ',' ORDER BY u.ord)
      FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
      JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = u.attnum
    )                                                    AS local_nullability,
    pg_get_constraintdef(con.oid)                        AS definition
  FROM pg_constraint con
  JOIN pg_class rel    ON rel.oid  = con.conrelid
  JOIN pg_class confrel ON confrel.oid = con.confrelid
  JOIN pg_namespace ns  ON ns.oid = rel.relnamespace
  WHERE con.contype = 'f' AND ns.nspname = 'public' AND con.confdeltype IN ('n', 'm')
  ORDER BY rel.relname, con.conname
`;

console.log(`\n=== contraintes ON DELETE SET NULL / SET DEFAULT (${rows.length}) ===`);
const risky = [];
for (const r of rows) {
  const qualified = /SET NULL\s*\(/i.test(r.definition);
  const notNulls = (r.local_nullability || "").split(",").filter((x) => x === "NOT NULL").length;
  const status =
    r.on_delete === "m"
      ? "SET DEFAULT — à vérifier"
      : qualified
        ? "qualifiée — OK"
        : notNulls > 0
          ? "NON qualifiée + colonne NOT NULL → CASSE À L'EXÉCUTION"
          : "non qualifiée, toutes colonnes nullables — OK";
  console.log(
    `- ${r.table_name}.${r.constraint_name} -> ${r.ref_table} [${r.on_delete}] ` +
      `colonnes=${r.local_columns} nullabilité=${r.local_nullability} :: ${status}`,
  );
  console.log(`    définition: ${r.definition}`);
  if (status.startsWith("NON")) risky.push(`${r.table_name}.${r.constraint_name}`);
}

console.log("\n=== FOSSÉ (nominatif) ===");
console.log(risky.length ? risky.map((x) => "   " + x).join("\n") : "   aucun");

// Second niveau : toutes les contraintes SET NULL non qualifiées à PLUSIEURS colonnes,
// même si le DDL passe — c'est la forme exacte du défaut.
const multi = rows.filter(
  (r) => r.on_delete === "n" && !/SET NULL\s*\(/i.test(r.definition) && (r.local_columns || "").split(",").length > 1,
);
console.log(`\n=== SET NULL non qualifiés multi-colonnes (${multi.length}) ===`);
for (const m of multi) console.log(`   ${m.table_name}.${m.constraint_name} :: ${m.local_columns}`);

// Troisième niveau : contrôle inverse — le total des FK du schéma, pour que le compte
// « toutes les FK relues » soit vérifiable et pas seulement affirmé.
const total = await sql`
  SELECT count(*)::int AS n FROM pg_constraint c
  JOIN pg_namespace ns ON ns.oid = c.connamespace
  WHERE c.contype = 'f' AND ns.nspname = 'public'
`;
console.log(`\nTOTAL FK du schéma public relu : ${total[0].n} — dont SET NULL/SET DEFAULT : ${rows.length}`);
console.log("\nPROBE_EXIT=0");
