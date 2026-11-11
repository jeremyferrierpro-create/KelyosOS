// specs/032 (C-111) — sonde LECTURE SEULE de terrain, jouée AVANT d'écrire la spec (FR-004 / invariant 1).
// N'affiche AUCUNE valeur d'environnement : seulement des booléens, des comptes, des noms, des longueurs.
// Aucune écriture : ni INSERT, ni UPDATE, ni DELETE, ni DDL. Base : information_schema + COUNT/GROUP BY.
// Disque : readdirSync / readFileSync uniquement.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

let ecarts = 0;
const ecart = (m) => { console.log("    ÉCART :", m); ecarts++; };

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir)) {
    const p = `${dir}/${e}`;
    if (statSync(p).isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}
const grepFiles = (files, re) => files.filter((f) => /\.(ts|tsx|css|js|mjs)$/.test(f)).filter((f) => re.test(readFileSync(f, "utf8")));

console.log("=== A. DISQUE (lecture seule) ===");

// A1 — dépendances : de quoi dispose-t-on pour un canevas, du glisser-déposer, des jetons ?
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
const noms = Object.keys(deps);
console.log("\n[A1] dépendances déclarées :", noms.length);
for (const famille of [/dnd|drag|drop|resiz|movable|interact/i, /tailwind|postcss|autoprefix/i, /mermaid|graphviz|dagre|svg|canvas|puppeteer|playwright/i, /zod|valibot|yup/i, /figma|sketch|penpot|storyblok/i]) {
  const t = noms.filter((k) => famille.test(k));
  console.log("    " + String(famille) + " → " + (t.length ? t.map((k) => `${k}@${deps[k]}`).join(", ") : "AUCUNE"));
}
console.log("    tailwind présent :", noms.some((k) => /tailwind/.test(k)) ? "OUI" : "NON");

// A2 — le dock : combien d'applications, et « maquette » y est-il déjà ?
// Le compte est pris sur l'UNION `export type AppId`, pas sur n'importe quel `id:` du fichier :
// la première version de cette sonde rendait 17 en comptant aussi les id de fonds d'écran (accident consigné).
const appsSrc = readFileSync("src/lib/apps.ts", "utf8");
const union = appsSrc.match(/export type AppId\s*=([\s\S]*?);/);
const appIds = union ? [...union[1].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]) : [];
// Le compte des fiches est pris DANS le tableau `APPS`, pas dans tout le fichier : `WALLPAPERS` déclare aussi
// des `id:` sur leur propre ligne (aurora, sunset, ocean, nebula, mint) et la version précédente les comptait
// comme des applications — 17 au lieu de 12 (accident consigné, même famille que les « 47 tables » de P072).
const appsBloc = appsSrc.match(/export const APPS: AppMeta\[\] = \[([\s\S]*?)\n\];/);
const fichesApps = appsBloc ? [...appsBloc[1].matchAll(/^\s*id:\s*"([a-z-]+)",\s*$/gm)].map((m) => m[1]) : [];
const wallpapersBloc = appsSrc.match(/export const WALLPAPERS = \[([\s\S]*?)\n\] as const;/);
const wallpapers = wallpapersBloc ? [...wallpapersBloc[1].matchAll(/^\s*id:\s*"([a-z-]+)",\s*$/gm)].map((m) => m[1]) : [];
console.log("\n[A2] union `export type AppId` :", appIds.length, "→", appIds.join(", "));
console.log("    entrées `id:` DANS le tableau APPS :", fichesApps.length, "→", fichesApps.join(", "));
console.log("    les deux listes sont égales :", JSON.stringify([...appIds].sort()) === JSON.stringify([...fichesApps].sort()) ? "OUI" : "NON — écart à nommer");
if (JSON.stringify([...appIds].sort()) !== JSON.stringify([...fichesApps].sort())) ecart("AppId et APPS divergent");
console.log("    fonds d'écran (WALLPAPERS, famille DISTINCTE — ce ne sont pas des applications) :", wallpapers.length, "→", wallpapers.join(", ") || "AUCUN");
console.log("    id hors union présents ailleurs dans le fichier :", [...appsSrc.matchAll(/^\s*id:\s*"([a-z-]+)"/gm)].map((m) => m[1]).filter((x) => !appIds.includes(x)).join(", ") || "AUCUN");
console.log("    une application maquette/atelier existe-t-elle :", /maquette|wireframe|zoning/.test(appsSrc) ? "OUI" : "NON");
const fiches = walk("src/components/apps").filter((f) => f.endsWith(".tsx"));
console.log("    fiches src/components/apps/*.tsx :", fiches.length);

// A3 — le mot « maquette » existe-t-il déjà dans le code, et où ?
// « jeton » seul est un FAUX AMI : dans ce dépôt il désigne le jeton OAuth (52 fichiers), pas un jeton de
// design. La première version de la sonde les mélangeait ; les deux familles sont désormais séparées.
const srcFiles = walk("src");
for (const [label, re] of [
  ["maquette|mockup|wireframe|zoning", /maquette|mockup|wireframe|zoning/i],
  ["jeton DE DESIGN (designToken|design-token|design token)", /designToken|design-token|design token/i],
  ["jeton OAuth (« jeton » seul, famille DISTINCTE)", /jeton/i],
  ["breakpoint|point de rupture", /breakpoint/i],
]) {
  const t = grepFiles(srcFiles, re);
  console.log(`\n[A3] « ${label} » dans src/ : ${t.length} fichier(s)`);
  for (const f of t.slice(0, 12)) console.log("    -", f);
  if (t.length > 12) console.log("    … et", t.length - 12, "autre(s)");
}

// A4 — bibliothèque de composants réutilisables : qu'y a-t-il réellement ?
for (const dir of ["src/components/ui", "src/components/os", "src/components/design", "src/lib/design", "src/lib/design-tokens"]) {
  const f = walk(dir);
  console.log(`\n[A4] ${dir} : ${existsSync(dir) ? f.length + " fichier(s)" : "ABSENT"}`);
  if (f.length && f.length <= 30) console.log("    " + f.map((x) => x.split("/").pop()).join(", "));
}
const cfg = ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "postcss.config.mjs", "postcss.config.js"].filter((f) => existsSync(f));
console.log("    fichiers de configuration de style présents :", cfg.length ? cfg.join(", ") : "AUCUN");
const globals = walk("src/app").filter((f) => f.endsWith(".css"));
console.log("    feuilles CSS dans src/app :", globals.length, "→", globals.join(", "));
for (const f of globals) {
  const s = readFileSync(f, "utf8");
  const vars = [...s.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gmi)].map((m) => m[1]);
  const theme = /@theme|@layer\s+base|:root/.test(s);
  console.log(`    ${f} : ${s.split("\n").length} lignes · variables CSS déclarées ${vars.length} · bloc de thème ${theme ? "OUI" : "NON"}`);
  if (vars.length) console.log("      " + [...new Set(vars)].slice(0, 24).join(" "));
  // La SOURCE UNIQUE des jetons de design : `:root` porte les valeurs, `@theme inline` les expose à Tailwind v4.
  // Les deux blocs sont comptés séparément — « 36 variables » sans dire lesquelles sont aliasées serait faux.
  const racine = s.match(/:root\s*\{([\s\S]*?)\n\}/);
  const rv = racine ? [...racine[1].matchAll(/^\s*(--[a-z0-9-]+)\s*:/gmi)].map((m) => m[1]) : [];
  const th = s.match(/@theme\s*(?:inline\s*)?\{([\s\S]*?)\n\}/);
  const tv = th ? [...th[1].matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gmi)].map((m) => [m[1], m[2].trim()]) : [];
  console.log(`      :root = ${rv.length} valeur(s) · @theme = ${tv.length} alias · total déclaré ${vars.length} (${rv.length}+${tv.length}=${rv.length + tv.length})`);
  if (rv.length + tv.length !== vars.length) ecart("la somme :root + @theme ne rend pas le total des variables déclarées");
  const references = new Set(tv.map(([, v]) => (v.match(/var\((--[a-z0-9-]+)\)/) || [])[1]).filter(Boolean));
  const nomsAlias = new Set(tv.map(([n]) => n));
  // Deux cas DISTINCTS, que « sans alias » confondait : (a) la valeur n'est exposée nulle part ;
  // (b) le MÊME NOM est redéclaré dans @theme avec une autre valeur (`--font-sans` y perd sa pile de secours).
  const sansExposition = rv.filter((n) => !references.has(n) && !nomsAlias.has(n));
  const redecoes = rv.filter((n) => !references.has(n) && nomsAlias.has(n));
  console.log("      valeurs de :root SANS exposition Tailwind :", sansExposition.length, "→", sansExposition.join(", ") || "AUCUNE");
  console.log("      noms REDÉCLARÉS dans @theme avec une autre valeur :", redecoes.length, "→", redecoes.join(", ") || "AUCUN");
  for (const n of redecoes) {
    const valeurRacine = (racine[1].match(new RegExp(`^\\s*${n}\\s*:\\s*([^;]+);`, "mi")) || [])[1];
    const valeurTheme = (tv.find(([x]) => x === n) || [])[1];
    console.log(`        ${n} — :root « ${(valeurRacine || "?").trim()} » ↔ @theme « ${valeurTheme} »`);
  }
  console.log("      familles des alias @theme :", [...new Set(tv.map(([n]) => n.replace(/^--/, "").split("-")[0]))].join(", "));
  console.log("      aucun espacement ni point de rupture n'y est déclaré :", /--(space|spacing|breakpoint|screen)/.test(s) ? "NON — à relire" : "OUI (les espacements viennent de l'échelle par défaut de Tailwind, pas d'une source du dépôt)");
}

// A5 — contrat d'artefact : quelles valeurs le zod accepte-t-il aujourd'hui ?
// La première version cherchait un bloc par `ArtifactSaveSchema[\s\S]{0,900}?\)` : la borne s'arrêtait au
// PREMIER `)` (celui de `.uuid()`), donc elle rendait 0 valeur — un faux « enum vide » (accident consigné).
// Le bloc est désormais délimité par son `\n});` de fermeture, et seule la ligne `type:` est lue.
const val = readFileSync("src/lib/validators/index.ts", "utf8");
const bloc = val.match(/export const ArtifactSaveSchema = z\.object\(\{([\s\S]*?)\n\}\);/);
const ligneType = bloc ? bloc[1].split("\n").find((l) => /^\s*type:\s*z\.enum\(/.test(l)) : null;
const enumBrut = ligneType ? ligneType.match(/z\.enum\(\[([^\]]*)\]/) : null;
const types = enumBrut ? [...enumBrut[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]) : [];
console.log("\n[A5] ArtifactSaveSchema — bloc trouvé :", bloc ? "OUI" : "NON");
console.log("    valeurs de `type` :", types.length, "→", types.join(", "));
if (types.length === 0) ecart("l'enum `type` n'a pas pu être lu — la sonde ne conclut rien sur ce point");
console.log("    « maquette » y est-il :", types.includes("maquette") ? "OUI" : "NON");
console.log("    « design » y est-il :", types.includes("design") ? "OUI — une valeur existe déjà, un élargissement n'est peut-être pas nécessaire" : "NON");
console.log("    ligne de l'enum :", ligneType ? `src/lib/validators/index.ts:${val.slice(0, val.indexOf(ligneType)).split("\n").length}` : "(introuvable)");
// Conséquence en aval : que devient un artefact `design` dans les deux aiguillages qui consomment le type ?
for (const f of ["src/app/api/artifacts/route.ts", "src/lib/persistenceClient.ts"]) {
  const s = readFileSync(f, "utf8");
  const i = s.split("\n").findIndex((l) => /case "design":/.test(l));
  if (i < 0) { console.log(`    ${f} : aucune branche « design »`); continue; }
  const apres = s.split("\n").slice(i + 1).find((l) => /return /.test(l));
  console.log(`    ${f}:${i + 1} « design » → ${(apres || "?").trim()}`);
}
const emploisDesign = grepFiles(srcFiles, /"design"/);
console.log("    fichiers de src/ qui écrivent le littéral « design » :", emploisDesign.length, "→", emploisDesign.join(", "));

// A6 — ce que specs/030 a réellement laissé de consommable (la dépendance « jeux de composants » du programme).
// La première version répondait « à relire » sur une expression large : ce n'est pas une mesure. Elle est
// remplacée par trois comptes qui tranchent — fichiers .tsx, exports de composants React, noms primitifs d'UI.
const atelier = walk("src/lib/atelier");
const modules = atelier.filter((x) => !x.endsWith(".test.ts"));
console.log("\n[A6] src/lib/atelier (laissé par specs/030) :", atelier.length, "fichier(s) dont", modules.length, "module(s) et", atelier.length - modules.length, "test(s)");
for (const f of modules) console.log("    -", f);
console.log("    fichiers .tsx (un composant d'écran en serait un) :", atelier.filter((x) => x.endsWith(".tsx")).length);
const contenu = modules.map((f) => readFileSync(f, "utf8")).join("\n");
// Un export en TOUTES CAPITALES est une constante (`DIAGRAM_KINDS`), pas un composant React : la casse
// PascalCase exige une minuscule après la première majuscule. La version précédente comptait 12 « composants »
// qui étaient des constantes et des types (accident consigné).
const exportsReact = [...contenu.matchAll(/export\s+(?:default\s+)?(?:function|const)\s+([A-Z][a-z][A-Za-z0-9]*)/g)].map((m) => m[1]);
console.log("    exports en casse composant (PascalCase) :", exportsReact.length, "→", exportsReact.join(", ") || "AUCUN");
const primitifs = [...contenu.matchAll(/export\s+(?:const|function|class)\s+(Button|Card|Input|Modal|Select|Tabs|Field|Grid)\b/g)].map((m) => m[1]);
console.log("    primitifs d'interface exportés (Button/Card/Input/Modal…) :", primitifs.length ? primitifs.join(", ") : "AUCUN");
const jsx = /<[A-Za-z][^>]*>/.test(contenu) && /return\s*\(?\s*</.test(contenu);
console.log("    du JSX y est-il rendu :", jsx ? "à relire" : "NON");
console.log("    VERDICT bibliothèque de composants d'interface :", exportsReact.length === 0 && primitifs.length === 0 && atelier.filter((x) => x.endsWith(".tsx")).length === 0
  ? "NON — `src/lib/atelier` ne contient que des natures de diagrammes et des modules de schéma ; la dépendance « jeux de composants » annoncée au programme n'est PAS satisfaite par specs/030"
  : "à statuer — des exports de composant existent, les lire avant de conclure");
const kinds = existsSync("src/lib/atelier/diagrams/kinds.ts") ? readFileSync("src/lib/atelier/diagrams/kinds.ts", "utf8") : "";
const ids = [...kinds.matchAll(/^\s*id:\s*"([a-z0-9-]+)",\s*$/gm)].map((m) => m[1]);
// `held:` n'est compté que sur une LIGNE DE PROPRIÉTÉ. La version précédente lisait aussi le commentaire
// d'en-tête (« `usecase` est `held: false` parce que… ») et rendait 2 non-tenues pour 6 natures dont 5 tenues
// — même famille d'accident que les « 47 tables » de P072 : une expression régulière qui avale les commentaires.
const lignesHeld = kinds.split("\n").filter((l) => /^\s*held:\s*(true|false),\s*$/.test(l));
const tenues = lignesHeld.filter((l) => /true/.test(l)).length;
const nonTenues = lignesHeld.filter((l) => /false/.test(l)).length;
console.log("    natures de diagrammes déclarées :", ids.length, "→", ids.join(", "));
console.log("    tenues (held: true) :", tenues, "· non tenues (held: false) :", nonTenues, "· somme =", tenues + nonTenues, tenues + nonTenues === ids.length ? "(égale au nombre de natures — OK)" : "(ÉCART)");
if (tenues + nonTenues !== ids.length) ecart("le compte des natures tenues/ne tient pas la somme des natures déclarées");
console.log("    templates.ts — gabarits :", [...(existsSync("src/lib/atelier/diagrams/templates.ts") ? readFileSync("src/lib/atelier/diagrams/templates.ts", "utf8") : "").matchAll(/^\s*id:\s*"([a-z0-9-]+)",\s*$/gm)].map((m) => m[1]).join(", ") || "(aucun id littéral)");

// A7 — l'écriture gouvernée : par où passe un export de fichier ?
const tools = grepFiles(srcFiles, /file\.write/);
console.log("\n[A7] « file.write » dans src/ :", tools.length, "fichier(s)");
for (const f of tools.slice(0, 14)) console.log("    -", f);
const root = grepFiles(srcFiles, /resolveRootForMission/);
console.log("    resolveRootForMission (confinement specs/039) :", root.length, "fichier(s) →", root.join(", "));

// A8 — inventaire des voies API
const routes = walk("src/app/api").filter((f) => f.endsWith("route.ts")).map((f) => f.replace("src/app/api/", "").replace("/route.ts", ""));
console.log("\n[A8] voies API sur disque :", routes.length);
console.log("    voies atelier / artefacts :", routes.filter((r) => /atelier|artifact/.test(r)).join(", ") || "AUCUNE");
console.log("    une voie maquette existe-t-elle :", routes.some((r) => /maquette|mockup|wireframe/.test(r)) ? "OUI" : "NON");

console.log("\n=== B. BASE (lecture seule, information_schema + COUNT) ===");
const url = process.env.DATABASE_URL;
console.log("DATABASE_URL : présent,", url ? url.length : 0, "caractères (valeur jamais affichée)");
if (!url) { console.log("SONDE ARRÊTÉE — pas de connexion, partie base non jouée."); process.exit(3); }
const sql = neon(url);

// B1 — homonymes : une table de maquettes / jetons / composants existe-t-elle déjà ?
const tables = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public' ORDER BY table_name`;
const nomsTables = tables.map((r) => r.table_name);
console.log("\n[B1] tables publiques :", nomsTables.length);
const candidates = nomsTables.filter((n) => /maquette|mockup|wireframe|zoning|design|token|jeton|component|composant|breakpoint|layout/i.test(n));
console.log("    tables homonymes (maquette/jetons/composants) :", candidates.length ? candidates.join(", ") : "AUCUNE");
const livrables = nomsTables.filter((n) => /^(prd_|production)/.test(n));
console.log("    tables de production / livrables :", livrables.length, "→", livrables.join(", ") || "AUCUNE");

// B2 — artefacts : le support de persistance pressenti, relu (pas recopié de specs/030)
const colsArt = await sql`
  SELECT column_name, data_type, character_maximum_length, is_nullable
  FROM information_schema.columns WHERE table_schema='public' AND table_name='artifacts'
  ORDER BY ordinal_position`;
console.log("\n[B2] artifacts :", colsArt.length === 0 ? "ABSENTE" : colsArt.length + " colonnes");
console.log("    project_id présent :", colsArt.some((c) => c.column_name === "project_id") ? "OUI" : "NON");
const checks = await sql`
  SELECT con.conname, pg_get_constraintdef(con.oid) AS def
  FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid
  JOIN pg_namespace nsp ON nsp.oid=rel.relnamespace
  WHERE rel.relname='artifacts' AND nsp.nspname='public' ORDER BY con.conname`;
const checkType = checks.filter((r) => /CHECK/i.test(r.def) && /type/.test(r.def));
console.log("    contraintes :", checks.length, "· CHECK portant sur `type` :", checkType.length === 0 ? "AUCUN (valeur nouvelle légale en base)" : checkType.map((r) => r.conname).join(", "));
const colType = colsArt.find((c) => c.column_name === "type");
if (colType) console.log("    type :", colType.data_type, colType.character_maximum_length, "· nullable", colType.is_nullable, "· « maquette » =", "maquette".length, "caractères");
const typesBase = await sql`SELECT type, COUNT(*)::int AS n FROM artifacts GROUP BY type ORDER BY type`;
console.log("    valeurs distinctes en base :", typesBase.length, "→", typesBase.map((r) => `${r.type}:${r.n}`).join(" ") || "(table vide)");

// B3 — des projets pour rattacher une maquette ?
const projets = await sql`SELECT COUNT(*)::int AS n FROM kernel_projects`;
console.log("\n[B3] kernel_projects :", projets[0].n);
const avecRacine = await sql`
  SELECT COUNT(*)::int AS n FROM information_schema.columns
  WHERE table_schema='public' AND table_name='kernel_projects' AND column_name='workspace_root'`;
console.log("    colonne workspace_root (confinement specs/039) :", avecRacine[0].n ? "PRÉSENTE" : "ABSENTE");

// B4 — matière d'un export vers le code : les tables de production/livrables et leur largeur.
// Aucun identifiant dynamique n'est interpolé dans une requête : le nom de table passe en PARAMÈTRE.
if (livrables.length) {
  for (const t of livrables.slice(0, 8)) {
    const c = await sql`SELECT COUNT(*)::int AS n FROM information_schema.columns WHERE table_schema='public' AND table_name=${t}`;
    console.log(`\n[B4] ${t} : ${c[0].n} colonnes (compte de lignes non joué — la sonde reste sans identifiant dynamique)`);
  }
} else {
  console.log("\n[B4] aucune table de livrables : rien à réemployer, l'export part vers le disque de l'atelier.");
}

console.log("\nSONDE OK —", ecarts, "écart(s) de faisabilité.");
process.exit(ecarts ? 1 : 0);