/**
 * specs/043 T008 (W1) — l'ÉTAT RÉEL de la base de l'atelier face à `0031_pricing_engine.sql`.
 *
 * Lecture seule stricte : `to_regclass`, `pg_constraint`, `pg_extension`. Aucune écriture, aucune
 * valeur d'environnement affichée (longueur seulement). Cette sonde répond à une seule question, et
 * elle y répond en la jouant : **les tables du moteur de tarification existent-elles en base, ou
 * seulement dans le dépôt ?** Tant que la réponse est « dans le dépôt », T025 (preuve live) et
 * T027/T028 (E2E) ne sont pas rejouables — l'accord d'écriture du propriétaire (W1) n'est pas consigné.
 */
import { Pool } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log(`DATABASE_URL présent : longueur ${String(url).length} (valeur jamais affichée)`);

const pool = new Pool({ connectionString: url });
const client = await pool.connect();

const TABLES_0031 = [
  "erp_service_families",
  "erp_services",
  "erp_rate_cards",
  "erp_price_versions",
  "erp_price_version_lines",
  "erp_pricing_traces",
  "erp_fx_rates",
];

try {
  const r = await client.query({
    text: `SELECT to_regclass('public.' || t) AS reg, t AS name FROM unnest($1::text[]) AS t`,
    values: [TABLES_0031],
  });
  let absentes = 0;
  for (const row of r.rows) {
    const existe = row.reg !== null;
    if (!existe) absentes += 1;
    console.log(`  table ${String(row.name).padEnd(24)} : ${existe ? "PRÉSENTE" : "ABSENTE"}`);
  }
  console.log(`tables 0031 absentes : ${absentes} / ${TABLES_0031.length}`);

  const c = await client.query(
    `SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND conname LIKE 'erp_%chk' AND conname LIKE '%rate%card%' ORDER BY conname`,
  );
  console.log(`contraintes de cartes de vues : ${c.rowCount}`);
  c.rows.forEach((row) => console.log(`  - ${row.conname}`));

  const ext = await client.query(`SELECT extname, extversion FROM pg_extension ORDER BY extname`);
  console.log(`extensions installées : ${ext.rows.map((x) => `${x.extname} ${x.extversion}`).join(", ")}`);

  const seq = await client.query(
    `SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='erp_rate_cards') AS colonnes_cartes,
            (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'erp_%') AS tables_erp`,
  );
  console.log(
    `résumé : ${JSON.stringify(seq.rows[0])} (comptes de métadonnées seulement, aucune donnée métier lue)`,
  );

  process.exit(absentes === 0 ? 0 : 2);
} finally {
  client.release();
  await pool.end();
}
