/**
 * Applique la migration 0026 (racine d'atelier par projet — feature 039 / P063 / C-118) sur Neon.
 *
 * Même discipline que les apply-{00XX}.mjs : hachage, application instruction par instruction,
 * enregistrement dans drizzle.__drizzle_migrations, puis VÉRIFICATION RÉELLE en base — et la
 * vérification porte sur les GARDES, pas sur la présence du texte : chaque `CHECK` est éprouvé
 * par une insertion qui DOIT être refusée (code PostgreSQL 23514), et chaque chemin accepté
 * l'est par une insertion réellement écrite puis relue avant suppression.
 *
 * Le découpeur retire les lignes de commentaire et exécute tout bloc non vide (pas de liste de
 * mots-clés) : un `DO $$ … $$` est une instruction à part entière.
 *
 * Résidu : le nombre de lignes de `kernel_projects` est relevé AVANT et APRÈS. Il doit être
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
const MIGRATION_FILE = "drizzle/0026_project_workspace.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const before = await sql.query(`SELECT count(*)::int AS n FROM kernel_projects`);
const rowsBefore = before[0]?.n ?? 0;
console.log(`kernel_projects : ${rowsBefore} lignes AVANT`);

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

// 1. Structure : colonne + deux contraintes, relues dans le catalogue
const col = await sql.query(
  `SELECT column_name, data_type, is_nullable FROM information_schema.columns
   WHERE table_schema='public' AND table_name='kernel_projects' AND column_name='workspace_root'`,
);
if (col.length !== 1) fail("colonne kernel_projects.workspace_root ABSENTE");
else if (col[0].is_nullable !== "YES") fail("workspace_root n'est pas NULLABLE (D4 : NULL = non provisionné)");
else ok(`colonne workspace_root : ${col[0].data_type}, nullable`);

const chks = await sql.query(
  `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conrelid::regclass::text='kernel_projects' AND contype='c'
     AND conname IN ('kernel_projects_workspace_root_not_empty','kernel_projects_workspace_root_absolute')`,
);
const defs = Object.fromEntries(chks.map((r) => [r.conname, r.def]));
for (const name of [
  "kernel_projects_workspace_root_not_empty",
  "kernel_projects_workspace_root_absolute",
]) {
  if (!defs[name]) fail(`CHECK ${name} ABSENT`);
  else ok(`CHECK ${name} : ${defs[name]}`);
}

// 2. Les gardes sont éprouvées en base, pas lues dans un fichier.
//    Un DO-block avec gestionnaire `check_violation` ne laisse AUCUNE ligne : la sous-transaction
//    est annulée quand l'exception est attrapée. Si l'insertion réussissait, le `RAISE` final
//    propage `P0001` et le script le signale comme « garde non appliquée ».
const quote = (v) => `'${v.replace(/'/g, "''")}'`;
const tenant = await sql.query(`SELECT id FROM kernel_tenants ORDER BY id LIMIT 1`);
if (tenant.length === 0) {
  fail("aucun tenant en base : les gardes ne peuvent pas être éprouvées");
} else {
  const tid = tenant[0].id;
  const refuse = async (label, value) => {
    const expr = value === null ? "NULL" : quote(value);
    const block = `DO $$ BEGIN
      INSERT INTO "kernel_projects" ("tenant_id", "slug", "name", "workspace_root")
      VALUES ('${tid}', 'garde-0026', 'Garde 0026', ${expr});
      RAISE EXCEPTION 'GARDE_NON_APPLIQUEE';
    EXCEPTION WHEN check_violation THEN NULL;
    END $$;`;
    try {
      await sql.query(block);
      ok(`refusé : ${label}`);
    } catch (e) {
      const msg = String(e?.message ?? e);
      if (msg.includes("GARDE_NON_APPLIQUEE")) fail(`${label} ACCEPTÉ par la base — garde inopérante`);
      else fail(`${label} : erreur inattendue ${msg.slice(0, 120)}`);
    }
  };
  // `NULL` est accepté par construction ; les trois formes ci-dessous doivent être refusées.
  await refuse("chaîne vide ''", "");
  await refuse("blanc '   '", "   ");
  await refuse("chemin relatif 'atelier/projet'", "atelier/projet");
  await refuse("chemin sans racine " + String.raw`\Users\x`, String.raw`\Users\x`);

  // 3. Les formes acceptées sont réellement écrites, relues, puis supprimées.
  const TMP_SLUG = "tmp-0026-verification";
  const accepted = [String.raw`C:\Users\jerem\Kelyos\atelier\0026`, "/srv/kelyos/atelier/0026"];
  for (const root of accepted) {
    await sql.query(
      `DELETE FROM "kernel_projects" WHERE "tenant_id"='${tid}' AND "slug"='${TMP_SLUG}'`,
    );
    try {
      await sql.query(
        `INSERT INTO "kernel_projects" ("tenant_id", "slug", "name", "workspace_root")
         VALUES ('${tid}', '${TMP_SLUG}', 'Preuve 0026', ${quote(root)})`,
      );
    } catch (e) {
      fail(`chemin absolu ACCEPTABLE refusé (${root}) : ${String(e?.message ?? e).slice(0, 120)}`);
      continue;
    }
    const back = await sql.query(
      `SELECT "workspace_root" FROM "kernel_projects" WHERE "tenant_id"='${tid}' AND "slug"='${TMP_SLUG}'`,
    );
    if (back.length !== 1 || back[0].workspace_root !== root) {
      fail(`relus différent de l'écrit pour ${root} : ${JSON.stringify(back[0] ?? null)}`);
    } else ok(`écrit et relu à l'identique : ${root}`);
  }
  await sql.query(`DELETE FROM "kernel_projects" WHERE "tenant_id"='${tid}' AND "slug"='${TMP_SLUG}'`);
}

// 4. Résidu : la table est dans le même état qu'avant la preuve.
const after = await sql.query(`SELECT count(*)::int AS n FROM kernel_projects`);
const rowsAfter = after[0]?.n ?? 0;
console.log(`kernel_projects : ${rowsAfter} lignes APRÈS`);
if (rowsAfter !== rowsBefore) fail(`RÉSIDU ${rowsAfter - rowsBefore} ligne(s) — la preuve a laissé des traces`);
else ok(`résidu 0 (${rowsBefore} lignes)`);

// 5. Les 3 projets existants restent à NULL : personne n'a deviné une racine à leur place.
const nulls = await sql.query(
  `SELECT count(*)::int AS n FROM kernel_projects WHERE workspace_root IS NULL`,
);
console.log(`projets sans racine (attendu = ${rowsBefore}, décision D4) : ${nulls[0]?.n}`);
if (rowsBefore > 0 && nulls[0]?.n !== rowsBefore) {
  fail("des projets ont reçu une racine sans provisionnement — backfill interdit (D4)");
}

console.log(problems === 0 ? "\n0026 : VÉRIFICATION OK — 100 % des gardes éprouvées" : `\n0026 : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
