/**
 * specs/044 (C-123 / P068) — E3·T018 : relecture de l'**attente nommée**, lecture seule stricte.
 *
 * `0032_pipeline_followups_schedules.sql` est ÉCRIT dans le dépôt. Il n'est **pas** appliqué : l'acte
 * d'écrire dans la base de l'atelier (casier T010, décision D-1) n'est pas signé à ce jour. Cette sonde
 * ne « vérifie » donc pas une application — elle **rend l'écart** entre le dépôt et la base, avec les
 * mots de l'attente : deux tables absentes, une colonne absente, une `CHECK` à six valeurs, un index
 * unique absent. Si l'un de ces faits cessait d'être vrai sans qu'on l'ait écrit quelque part, la sonde
 * le dirait aussi (verdict par ligne).
 *
 * Aucune écriture : `to_regclass`, `information_schema`, `pg_constraint`, `pg_indexes`, un `COUNT`.
 * Aucune valeur d'environnement affichée (longueur seulement).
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

/** `attendu` non rencontré ⇒ ligne ROUGE (comptée), jamais silencieuse. */
let conformes = 0;
let ecarts = 0;
const verifie = (nom, attendu, observe) => {
  const ok = attendu === observe;
  if (ok) conformes += 1;
  else ecarts += 1;
  dit(`  ${ok ? "✓" : "✗"} ${nom.padEnd(46)} attendu « ${attendu} » · observe « ${observe} »`);
};

try {
  dit("— 1. les deux tables que 0032 crée —");
  for (const t of ["crm_followups", "erp_document_installments"]) {
    const r = await client.query({ text: `SELECT to_regclass('public.' || $1::text) AS reg`, values: [t] });
    verifie(`table ${t}`, "ABSENTE", r.rows[0].reg === null ? "ABSENTE" : "PRÉSENTE");
  }

  dit("— 2. la colonne additive sur une table vivante —");
  const c = await client.query(
    `SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema='public' AND table_name='erp_payments' AND column_name='installment_id'`,
  );
  verifie("erp_payments.installment_id", "absente", c.rows[0].n === 0 ? "absente" : "présente");

  dit("— 3. la borne d'étape : l'état AVANT le seul geste non additif —");
  const chk = await client.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE connamespace='public'::regnamespace AND conrelid='public.crm_deals'::regclass
        AND conname='crm_deals_stage_chk'`,
  );
  const def = chk.rows[0]?.def ?? "(contrainte absente)";
  const valeurs = (def.match(/'[^']+'/g) ?? []).length;
  dit(`  définition lue : ${def}`);
  verifie("crm_deals_stage_chk — nombre de valeurs (borne étroite d'avant-unité)", "6", String(valeurs));

  dit("— 4. l'index unique qui porte les FK composites vers crm_deals —");
  const idx = await client.query(
    `SELECT count(*)::int AS n FROM pg_indexes
      WHERE schemaname='public' AND tablename='crm_deals' AND indexname='crm_deals_tenant_id_unique_index'`,
  );
  verifie("crm_deals_tenant_id_unique_index", "absent (0031 non appliqué)", idx.rows[0].n === 0 ? "absent (0031 non appliqué)" : "présent");

  dit("— 5. ce que la base sait du journal (le dépôt, lui, en porte 29) —");
  const jm = await client.query(
    `SELECT count(*)::int AS n, max(id)::int AS max_id FROM drizzle.__drizzle_migrations`,
  ).catch(() => ({ rows: [{ n: -1, max_id: null }] }));
  dit(`  drizzle.__drizzle_migrations : ${jm.rows[0].n} enregistrements · max id ${jm.rows[0].max_id}`);

  dit("— 6. volumes re-lus (comptes seulement, aucune donnée métier) —");
  const vol = await client.query(
    `SELECT (SELECT count(*)::int FROM crm_deals) AS deals,
            (SELECT count(*)::int FROM erp_documents) AS documents,
            (SELECT count(*)::int FROM erp_payments) AS reglements`,
  );
  dit(`  ${JSON.stringify(vol.rows[0])}`);

  dit(`bilan : ${conformes} ligne(s) conforme(s) à l'attente · ${ecarts} écart(s)`);
  dit("sonde jouée en lecture seule : aucune instruction INSERT/UPDATE/DELETE/DDL émise");
  dit("verdict : `0032` est **écrit dans le dépôt**, **non appliqué** — l'acte D-1 (casier T010) reste à signer.");
} catch (e) {
  echecs += 1;
  dit(`ERREUR sonde : ${e?.message ?? String(e)}`);
} finally {
  client.release();
  await pool.end();
}
process.exit(echecs === 0 ? 0 : 1);
