// Sonde n° 2 — conventions réellement écrites dans drizzle/ et schema.ts (lecture seule).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = process.cwd();
const read = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const sqls = readdirSync(join(ROOT, "drizzle")).filter((f) => f.endsWith(".sql")).sort();
const all = sqls.map((f) => ({ f, t: read(`drizzle/${f}`) }));

// 1. Tables créées, dans l'ordre
const tables = [];
for (const { t } of all) for (const m of t.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?"?([\w."]+)"?/gi)) tables.push(m[1].replace(/"/g, ""));
console.log(`[1] CREATE TABLE (${tables.length}) : ${tables.join(", ")}`);

// 2. Colonnes d'argent : nom + type réellement écrits
const money = new Map();
for (const { t } of all)
  for (const m of t.matchAll(/"(\w*cents)"\s+([a-z]+)([^,\n]*)/gi)) money.set(m[1], `${m[2]} ${m[3].trim().replace(/\s+/g, " ")}`);
console.log(`\n[2] colonnes *cents (${money.size}) :`);
for (const [k, v] of [...money].slice(0, 24)) console.log(`    ${k} : ${v}`);

// 3. RLS / politiques / rôles
console.log("\n[3] gouvernance de ligne :");
for (const mot of [/ROW LEVEL SECURITY/gi, /CREATE POLICY/gi, /GRANT /gi, /ENABLE ROW/gi, /tenant_id = current_setting/gi]) {
  console.log(`    ${mot.source} : ${all.filter(({ t }) => mot.test(t)).length} fichier(s)`);
}

// 4. Conventions d'une table gouvernée récente (0019 production)
const p19 = read("drizzle/0019_production_governed.sql");
console.log(`\n[4] 0019_production_governed.sql : ${p19.split("\n").length} lignes · en-tête :`);
console.log(p19.split("\n").slice(0, 14).map((l) => `    ${l}`).join("\n"));
console.log("    premier CREATE TABLE complet :");
const first = p19.slice(p19.indexOf("CREATE TABLE"));
console.log(first.slice(0, first.indexOf(");") + 2).split("\n").map((l) => `    ${l}`).join("\n"));

// 5. CHECK existants sur montants/états
const checks = [];
for (const { f, t } of all) for (const m of t.matchAll(/CONSTRAINT "?([\w]+)"? CHECK \(([^)]{0,90})\)/gi)) checks.push(`${f.slice(0, 4)}:${m[1]}(${m[2].replace(/\s+/g, " ")})`);
console.log(`\n[5] CONSTRAINT CHECK (${checks.length}) — échantillon :`);
for (const c of checks.slice(0, 18)) console.log(`    ${c}`);

// 6. schema.ts : patron de déclaration
const s = read("src/lib/db/schema.ts");
const i = s.indexOf("pgTable");
console.log(`\n[6] schema.ts : ${s.split("\n").length} lignes · premier pgTable :`);
console.log(s.slice(Math.max(0, i - 220), i + 700).split("\n").slice(0, 26).map((l) => `    ${l}`).join("\n"));
