// Sonde de terrain LECTURE SEULE — specs/043 (C-122 / P067, moteur #29 services + tarification).
// Aucune écriture, aucun réseau, aucune valeur de .env.local. Rend des faits mesurés.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
const read = (p) => readFileSync(join(ROOT, p), "utf8").replace(/\r\n/g, "\n");
const count = (s, re) => (s.match(re) || []).length;

console.log("HEAD:", git(["rev-parse", "--short", "HEAD"]).trim());
console.log("git status --porcelain | wc -l:", git(["status", "--porcelain"]).trim().split("\n").filter(Boolean).length);

/* 1 — migrations */
const sqls = readdirSync(join(ROOT, "drizzle")).filter((f) => f.endsWith(".sql")).sort();
console.log(`\n[1] drizzle/*.sql : ${sqls.length} fichiers · suivis par git : ${git(["ls-files", "drizzle/*.sql"]).trim().split("\n").filter(Boolean).length}`);
let createTable = 0, createIndex = 0, alterTable = 0;
const perFile = [];
for (const f of sqls) {
  const t = read(`drizzle/${f}`);
  const ct = count(t, /CREATE TABLE/g);
  createTable += ct;
  createIndex += count(t, /CREATE (UNIQUE )?INDEX/g);
  alterTable += count(t, /ALTER TABLE/g);
  if (ct > 0) perFile.push(`${f.replace(".sql", "")}=${ct}`);
}
console.log(`    CREATE TABLE : ${createTable} · ALTER TABLE : ${alterTable} · CREATE INDEX : ${createIndex}`);
console.log(`    tables créées par fichier : ${perFile.join(" ")}`);
for (const mot of ["btree_gist", "EXCLUDE USING gist", "GENERATED ALWAYS", "CHECK ("]) {
  const hits = sqls.filter((f) => read(`drizzle/${f}`).includes(mot)).map((f) => f.slice(0, 4));
  console.log(`    « ${mot} » : ${hits.length} fichier(s) ${hits.join(",")}`);
}

/* 2 — conventions d'argent et de pourcentage déjà en base */
const all = sqls.map((f) => read(`drizzle/${f}`)).join("\n");
console.log("\n[2] conventions monétaires mesurées :");
for (const [label, re] of [["_cents BIGINT", /\w+_cents\s+bigint/gi], ["integer > 0", /CHECK \(\"\w+_cents\" > 0\)/g], ["bps", /\w+_bps/g], ["valid_from", /\"valid_from\"/g], ["valid_to", /\"valid_to\"/g], ["tenant_id", /\"tenant_id\"/g], ["uuid gen_random", /gen_random_uuid/g], ["created_at", /\"created_at\"/g]]) {
  console.log(`    ${label} : ${count(all, re)}`);
}

/* 3 — ce qui N'EXISTE PAS côté tarification */
console.log("\n[3] absent ? (mesuré dans drizzle/ + src/) :");
const srcFiles = [];
(function walk(d) { for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) { if (e.isDirectory() && !["node_modules", ".git", ".next"].includes(e.name)) walk(join(d, e.name)); else if (e.isFile()) srcFiles.push(join(d, e.name).replace(/\\/g, "/").replace(`${ROOT.replace(/\\/g, "/")}/`, "")); } }("src"));
const srcText = srcFiles.filter((f) => /\.(ts|tsx|sql)$/.test(f)).map((f) => { try { return read(f); } catch { return ""; } }).join("\n");
for (const mot of ["prestation", "service_catalog", "rate_card", "carte de taux", "TJM", "tjm", "marge", "tarif", "payout_term", "échéance"]) {
  const re = new RegExp(mot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  console.log(`    « ${mot} » : drizzle ${count(all, re)} · src ${count(srcText, re)} (sur ${srcFiles.length} fichiers src)`);
}
console.log(`    src/lib/pricing existe : ${existsSync(join(ROOT, "src/lib/pricing"))} · src/lib/services : ${existsSync(join(ROOT, "src/lib/services"))}`);
console.log(`    routes api : ${readdirSync(join(ROOT, "src/app/api")).join(",")}`);

/* 4 — schéma ORM : où déclarez-vous une table ? */
const schemaPath = "src/lib/db/schema.ts";
console.log(`\n[4] ${schemaPath} : ${existsSync(schemaPath) ? `${statSync(join(ROOT, schemaPath)).size} o` : "ABSENT"}`);
if (existsSync(schemaPath)) {
  const s = read(schemaPath);
  console.log(`    pgTable : ${count(s, /pgTable\(/g)} · exports sql : ${count(s, /export const/g)} · pgPolicy : ${count(s, /pgPolicy/g)}`);
  const mod = /export const (\w+) = pgTable\("(\w+)"/g;
  const names = [];
  let m;
  while ((m = mod.exec(s))) names.push(m[2]);
  console.log(`    tables nommées (${names.length}) : ${names.slice(0, 50).join(",")}`);
}

/* 5 — portées et écrans */
const types = read("src/lib/kernel/types.ts");
console.log(`\n[5] SCOPE : ${count(types, /: "([\w]+):([\w]+)"/g)} entrées · erp:* ${count(types, /"erp:/g)} · crm:* ${count(types, /"crm:/g)} · production:* ${count(types, /"production:/g)} · settings:* ${count(types, /"settings:/g)}`);
const erp = read("src/components/apps/Erp.tsx");
console.log(`    Erp.tsx : ${erp.split("\n").length} lignes · MODULES ${count(erp, /id: "/g)} · tablist ${count(erp, /role="tablist"/g)} · data-testid="erp-module ${count(erp, /erp-module/g)}`);
const settingsFiles = readdirSync(join(ROOT, "src/components/apps")).filter((f) => /Setting/i.test(f));
console.log(`    composants réglages : ${settingsFiles.join(",")}`);
const settingsRoute = read("src/app/api/settings/route.ts");
console.log(`    api/settings : ${settingsRoute.split("\n").length} lignes · SCOPE lus : ${[...new Set(settingsRoute.match(/SCOPE\.\w+/g) || [])].join(",")}`);

/* 6 — formes de preuve existantes */
const scripts = readdirSync(join(ROOT, "scripts")).filter((f) => /^verify-[\w.-]+\.(ts|mjs)$/.test(f));
console.log(`\n[6] scripts/verify-* : ${scripts.length}`);
const specs = readdirSync(join(ROOT, "e2e")).filter((f) => f.endsWith(".spec.ts"));
console.log(`    e2e/*.spec.ts : ${specs.length} · tests (it/test) : ${specs.reduce((a, f) => a + count(read(`e2e/${f}`), /^\s*(it|test)\(/gm), 0)}`);
console.log(`    specs/043 dossier : ${existsSync(join(ROOT, "specs/043-moteur-services-tarification"))} · contenu : ${(existsSync(join(ROOT, "specs/043-moteur-services-tarification")) ? readdirSync(join(ROOT, "specs/043-moteur-services-tarification")) : []).join(",") || "vide"}`);
