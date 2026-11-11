/**
 * specs/044 (C-123 / P068) — SONDE DE TERRAIN, lecture seule stricte.
 *
 * Question jouée avant toute écriture de spec : qu'est-ce qui EXISTE déjà pour le pipeline, les
 * relances et l'échéancier, dans la BASE et dans le DÉPÔT ? Le REGISTRE écrivait « `crm_deals.stage`
 * est une chaîne libre » ; la re-mesure du 03/11 (`log/v6-probe-stage-check.log`) y a trouvé un
 * `CHECK` vivant. Une unité écrite sur la foi d'un fait d'admission non rejoué répéterait exactement
 * le défaut que `D-FK-01`, `D-FK-07` et cette même ligne ont fait corriger.
 *
 * Aucune écriture : `information_schema`, `pg_constraint`, `to_regclass`, et des COUNT. Aucune valeur
 * d'environnement affichée (longueur seulement).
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
let echecs = 0;
const dit = (l) => console.log(l);

try {
  // 1. Les tables que l'unité pourrait créer existent-elles déjà ?
  const CANDIDATES = [
    "crm_deals",
    "crm_followups",
    "crm_activities",
    "erp_documents",
    "erp_payments",
    "erp_document_schedules",
    "erp_document_installments",
    "kernel_mail_outbox",
    "kernel_notifications",
  ];
  const t = await client.query({
    text: `SELECT to_regclass('public.' || x) AS reg, x AS name FROM unnest($1::text[]) AS x`,
    values: [CANDIDATES],
  });
  let absentes = 0;
  for (const r of t.rows) {
    if (r.reg === null) absentes += 1;
    dit(`  table ${String(r.name).padEnd(26)} : ${r.reg === null ? "ABSENTE" : "PRÉSENTE"}`);
  }
  dit(`tables candidates absentes : ${absentes} / ${CANDIDATES.length}`);

  // 2. Aucune table homonyme déjà présente sous un autre nom ?
  const hom = await client.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema='public'
        AND (table_name ILIKE '%followup%' OR table_name ILIKE '%relance%'
             OR table_name ILIKE '%installment%' OR table_name ILIKE '%schedule%'
             OR table_name ILIKE '%echeance%' OR table_name ILIKE '%term%')
      ORDER BY table_name`,
  );
  dit(`tables homonymes (followup/relance/installment/schedule/échéance/term) : ${hom.rowCount}`);
  hom.rows.forEach((r) => dit(`  - ${r.table_name}`));

  // 3. `crm_deals` : colonnes et contraintes réellement stockées.
  const cols = await client.query(
    `SELECT column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema='public' AND table_name='crm_deals' ORDER BY ordinal_position`,
  );
  dit(`crm_deals : ${cols.rowCount} colonnes`);
  const stage = cols.rows.find((r) => r.column_name === "stage");
  dit(`  stage → type=${stage?.data_type} nullable=${stage?.is_nullable} default=${stage?.column_default}`);
  const nextCol = await client.query(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema='public' AND table_name='crm_deals'
        AND column_name IN ('next_followup_on','stage_changed_at','lost_reason','probability')`,
  );
  dit(`  colonnes que 044 aurait pu « ajouter » et qui existent déjà : ${nextCol.rows[0].n}`);

  const cons = await client.query(
    `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE connamespace='public'::regnamespace AND conrelid='public.crm_deals'::regclass
      ORDER BY conname`,
  );
  dit(`crm_deals : ${cons.rowCount} contraintes`);
  cons.rows
    .filter((r) => /stage|check/i.test(r.conname))
    .forEach((r) => dit(`  - ${r.conname} :: ${r.def}`));

  // 4. `erp_documents` : une échéance ou des lignes d'échéancier ?
  const doc = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='erp_documents' ORDER BY ordinal_position`,
  );
  const du = doc.rows.filter((r) => /due|term|schedul|install|paid|amount|total|status|kind|number/.test(r.column_name));
  dit(`erp_documents : ${doc.rowCount} colonnes, dont celles de l'argent et de l'échéance → ${du.map((r) => r.column_name).join(", ")}`);

  // 5. L'outbox : états disponibles et file réellement peuplée ?
  const ob = await client.query(
    `SELECT state, count(*)::int AS n FROM kernel_mail_outbox GROUP BY state ORDER BY state`,
  );
  dit(`kernel_mail_outbox : ${ob.rowCount} états présents, ${ob.rows.reduce((a, r) => a + r.n, 0)} lignes`);
  ob.rows.forEach((r) => dit(`  - ${r.state} : ${r.n}`));
  const col = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='kernel_mail_outbox' ORDER BY ordinal_position`,
  );
  dit(`  colonnes outbox (${col.rowCount}) : ${col.rows.map((r) => r.column_name).join(", ")}`);

  // 6. Volumes des tables d'affaires (comptes seulement, aucune donnée métier lue).
  const vol = await client.query(
    `SELECT (SELECT count(*)::int FROM crm_deals) AS deals,
            (SELECT count(*)::int FROM erp_documents) AS documents,
            (SELECT count(*)::int FROM erp_payments) AS reglements,
            (SELECT count(*)::int FROM kernel_notifications) AS notifications`,
  );
  dit(`volumes : ${JSON.stringify(vol.rows[0])}`);

  // 7. Where le journal en est, pour numéroter la prochaine migration.
  const jm = await client.query(
    `SELECT table_schema, table_name FROM information_schema.tables
      WHERE table_name ILIKE '%migrations%' ORDER BY table_schema, table_name`,
  );
  jm.rows.forEach((r) => dit(`  table de journal : ${r.table_schema}.${r.table_name}`));
  let jr = { rows: [{ n: 0 }] };
  if (jm.rowCount > 0) {
    const f = jm.rows[0];
    jr = await client.query(
      `SELECT count(*)::int AS n, max(id) AS max_id FROM "${f.table_schema}"."${f.table_name}"`,
    ).catch(() => ({ rows: [{ n: -1, max_id: null }] }));
    dit(`journal (${f.table_schema}.${f.table_name}) : ${jr.rows[0].n} enregistrements, max id ${jr.rows[0].max_id}`);
  } else {
    dit("journal : aucune table de migrations trouvée dans ce schéma — dit, pas deviné");
  }

  dit("sonde jouée en lecture seule : aucune instruction INSERT/UPDATE/DELETE/DDL émise");
} catch (e) {
  echecs += 1;
  dit(`ERREUR sonde : ${e?.message ?? String(e)}`);
} finally {
  client.release();
  await pool.end();
}
process.exit(echecs === 0 ? 0 : 1);
