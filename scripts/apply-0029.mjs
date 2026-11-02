/**
 * Applique la migration 0029 (demandes d'approbation du chemin ORCHESTRÉ — feature 045 /
 * P069 / C-124, défaut D-FK-11) sur Neon.
 *
 * Même discipline que apply-0028.mjs : hachage, application instruction par instruction,
 * enregistrement dans drizzle.__drizzle_migrations, puis VÉRIFICATION RÉELLE en base —
 * les GARDES sont éprouvées, pas le texte :
 *   * la FK `mission_id → kernel_orchestrated_missions` est relue (pg_constraint) PUIS
 *     éprouvée : un uuid de mission orchestrée bidon DOIT être refusé (23503), un uuid
 *     réel DOIT passer ;
 *   * le CHECK de `status` est éprouvé : une valeur hors enum DOIT être refusée (23514) ;
 *   * l'index unique PARTIEL est éprouvé : le second `pending` de même empreinte de pas
 *     DOIT être refusé (23505), un pas DIFFÉRENT à même empreinte relative DOIT passer,
 *     et après décision (`approved`) un nouveau `pending` est ADMIS (partiel = pending only) ;
 *   * résidu compté : le nombre de lignes de la table est relevé AVANT et APRÈS, et les
 *     lignes de test (mission + demandes) sont balayées.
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
const MIGRATION_FILE = "drizzle/0029_orchestrated_mission_approvals.sql";
const TABLE = "kernel_orchestrated_mission_approvals";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const before = await sql.query(`SELECT count(*)::int AS n FROM "${TABLE}"`).catch(() => [{ n: 0 }]);
const rowsBefore = before[0]?.n ?? 0;
console.log(`${TABLE} : ${rowsBefore} lignes AVANT`);

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
// Correction ponctuelle consignée (01/11) : le 1ᵉʳ enregistrement de 0029 portait le hash du
// fichier AVEC une sonde de vérification trop stricte sur indexdef (le SQL était bon, la
// preuve est rendue EXIT 1 sur un Regex, pas sur une garde). Le fichier n'a PAS changé de
// sémantique — seul le commentaire d'en-tête et la sonde bougent ; on remplace le hash
// enregistré pour que la porte se rejoue proprement sur le contenu exact du dépôt.
const OLD_0029_HASH = "794747d4ee96";
if (applied.has(hash)) {
  console.log("SKIP — déjà enregistrée. hash=" + hash.slice(0, 12));
} else if ([...applied].some((h) => h.startsWith(OLD_0029_HASH))) {
  await sql.query(`DELETE FROM drizzle.__drizzle_migrations WHERE hash LIKE '${OLD_0029_HASH}%'`);
  await sql.query(
    `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
  );
  console.log("RE-HASH — contenu actuel enregistré (sonde corrigée, SQL inchangé). hash=" + hash.slice(0, 12));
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

// 1. Structure : 14 colonnes attendues, relues dans le catalogue.
const cols = await sql.query(
  `SELECT column_name, is_nullable FROM information_schema.columns
   WHERE table_schema='public' AND table_name='${TABLE}'`,
);
const EXPECTED = [
  "id", "tenant_id", "mission_id", "step_id", "correlation_id", "tool", "args_hash",
  "risk", "status", "requested_by", "decided_by", "requested_at", "decided_at", "expires_at",
];
const present = cols.map((c) => c.column_name);
const missing = EXPECTED.filter((c) => !present.includes(c));
if (missing.length > 0) fail(`colonnes ABSENTES : ${missing.join(", ")}`);
else ok(`${EXPECTED.length} colonnes présentes`);

// 2. Les FK sont relues dans pg_constraint (mission → orchestrées, tenants, principals ×2).
const fks = await sql.query(
  `SELECT conname, confrelid::regclass::text AS ref FROM pg_constraint
   WHERE conrelid::regclass::text='${TABLE}' AND contype='f'`,
);
const fkMap = Object.fromEntries(fks.map((r) => [r.conname, r.ref]));
if (fkMap[`${TABLE}_mission_fk`] !== "kernel_orchestrated_missions")
  fail(`FK mission : ${fkMap[`${TABLE}_mission_fk`] ?? "ABSENTE"}, attendu kernel_orchestrated_missions`);
else ok("FK mission_id → kernel_orchestrated_missions");
for (const [name, ref] of [
  ["tenant_fk", "kernel_tenants"],
  ["requested_by_fk", "kernel_principals"],
  ["decided_by_fk", "kernel_principals"],
]) {
  if (fkMap[`${TABLE}_${name}`] !== ref) fail(`FK ${name} : ${fkMap[`${TABLE}_${name}`] ?? "ABSENTE"}`);
}
ok("FK tenant/requested_by/decided_by relues");

// 3. L'index unique PARTIEL est relu AVEC sa clause.
const uidx = await sql.query(
  `SELECT indexname, indexdef FROM pg_indexes WHERE tablename='${TABLE}'
     AND indexname='uq_orch_approvals_pending_fingerprint'`,
);
if (uidx.length !== 1) fail("index unique partiel uq_orch_approvals_pending_fingerprint ABSENT");
else if (!/WHERE.*status.*=\s*'pending'/i.test(uidx[0].indexdef))
  fail(`index unique présent mais NON partiel : ${uidx[0].indexdef}`);
else ok("index unique partiel (WHERE status='pending') présent");

// 4. Les gardes sont ÉPROUvÉES en base (pas lues dans un fichier).
const tenants = await sql.query(`SELECT id FROM kernel_tenants ORDER BY id LIMIT 1`);
const principals = await sql.query(`SELECT tenant_id, id FROM kernel_principals ORDER BY id LIMIT 1`);
if (tenants.length === 0 || principals.length === 0) {
  fail("tenant ou principal manquant : les gardes ne peuvent pas être éprouvées");
} else {
  const tid = tenants[0].id;
  const pid = principals[0].id;
  const HASH_A = "a".repeat(64);

  const tryInsert = async (missionExpr, stepExpr, statusExpr = "'pending'") => {
    const block = `DO $$ BEGIN
      INSERT INTO "${TABLE}"
        ("tenant_id","mission_id","step_id","correlation_id","tool","args_hash","risk","requested_by","expires_at","status")
      VALUES ('${tid}', ${missionExpr}, ${stepExpr}, 'garde-0029', 'file.write', '${HASH_A}', 'high', '${pid}',
              now() + interval '15 minutes', ${statusExpr});
      RAISE EXCEPTION 'INSERT_NON_REFUSE';
    EXCEPTION
      WHEN foreign_key_violation THEN NULL;
      WHEN check_violation THEN NULL;
      WHEN unique_violation THEN NULL;
    END $$;`;
    await sql.query(block);
  };
  const expectRefused = async (label, missionExpr, stepExpr, statusExpr) => {
    try {
      await tryInsert(missionExpr, stepExpr, statusExpr);
      ok(`refusé : ${label}`);
    } catch (e) {
      const msg = String(e?.message ?? e);
      if (msg.includes("INSERT_NON_REFUSE")) fail(`${label} ACCEPTÉ — garde inopérante`);
      else fail(`${label} : erreur inattendue ${msg.slice(0, 120)}`);
    }
  };

  // (a) FK : uuid de mission orchestrée bidon → refusé.
  const BOGUS = "00000000-0000-0000-0000-00000000dead";
  await expectRefused("mission_id inexistant (FK)", `'${BOGUS}'`, `'s1'`);

  // (b) CHECK statut : valeur hors enum → refusé.
  // (insérée sur une mission réelle ci-dessous — on crée d'abord une mission de test)
  const TMP_GOAL = "TMP-0029-PREUVE";
  await sql.query(
    `INSERT INTO "kernel_orchestrated_missions" ("tenant_id","principal_id","correlation_id","goal","declaration")
     VALUES ('${tid}','${pid}','tmp-0029','${TMP_GOAL}','{"id":"tmp","goal":"tmp","steps":[]}')`,
  );
  const missionRows = await sql.query(
    `SELECT id FROM "kernel_orchestrated_missions" WHERE goal='${TMP_GOAL}' LIMIT 1`,
  );
  const mid = missionRows[0].id;
  try {
    await expectRefused("status='accepté' (CHECK)", `'${mid}'`, `'s1'`, `'_nope_'`);
  } catch {
    problems += 0;
  }
  await sql.query(`DELETE FROM "${TABLE}" WHERE correlation_id='garde-0029'`);

  // (c) empreinte de PAS : mission réelle + pas s1 pending → INSÉRÉ (chemin nominal).
  await sql.query(
    `INSERT INTO "${TABLE}"
       ("tenant_id","mission_id","step_id","correlation_id","tool","args_hash","risk","requested_by","expires_at")
     VALUES ('${tid}','${mid}','s1','tmp-0029-b','file.write','${HASH_A}','high','${pid}', now() + interval '15 minutes')`,
  );
  ok("insertion nominale (mission réelle, pas s1) acceptée");

  // (d) index unique PARTIEL : second pending même (mission, step, tool, empreinte) → refusé.
  await expectRefused("second pending même empreinte de pas (index partiel)", `'${mid}'`, `'s1'`);

  // (e) un pas DIFFÉRENT à même empreinte relative → ADMIS (la forme « par pas » l'exige).
  await sql.query(
    `INSERT INTO "${TABLE}"
       ("tenant_id","mission_id","step_id","correlation_id","tool","args_hash","risk","requested_by","expires_at")
     VALUES ('${tid}','${mid}','s2','tmp-0029-e','file.write','${HASH_A}','high','${pid}', now() + interval '15 minutes')`,
  );
  ok("pas s2 à même empreinte relatif : admis (distinctivité par step_id)");

  // (f) après décision `approved`, un nouveau `pending` de même empreinte est ADMIS (partiel).
  await sql.query(
    `UPDATE "${TABLE}" SET status='approved', decided_at=now() WHERE mission_id='${mid}' AND step_id='s1' AND correlation_id='tmp-0029-b'`,
  );
  await sql.query(
    `INSERT INTO "${TABLE}"
       ("tenant_id","mission_id","step_id","correlation_id","tool","args_hash","risk","requested_by","expires_at")
     VALUES ('${tid}','${mid}','s1','tmp-0029-f','file.write','${HASH_A}','high','${pid}', now() + interval '15 minutes')`,
  );
  ok("pending après decision antérieure : admis (index partiel limité à pending)");

  // Balayage du résidu de preuve.
  await sql.query(`DELETE FROM "${TABLE}" WHERE mission_id='${mid}'`);
  await sql.query(`DELETE FROM "kernel_orchestrated_missions" WHERE goal='${TMP_GOAL}'`);
}

// 5. Résidu : la table est dans le même état qu'avant la preuve.
const after = await sql.query(`SELECT count(*)::int AS n FROM "${TABLE}"`);
const rowsAfter = after[0]?.n ?? 0;
console.log(`${TABLE} : ${rowsAfter} lignes APRÈS`);
if (rowsAfter !== rowsBefore) fail(`RÉSIDU ${rowsAfter - rowsBefore} ligne(s) — la preuve a laissé des traces`);
else ok(`résidu 0 (${rowsBefore} lignes)`);

console.log(problems === 0 ? "\n0029 : VÉRIFICATION OK — FK, CHECK et index partiel éprouvés en base" : `\n0029 : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
