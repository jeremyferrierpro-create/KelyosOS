/**
 * P072 / specs/048 — sonde **lecture seule** de l'état du journal de migrations.
 *
 * Pourquoi : le dépôt applique ses migrations avec des scripts `apply-00NN.mjs` dédiés et
 * `drizzle/meta/_journal.json` est resté à **5** entrées pendant que `drizzle/*.sql` en comptait
 * 27. Avant d'écrire une spec qui promet « reconstruire la base », il faut mesurer trois choses
 * séparément : (1) ce que le **journal du dépôt** déclare, (2) ce que la **base live** a
 * réellement enregistré (`drizzle.__drizzle_migrations`, haché SHA-256 du fichier),
 * (3) ce que la **base live** contient comme **objets** et lequel de ces contenus n'est produit
 * par **aucun** fichier `.sql` du dépôt — c'est là que vivent les migrations perdues (0005–0008).
 *
 * Aucun `INSERT`, aucun `UPDATE`, aucun `DELETE`, aucun DDL. Aucune valeur d'environnement affichée.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL || process.env.NEON_DATABASE_URL;
if (!url) {
  console.error("NO_DATABASE_URL");
  process.exit(1);
}
console.log(`DATABASE_URL présent : longueur ${String(url).length} (valeur jamais affichée)`);
const sql = neon(url);

// ---- 1. ce que le dépôt DÉCLARE --------------------------------------------------------
const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
const files = readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort();
console.log("\n=== 1. DÉCLARATIONS DU DÉPÔT ===");
console.log(`_journal.json : version ${journal.version} · dialecte ${journal.dialect} · ${journal.entries.length} entrées`);
journal.entries.forEach((e) => console.log(`  [journal] idx=${e.idx} tag=${e.tag}`));
console.log(`fichiers .sql présents : ${files.length}`);
const tags = new Set(journal.entries.map((e) => e.tag));
const horsJournal = files.filter((f) => !tags.has(f.replace(/\.sql$/, "")));
console.log(`fichiers .sql HORS journal : ${horsJournal.length}`);
horsJournal.forEach((f) => console.log(`  [hors] ${f}`));

// ---- 2. ce que la BASE a enregistré ------------------------------------------------------
const rows = await sql`select id, hash, created_at from drizzle.__drizzle_migrations order by created_at`;
const hashesParFichier = new Map();
for (const f of files) {
  const h = createHash("sha256").update(readFileSync(`drizzle/${f}`, "utf8")).digest("hex");
  hashesParFichier.set(h, f);
}
console.log(`\n=== 2. drizzle.__drizzle_migrations (base live) ===`);
console.log(`enregistrements : ${rows.length}`);
const nonEnregistres = [];
const orphelins = [];
for (const r of rows) {
  const nom = hashesParFichier.get(r.hash);
  const quand = new Date(Number(r.created_at)).toISOString().slice(0, 10);
  console.log(`  [live] ${String(r.id).padStart(3)} ${r.hash.slice(0, 12)}… ${quand} ${nom ? "= " + nom : "→ AUCUN FICHIER CORRESPONDANT (orphelin)"}`);
  if (!nom) orphelins.push(r);
}
const enregistres = new Set(rows.map((r) => r.hash));
for (const f of files) {
  const h = createHash("sha256").update(readFileSync(`drizzle/${f}`, "utf8")).digest("hex");
  if (!enregistres.has(h)) nonEnregistres.push(f);
}
console.log(`fichiers .sql PRÉSENTS mais NON enregistrés en base : ${nonEnregistres.length}`);
nonEnregistres.forEach((f) => console.log(`  [non-enregistré] ${f}`));
console.log(`enregistrements sans fichier (orphelins) : ${orphelins.length}`);

// ---- 3. ce que la base CONTIENT, par rapport aux fichiers --------------------------------
const t = await sql`
  select table_name from information_schema.tables
  where table_schema = 'public' and table_type = 'BASE TABLE'
  order by table_name`;
const tablesEnBase = t.map((r) => r.table_name);
const tablesDansFichiers = new Set();
const depuisFichier = new Map();
for (const f of files) {
  // Les lignes de COMMENTAIRE sont retirées : une phrase comme
  // « CREATE TABLE additive (IF NOT EXISTS) » dans un en-tête n'est pas du DDL.
  const texte = readFileSync(`drizzle/${f}`, "utf8")
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  for (const m of texte.matchAll(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+"?([a-zA-Z0-9_.]+)"?/gi)) {
    const nom = m[1].includes(".") ? m[1].split(".")[1] : m[1];
    tablesDansFichiers.add(nom);
    if (!depuisFichier.has(nom)) depuisFichier.set(nom, f);
  }
}
console.log(`\n=== 3. OBJETS EN BASE vs FICHIERS DU DÉPÔT ===`);
console.log(`tables publiques en base : ${tablesEnBase.length} · tables créées par un .sql du dépôt : ${tablesDansFichiers.size}`);
const inexplainables = tablesEnBase.filter((n) => !tablesDansFichiers.has(n));
console.log(`tables en base que AUCUN fichier .sql du dépôt ne crée : ${inexplainables.length}`);
inexplainables.forEach((n) => console.log(`  [non produit par un fichier] ${n}`));
const manquantes = [...tablesDansFichiers].filter((n) => !tablesEnBase.includes(n));
console.log(`tables déclarées par un .sql du dépôt et ABSENTES de la base : ${manquantes.length}`);
manquantes.forEach((n) => console.log(`  [absente en base] ${n} (créée par ${depuisFichier.get(n)})`));

// colonnes d'audit : une table sans trace horodatée ne permet pas de dater la migration perdue
const idx = await sql`
  select count(*)::int as n from pg_indexes where schemaname = 'public'`;
const cstr = await sql`
  select count(*)::int as n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'`;
console.log(`\nindex publics : ${idx[0].n} · contraintes publiques : ${cstr[0].n}`);
console.log("\nCOMPTE FINAL : journal " + journal.entries.length + " · fichiers " + files.length +
  " · enregistrements live " + rows.length + " · orphelins " + orphelins.length +
  " · non enregistrés " + nonEnregistres.length + " · tables non produites " + inexplainables.length);
