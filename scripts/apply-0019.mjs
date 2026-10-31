/**
 * Applique la migration 0019 (Production gouvernée : livrables, entrées de temps,
 * historique d'états) sur Neon. Même discipline que `apply-0018.mjs` : hachage du fichier,
 * refus de rejouer un hachage déjà enregistré, application instruction par instruction
 * (Neon HTTP est mono-instruction), enregistrement dans `drizzle.__drizzle_migrations`,
 * puis VÉRIFICATION RÉELLE — colonnes, clés composites et leurs règles de suppression,
 * CHECK (dont la FK TRIO de cohérence livrable↔projet), index uniques additifs, portées.
 *
 * ADDITIF : trois tables nouvelles, deux index uniques sur des tables EXISTANTES (cibles de
 * clés composites — aucun objet existant modifié ni supprimé), six index, deux grants
 * additifs. `drizzle/meta/_journal.json` n'est pas touché.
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
const MIGRATION_FILE = "drizzle/0019_production_governed.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql`SELECT hash FROM drizzle.__drizzle_migrations`;
const applied = new Set(existing.map((r) => r.hash));
// Un hachage déjà enregistré ne DISPENSE plus de vérifier : c'est la relecture de l'effet
// réel en base qui prouve la migration, pas l'écriture au journal. Le bloc reste donc
// rejouable à l'infini, et un `SKIP` muet qui sortirait avant la vérification serait une
// preuve abandonnée.
const alreadyRecorded = applied.has(hash);
if (alreadyRecorded) {
  console.log("SKIP — déjà enregistrée, VÉRIFICATION quand même. hash=" + hash.slice(0, 12));
} else {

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

}

// --- Vérification réelle ---------------------------------------------------
const TABLES = ["prd_deliverables", "prd_time_entries", "prd_deliverable_events"];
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
  for (const i of idx) console.log(`INDEX[${table}] ${i.indexname} :: ${i.indexdef}`);
}

// Les attendus structurels, VÉRIFIÉS et non supposés : une clé composite absente rendrait
// un rattachement cross-tenant (ou cross-projet) écrivable, et la migration serait un
// échec que seule une relecture attentive verrait. La comparaison est faite par fragments
// SIGNIFIANTS (colonnes composées, cible, règle de suppression) et non sur la chaîne
// exacte de `pg_get_constraintdef`, que PostgreSQL normalise à sa façon.
const EXPECTED = [
  { table: "prd_deliverables", name: "prd_deliverables_project_fk", must: ["FOREIGN KEY (tenant_id, kernel_project_id)", "kernel_projects(tenant_id, id)", "ON DELETE CASCADE"] },
  { table: "prd_deliverables", name: "prd_deliverables_artifact_fk", must: ["FOREIGN KEY (tenant_id, artifact_id)", "artifacts(tenant_id, id)", "ON DELETE SET NULL"] },
  { table: "prd_deliverables", name: "prd_deliverables_state_chk", must: ["state"] },
  { table: "prd_deliverables", name: "prd_deliverables_title_chk", must: ["char_length((title)::text) >= 1", "char_length((title)::text) <= 200"] },
  // La promesse du trio : une entrée de temps ne peut pas pointer le livrable d'un autre
  // projet. C'est LA contrainte qui distingue une isolation dite d'une isolation tenue.
  { table: "prd_time_entries", name: "prd_time_entries_deliverable_fk", must: ["FOREIGN KEY (tenant_id, kernel_project_id, deliverable_id)", "prd_deliverables(tenant_id, kernel_project_id, id)", "ON DELETE CASCADE"] },
  { table: "prd_time_entries", name: "prd_time_entries_project_fk", must: ["FOREIGN KEY (tenant_id, kernel_project_id)", "kernel_projects(tenant_id, id)", "ON DELETE CASCADE"] },
  { table: "prd_time_entries", name: "prd_time_entries_minutes_chk", must: ["minutes_int"] },
  { table: "prd_deliverable_events", name: "prd_deliverable_events_deliverable_fk", must: ["FOREIGN KEY (tenant_id, deliverable_id)", "prd_deliverables(tenant_id, id)", "ON DELETE CASCADE"] },
];
const found = await sql.query(
  `SELECT conrelid::regclass::text AS tbl, conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conname = ANY(ARRAY['prd_deliverables_project_fk','prd_deliverables_artifact_fk','prd_deliverables_state_chk','prd_deliverables_title_chk','prd_time_entries_deliverable_fk','prd_time_entries_project_fk','prd_time_entries_minutes_chk','prd_deliverable_events_deliverable_fk'])`,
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

// Les deux index uniques ADDITIFS sur des tables existantes : sans eux, les clés composites
// ci-dessus n'auraient pu être créées. Ils ne modifient aucun objet préexistant.
const targetUniques = await sql.query(
  `SELECT tablename, indexname FROM pg_indexes WHERE schemaname='public'
     AND indexname IN ('kernel_projects_tenant_id_unique','artifacts_tenant_id_unique')`,
);
console.log("TARGET_UNIQUE_INDEXES:", targetUniques.map((u) => `${u.tablename}.${u.indexname}`).join(", "));
if (targetUniques.length !== 2) {
  console.error("INDEX UNIQUE CIBLE ABSENT : l'isolation composite n'est pas tenue en base.");
  problems += 1;
}

const uniques = await sql.query(
  `SELECT indexname FROM pg_indexes WHERE schemaname='public'
     AND indexname IN ('prd_deliverables_tenant_id_unique','prd_deliverables_tenant_project_id_unique','prd_time_entries_tenant_id_unique')`,
);
console.log("PRD_UNIQUE_INDEXES:", uniques.map((u) => u.indexname).join(", "));
if (uniques.length !== 3) problems += 1;

// Le DUO code ↔ base : la liste d'états que la base accepte DOIT être exactement celle que
// `states.ts` connaît. Une divergence leave l'écriture en 23514 ou ouvre une porte dérobée.
const stateChk = byName.get("prd_deliverables_state_chk");
const DB_STATES = stateChk
  ? [...stateChk.def.matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort()
  : [];
const CODE_STATES = ["blocked", "doing", "done", "todo"];
console.log(`ÉTATS base=[${DB_STATES.join(",")}] code=[${CODE_STATES.join(",")}]`);
if (DB_STATES.join(",") !== CODE_STATES.join(",")) {
  console.error("DUO DIVERGENT : la matrice de la base et celle du module PUR ne sont pas les mêmes.");
  problems += 1;
}

// L'arithmétique du `CHECK` de minutes se vérifie EN BASE, pas seulement en JS : la borne
// basse (durée nulle refusée) et la borne haute (une journée) sont des faits du serveur.
const minutesBounds = await sql.query(
  `SELECT (SELECT pg_get_constraintdef(oid) FROM pg_constraint
            WHERE conname = 'prd_time_entries_minutes_chk') AS def`,
);
const minutesDef = minutesBounds[0]?.def ?? "";
console.log("MINUTES_CHK ::", minutesDef);
const lowKept = /minutes_int\s*>=\s*1/.test(minutesDef);
const highKept = /minutes_int\s*<=\s*1440/.test(minutesDef);
if (!lowKept || !highKept) {
  console.error("ÉCART prd_time_entries_minutes_chk : les bornes [1, 1440] ne sont pas toutes deux lues en base.");
  problems += 1;
}

const principals = await sql.query(`SELECT array_to_string(scopes, ',') AS scopes FROM kernel_principals`);
for (const p of principals) console.log("SCOPES:", p.scopes);

const prodScoped = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_principals WHERE scopes @> ARRAY['production:write']::text[]`,
);
console.log("PRINCIPALS_WITH_PRODUCTION_WRITE:", prodScoped[0].c);

// Grant STRICTEMENT additif : nul ne perd `project:write` en route, et tout porteur de
// `project:write` porte désormais les deux portées de production.
const orphan = await sql.query(
  `SELECT count(*)::int AS c FROM kernel_principals
    WHERE scopes @> ARRAY['project:write']::text[]
      AND NOT (scopes @> ARRAY['production:read']::text[])
      AND NOT (scopes @> ARRAY['production:write']::text[])`,
);
console.log("PROJECT_WRITE_SANS_PRODUCTION:", orphan[0].c);
if (orphan[0].c !== 0) problems += 1;

const total = await sql`SELECT count(*)::int AS c FROM drizzle.__drizzle_migrations`;
console.log("DRIZZLE_MIGRATIONS:", total[0].c);

console.log(problems === 0 ? "VÉRIFICATION : 100 % OK" : `VÉRIFICATION : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
