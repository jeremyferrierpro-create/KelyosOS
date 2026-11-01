/**
 * Applique la migration 0028 (ancre mission DIRECTE → projet — feature 039 / P063 / C-118,
 * défaut D-FK-12) sur Neon.
 *
 * Même discipline que apply-0027.mjs : hachage, application instruction par instruction,
 * enregistrement dans drizzle.__drizzle_migrations, puis VÉRIFICATION RÉELLE en base — et la
 * vérification porte sur les GARDES, pas sur la présence du texte :
 *   * la colonne `kernel_project_id` est relue (uuid, NULLABLE) ;
 *   * la FK vers `kernel_projects` est relue dans pg_constraint (contype='f') ;
 *   * la FK est ÉPROUvÉE : un `kernel_project_id` bidon DOIT être refusé (23503), NULL et un
 *     id réel DOIVENT passer. Les refus sont joués dans un bloc `DO $$ … EXCEPTION WHEN
 *     foreign_key_violation` pour que la sous-transaction annule la ligne → résidu 0.
 *
 * Différence avec 0027 : la table cible est `kernel_missions` (chemin direct Phase 2/3), dont
 * l'insert minimale est (tenant_id, principal_id, correlation_id, request) — `state` a une
 * valeur par défaut 'queued'. Le test d'épreuve écrit donc `request`, pas `goal`/`declaration`.
 *
 * Résidu : le nombre de lignes de `kernel_missions` est relevé AVANT et APRÈS ; il doit être
 * identique — une preuve qui laisse des traces n'est pas une preuve.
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
const MIGRATION_FILE = "drizzle/0028_direct_mission_project.sql";
const TABLE = "kernel_missions";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const before = await sql.query(`SELECT count(*)::int AS n FROM "${TABLE}"`);
const rowsBefore = before[0]?.n ?? 0;
console.log(`${TABLE} : ${rowsBefore} lignes AVANT`);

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
const ok = (msg) => console.log("  ✓ " + msg);

// 1. Structure : colonne uuid NULLABLE, relue dans le catalogue.
const col = await sql.query(
  `SELECT column_name, data_type, is_nullable FROM information_schema.columns
   WHERE table_schema='public' AND table_name='${TABLE}' AND column_name='kernel_project_id'`,
);
if (col.length !== 1) fail(`colonne ${TABLE}.kernel_project_id ABSENTE`);
else if (col[0].is_nullable !== "YES") fail("kernel_project_id n'est pas NULLABLE (rétro-compat exige NULL)");
else if (col[0].data_type !== "uuid") fail(`kernel_project_id de type ${col[0].data_type}, attendu uuid`);
else ok(`colonne kernel_project_id : ${col[0].data_type}, nullable`);

// 2. La FK vers kernel_projects est relue dans pg_constraint.
const fk = await sql.query(
  `SELECT conname, confrelid::regclass::text AS ref, condeferrable, convalidated
   FROM pg_constraint
   WHERE conrelid::regclass::text='${TABLE}' AND contype='f'
     AND conname='${TABLE}_kernel_project_id_fkey'`,
);
if (fk.length !== 1) fail(`FK ${TABLE}_kernel_project_id_fkey ABSENTE`);
else if (fk[0].ref !== "kernel_projects") fail(`FK pointe ${fk[0].ref}, attendu kernel_projects`);
else ok(`FK kernel_project_id → ${fk[0].ref} (validée=${fk[0].convalidated})`);

// 3. L'index de jointure tenant/projet est relu.
const idx = await sql.query(
  `SELECT indexname FROM pg_indexes WHERE tablename='${TABLE}' AND indexname='idx_kernel_missions_tenant_project'`,
);
if (idx.length !== 1) fail("index idx_kernel_missions_tenant_project ABSENT");
else ok("index idx_kernel_missions_tenant_project présent");

// 4. La FK est ÉPROUvÉE en base (pas lue dans un fichier).
const tenants = await sql.query(`SELECT id FROM kernel_tenants ORDER BY id LIMIT 1`);
const principals = await sql.query(
  `SELECT tenant_id, id FROM kernel_principals ORDER BY id LIMIT 1`,
);
const projects = await sql.query(
  `SELECT p.tenant_id, p.id FROM kernel_projects p
   JOIN kernel_tenants t ON t.id = p.tenant_id ORDER BY p.id LIMIT 1`,
);
if (tenants.length === 0 || principals.length === 0) {
  fail("tenant ou principal manquant : la FK ne peut pas être éprouvée");
} else {
  const tid = tenants[0].id;
  const pid = principals[0].id;

  // Une ligne minimale, avec un kernel_project_id fourni par l'appelant. Le bloc DO avec
  // gestionnaire `foreign_key_violation` annule la sous-transaction → aucun résidu si refus.
  const tryInsert = async (colExpr) => {
    const block = `DO $$ BEGIN
      INSERT INTO "${TABLE}"
        ("tenant_id", "principal_id", "correlation_id", "request", "kernel_project_id")
      VALUES ('${tid}', '${pid}', 'garde-0028', 'Garde 0028', ${colExpr});
      RAISE EXCEPTION 'INSERT_NON_REFUSE';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END $$;`;
    await sql.query(block);
  };

  const expectRefused = async (label, colExpr) => {
    try {
      await tryInsert(colExpr);
      ok(`refusé : ${label}`);
    } catch (e) {
      const msg = String(e?.message ?? e);
      if (msg.includes("INSERT_NON_REFUSE")) fail(`${label} ACCEPTÉ par la base — FK inopérante`);
      else fail(`${label} : erreur inattendue ${msg.slice(0, 120)}`);
    }
  };

  // (a) uuid bidon (bien formé, absent de kernel_projects) → la FK DOIT refuser.
  const BOGUS = "00000000-0000-0000-0000-00000000dead";
  await expectRefused("uuid inexistant " + BOGUS, `'${BOGUS}'`);

  // (b) NULL accepté — la rétro-compat l'exige (mission sans projet).
  const TMP_CORR = "tmp-0028-preuve";
  const insertNull = async () => {
    await sql.query(
      `INSERT INTO "${TABLE}"
         ("tenant_id","principal_id","correlation_id","request","kernel_project_id")
       VALUES ('${tid}','${pid}','${TMP_CORR}','Preuve 0028 NULL', NULL)`,
    );
  };
  const insertReal = async (projId) => {
    await sql.query(
      `INSERT INTO "${TABLE}"
         ("tenant_id","principal_id","correlation_id","request","kernel_project_id")
       VALUES ('${tid}','${pid}','${TMP_CORR}','Preuve 0028 réel','${projId}')`,
    );
  };

  try {
    await insertNull();
    const back = await sql.query(
      `SELECT kernel_project_id FROM "${TABLE}" WHERE correlation_id='${TMP_CORR}' LIMIT 1`,
    );
    if (back.length === 1 && back[0].kernel_project_id === null) ok("NULL accepté (mission sans projet)");
    else fail(`NULL : relu ${JSON.stringify(back[0] ?? null)}, attendu une ligne à kernel_project_id NULL`);
  } catch (e) {
    fail(`NULL REFUSÉ — contredit la rétro-compat : ${String(e?.message ?? e).slice(0, 120)}`);
  } finally {
    await sql.query(`DELETE FROM "${TABLE}" WHERE correlation_id='${TMP_CORR}'`);
  }

  // (c) uuid RÉEL accepté (FK vers un projet existant).
  if (projects.length === 1) {
    const realProj = projects[0].id;
    try {
      await insertReal(realProj);
      const back = await sql.query(
        `SELECT kernel_project_id FROM "${TABLE}" WHERE correlation_id='${TMP_CORR}' LIMIT 1`,
      );
      if (back.length === 1 && back[0].kernel_project_id === realProj) ok(`uuid réel accepté et relu : ${realProj}`);
      else fail(`uuid réel : relu ${JSON.stringify(back[0] ?? null)}`);
    } catch (e) {
      fail(`uuid RÉEL refusé à tort : ${String(e?.message ?? e).slice(0, 120)}`);
    } finally {
      await sql.query(`DELETE FROM "${TABLE}" WHERE correlation_id='${TMP_CORR}'`);
    }
  } else {
    console.log("  · aucun projet en base — cas (c) non éprouvé (attendu si atelier vide)");
  }
}

// 5. Résidu : la table est dans le même état qu'avant la preuve.
const after = await sql.query(`SELECT count(*)::int AS n FROM "${TABLE}"`);
const rowsAfter = after[0]?.n ?? 0;
console.log(`${TABLE} : ${rowsAfter} lignes APRÈS`);
if (rowsAfter !== rowsBefore) fail(`RÉSIDU ${rowsAfter - rowsBefore} ligne(s) — la preuve a laissé des traces`);
else ok(`résidu 0 (${rowsBefore} lignes)`);

console.log(problems === 0 ? "\n0028 : VÉRIFICATION OK — FK éprouvée en base" : `\n0028 : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
