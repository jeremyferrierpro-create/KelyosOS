// specs/030 (C-109) E1 — sonde LECTURE SEULE de terrain, jouée AVANT d'écrire la spec.
// N'affiche AUCUNE valeur d'environnement : seulement des booléens, des comptes, des noms.
// Aucune écriture : ni INSERT/UPDATE/DELETE, ni DDL — la sonde ne touche que information_schema.
import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;
console.log("DATABASE_URL : présent,", url ? url.length : 0, "caractères (valeur jamais affichée)");
if (!url) process.exit(3);

const sql = neon(url);
let ecarts = 0;

// 1. La table des artefacts — le support de persistance pressenti — est-elle réellement en base ?
const colonnesArtifacts = await sql`
  SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'artifacts'
  ORDER BY ordinal_position`;
console.log("\n[1] table artifacts :", colonnesArtifacts.length === 0 ? "ABSENTE" : `PRÉSENTE — ${colonnesArtifacts.length} colonnes`);
console.log("    colonnes :", colonnesArtifacts.map((c) => `${c.column_name}:${c.data_type}:${c.is_nullable}`).join(" "));

// 2. La colonne `type` porte-t-elle une CHECK qui interdirait une valeur nouvelle ?
const checksArtifacts = await sql`
  SELECT con.conname, pg_get_constraintdef(con.oid) AS def
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE rel.relname = 'artifacts' AND nsp.nspname = 'public'
  ORDER BY con.conname`;
const checkType = checksArtifacts.filter((r) => /type/i.test(r.conname) || /CHECK/i.test(r.def) && /type/.test(r.def));
console.log("\n[2] contraintes de artifacts :", checksArtifacts.length);
for (const r of checksArtifacts) console.log("    -", r.conname, "|", r.def.slice(0, 120));
console.log("    CHECK portant sur `type` :", checkType.length === 0 ? "AUCUN (donc une valeur nouvelle est légale en base)" : checkType.map((r) => r.conname).join(", "));

// 3. Les valeurs réellement en base : « design » est-il déjà utilisé ? le volume ?
const typesEnBase = await sql`
  SELECT type, COUNT(*)::int AS n FROM artifacts GROUP BY type ORDER BY type`;
console.log("\n[3] valeurs distinctes de artifacts.type en base :", typesEnBase.length);
for (const r of typesEnBase) console.log("    -", r.type, ":", r.n, "ligne(s)");
const total = await sql`SELECT COUNT(*)::int AS n FROM artifacts`;
console.log("    total artifacts en base :", total[0].n);

// 4. Le rattachement projet : des espaces existent-ils pour porter un diagramme ?
const projets = await sql`
  SELECT COUNT(*)::int AS n FROM kernel_projects`;
console.log("\n[4] kernel_projects en base :", projets[0].n);

// 5. Faisabilité de l'ERD « depuis information_schema » : de quoi dispose-t-on ?
const tables = await sql`
  SELECT COUNT(DISTINCT table_name)::int AS n
  FROM information_schema.columns
  WHERE table_schema = 'public'`;
const colonnes = await sql`
  SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_schema = 'public'`;
const cles = await sql`
  SELECT COUNT(*)::int AS n
  FROM information_schema.table_constraints
  WHERE table_schema = 'public' AND constraint_type = 'FOREIGN KEY'`;
const colsCle = await sql`
  SELECT COUNT(*)::int AS n
  FROM information_schema.key_column_usage kcu
  JOIN information_schema.table_constraints tc ON tc.constraint_name = kcu.constraint_name AND tc.constraint_schema = kcu.constraint_schema
  WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'`;
console.log("\n[5] matière de l'ERD : tables", tables[0].n, "· colonnes", colonnes[0].n, "· FK", cles[0].n, "· colonnes de FK", colsCle[0].n);

// 6. La forme exacte de la requête que l'atelier devra émettre (lecture seule, scopée public)
const echantillon = await sql`
  SELECT kcu.column_name, ccu.table_name AS ref_table, ccu.column_name AS ref_column
  FROM information_schema.key_column_usage kcu
  JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = kcu.constraint_name
  JOIN information_schema.table_constraints tc ON tc.constraint_name = kcu.constraint_name
  WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
  ORDER BY kcu.table_name, kcu.column_name
  LIMIT 3`;
console.log("    échantillon de 3 relations :", echantillon.map((r) => `${r.column_name} → ${r.ref_table}.${r.ref_column}`).join(" | "));
if (echantillon.length !== 3) {
  console.log("    ÉCART : l'échantillon ne rend pas 3 lignes");
  ecarts++;
}

// 7. Inventaire des routes — la matière du C4 — mesurée sur disque, en lecture seule.
import { readdirSync, statSync } from "node:fs";
function compteRoutes(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = `${dir}/${e}`;
    if (statSync(p).isDirectory()) compteRoutes(p, acc);
    else if (e === "route.ts") acc.push(p.replace("src/app/api/", "").replace("/route.ts", ""));
  }
  return acc;
}
const routes = compteRoutes("src/app/api");
console.log("\n[7] inventaire des routes API (matière du C4) :", routes.length, "voie(s)");
console.log("    les 6 premières :", routes.slice(0, 6).join(", "));

// 8. Quinze gabarits ? ce que la grammaire Mermaid réellement disponible accepte est borné :
//    mesuré = AUCUNE dépendance de rendu dans package.json.
const pkg = JSON.parse(await import("node:fs").then((m) => m.readFileSync("package.json", "utf8")));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
const rendu = Object.keys(deps).filter((k) => /mermaid|graphviz|dagre|svg|canvas|puppeteer|playwright/i.test(k));
console.log("\n[8] dépendances de rendu graphique ou de tête de lecture :", rendu.length === 0 ? "AUCUNE" : rendu.join(", "));
console.log("    (donc : rendre = écrire le moteur, pas appeler un service externe — la demande du produit est « local »)");

console.log("\nSONDE OK —", ecarts, "écart(s) de faisabilité.");
