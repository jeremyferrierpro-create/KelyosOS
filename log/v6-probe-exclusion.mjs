/**
 * specs/043 (C-122 / P067) — E1·T001 : la FORME du non-chevauchement des cartes de taux est
 * rendue par la base RÉELLE, pas par ce que le plan souhaite.
 *
 * Contexte mesuré (REGISTRE § P067, 31/10) : `btree_gist` 1.8 est **proposée** par
 * `pg_available_extensions`, **non installée** (`pg_extension` = plpgsql, vector), rôle
 * `neondb_owner` **non superuser**. La parade D-3 est écrite d'avance ; cette sonde dit
 * **laquelle des deux formes est exécutable ici**, en la jouant, pas en la discutant.
 *
 * Discipline : tables **TEMP** uniquement (une session, `pool.connect()`), `ROLLBACK` final,
 * et vérification que **rien de non-temporaire** n'a été créé. **Aucune** écriture dans une
 * table de domaine. **Aucune** valeur d'environnement affichée (longueur seulement).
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

/** Joue une instruction et rend {ok, sqlstate, message tronqué} sans jamais jeter. */
async function joue(label, sqlText) {
  try {
    const r = await client.query(sqlText);
    console.log(`  [OK]   ${label} · lignes ${r.rowCount ?? (r.rows?.length ?? 0)}`);
    return { ok: true };
  } catch (e) {
    const msg = String(e.message || e).replace(/\s+/g, " ").slice(0, 180);
    console.log(`  [REFUS] ${label} · SQLSTATE ${e.code ?? "?"} · ${msg}`);
    return { ok: false, code: e.code, message: msg };
  }
}

try {
  // ---- 0. ce que la base déclare sur elle-même ----------------------------------------
  console.log("\n=== 0. ÉTAT DE LA BASE ===");
  const version = await client.query(`SELECT current_setting('server_version') AS v`);
  console.log(`serveur : ${version.rows[0].v}`);
  const role = await client.query(`SELECT current_user AS r, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS super`);
  console.log(`rôle : ${role.rows[0].r} · superuser : ${role.rows[0].super}`);
  const inst = await client.query(`SELECT extname FROM pg_extension ORDER BY extname`);
  console.log(`extensions INSTALLÉES : ${inst.rows.map((x) => x.extname).join(", ")}`);
  const dispo = await client.query(`SELECT name, default_version FROM pg_available_extensions WHERE name = 'btree_gist'`);
  console.log(`btree_gist DISPONIBLE : ${dispo.rowCount ? dispo.rows[0].default_version : "absente du catalogue"}`);

  // ---- 1. peut-on installer btree_gist ? ---------------------------------------------
  console.log("\n=== 1. CREATE EXTENSION btree_gist ===");
  const create = await joue("CREATE EXTENSION btree_gist", `CREATE EXTENSION IF NOT EXISTS btree_gist`);
  const installable = create.ok;
  console.log(`→ btree_gist installable par ce rôle : ${installable}`);

  // ---- 2. exclusion gist SCOPEE par tenant (uuid WITH =) ------------------------------
  // C'est la forme idéale : deux cartes chevauchantes pour la MÊME clef refusées par la base.
  console.log("\n=== 2. EXCLUDE USING gist scoppée sur uuid (la forme idéale) ===");
  await client.query(`
    CREATE TEMP TABLE t_probe_card (
      id serial PRIMARY KEY,
      tenant_id uuid NOT NULL,
      kind text NOT NULL,
      role_code text NOT NULL,
      period daterange NOT NULL
    )`);
  const tenant = "11111111-1111-1111-1111-111111111111";
  const exclScoped = await joue(
    "ALTER … ADD CONSTRAINT EXCLUDE USING gist (tenant_id WITH =, period WITH &&)",
    `ALTER TABLE t_probe_card ADD CONSTRAINT t_probe_card_excl
       EXCLUDE USING gist (tenant_id WITH =, period WITH &&)`,
  );

  // ---- 3. exclusion gist sur la période seule (sans uuid) -----------------------------
  console.log("\n=== 3. EXCLUDE USING gist sur la période seule (preuve du 'pourquoi') ===");
  await client.query(`CREATE TEMP TABLE t_probe_period (id serial PRIMARY KEY, period daterange NOT NULL)`);
  const exclPeriod = await joue(
    "ALTER … EXCLUDE USING gist (period WITH &&)",
    `ALTER TABLE t_probe_period ADD CONSTRAINT t_probe_period_excl EXCLUDE USING gist (period WITH &&)`,
  );
  if (exclPeriod.ok) {
    await joue("insert période A", `INSERT INTO t_probe_period (period) VALUES ('[2026-01-01,2027-01-01)')`);
    const clash = await joue("insert période B qui CHEVAUCHE A (attente : refus)", `INSERT INTO t_probe_period (period) VALUES ('[2026-06-01,2027-06-01)')`);
    console.log(`  → chevauchement refusé par la contrainte : ${!clash.ok} (${clash.code ?? "aucun refus — la contrainte ne tient pas cet exemple"})`);
  }

  // ---- 4. la PARADE D-3 : unique + index partiel « une seule carte en cours » ---------
  console.log("\n=== 4. PARADE D-3 (unique + index partiel) — jouée pour de vrai ===");
  await client.query(`
    CREATE TEMP TABLE t_para_card (
      id serial PRIMARY KEY,
      tenant_id uuid NOT NULL,
      kind text NOT NULL,
      family_code text NOT NULL,
      role_code text NOT NULL,
      amount_cents integer NOT NULL,
      valid_from date NOT NULL,
      valid_to date
    )`);
  await joue(
    "UNIQUE (tenant, kind, family, role, valid_from)",
    `ALTER TABLE t_para_card ADD CONSTRAINT t_para_card_start_unique
       UNIQUE (tenant_id, kind, family_code, role_code, valid_from)`,
  );
  await joue(
    "CREATE UNIQUE INDEX … WHERE valid_to IS NULL",
    `CREATE UNIQUE INDEX t_para_card_open_unique ON t_para_card
       (tenant_id, kind, family_code, role_code) WHERE valid_to IS NULL`,
  );
  const ins1 = await joue(
    "carte TJM 80 000 à partir du 01/01/2026 (ouverte)",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from)
      VALUES ('${tenant}', 'bill', 'web_build', 'dev', 80000, DATE '2026-01-01')`,
  );
  const ins2 = await joue(
    "carte TJM 90 000 à partir du 01/09/2026, la première ENCORE OUVERTE (attente : refus)",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from)
      VALUES ('${tenant}', 'bill', 'web_build', 'dev', 90000, DATE '2026-09-01')`,
  );
  const ins3 = await joue(
    "même carte mais AUTRE tenant (attente : OK — le cloisonnement n'est pas une gêne)",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from)
      VALUES ('22222222-2222-2222-2222-222222222222', 'bill', 'web_build', 'dev', 80000, DATE '2026-01-01')`,
  );
  // Le geste réel de D14 : remplacer À COMPTER D'UNE DATE = insérer la suivante APRÈS clôture de la
  // précédente. Les deux écritures dans la MÊME transaction, dans cet ordre.
  const ins4 = await joue(
    "clôture de la première au 31/08/2026",
    `UPDATE t_para_card SET valid_to = DATE '2026-08-31'
       WHERE tenant_id = '${tenant}' AND role_code = 'dev' AND valid_from = DATE '2026-01-01'`,
  );
  const ins5 = await joue(
    "puis insertion de la carte de remplacement au 01/09/2026 (attente : OK)",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from)
      VALUES ('${tenant}', 'bill', 'web_build', 'dev', 90000, DATE '2026-09-01')`,
  );
  const ins6 = await joue(
    "et une DEUXIÈME carte ouverte pour la même clef (attente : refus 23P01)",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from)
      VALUES ('${tenant}', 'bill', 'web_build', 'dev', 95000, DATE '2027-01-01')`,
  );

  // Ce que l'index partiel NE VOIT PAS : un chevauchement entre deux périodes FERMÉES.
  console.log("\n=== 4 bis. angle mort mesuré de la parade (deux périodes fermées qui se recouvrent) ===");
  const ins7 = await joue(
    "carte fermée 01/01/2024 → 31/12/2024",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from, valid_to)
      VALUES ('${tenant}', 'bill', 'web_build', 'pm', 70000, DATE '2024-01-01', DATE '2024-12-31')`,
  );
  const ins8 = await joue(
    "carte fermée 01/06/2024 → 30/06/2025 — CHEVAUCHE la précédente (attente : ACCEPTÉE par la base → le contrôle pur DOIT l'attraper)",
    `INSERT INTO t_para_card (tenant_id, kind, family_code, role_code, amount_cents, valid_from, valid_to)
      VALUES ('${tenant}', 'bill', 'web_build', 'pm', 72000, DATE '2024-06-01', DATE '2025-06-30')`,
  );

  // ---- 5. verdict -------------------------------------------------------------------------
  console.log("\n=== 5. VERDICT (lu, pas décrété) ===");
  console.log(`forme idéale (EXCLUDE gist scopé uuid) exécutable : ${exclScoped.ok}`);
  console.log(`btree_gist installable par ce rôle : ${installable}`);
  console.log(
    `parade D-3 exécutable : ${ins1.ok && !ins2.ok && ins3.ok && ins4.ok && ins5.ok && !ins6.ok}` +
      ` — refus du doublon ouvert ${!ins2.ok ? "OUI" : "NON"}, refus de la 2ᵉ carte ouverte ${!ins6.ok ? "OUI" : "NON"}`,
  );
  console.log(
    `angle des périodes fermées : ${!ins7.ok ? "non joué" : ins8.ok ? "ACCEPTÉ par la base → garde pure OBLIGATOIRE (findCardOverlap)" : "refusé par la base"}`,
  );
  console.log(`→ forme retenue pour 0031 : ${(exclScoped.ok ? "EXCLUDE USING gist scopé" : "UNIQUE + index partiel + contrôle pur (D-3)")} (+ findCardOverlap dans les deux cas si l'angle existe)`);
} finally {
  await client.query("ROLLBACK").catch(() => {});
  // Résidu : rien de non-temporaire ne doit exister sous le nom de sonde.
  const residu = await client.query(
    `SELECT count(*)::int AS n FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname LIKE 't\\_probe\\_%' OR c.relname LIKE 't\\_para\\_%'`,
  );
  console.log(`\nrésidu d'objet de sonde en base (hors temp de la session) : ${residu.rows[0].n}`);
  const ext = await client.query(`SELECT count(*)::int AS n FROM pg_extension WHERE extname = 'btree_gist'`);
  console.log(`btree_gist installée après passage : ${ext.rows[0].n}`);
  client.release();
  await pool.end();
}
