/**
 * P072 / T010 — mesure en **lecture seule** : quelle forme de hash les scripts `apply-00NN.mjs`
 * ont-ils réellement enregistrés dans `drizzle.__drizzle_migrations` ?
 *
 * Pourquoi cette mesure avant d'écrire `apply-all.mjs` : si le hash enregistré par `apply-*` n'est pas
 * celui que Drizzle calcule (`sha256` du fichier tel quel), alors `drizzle-kit migrate` **rejouerait**
 * ces migrations en `42P07`. Le but de l'unité est précisément que « la base dit déjà appliquée » ne
 * se traduise jamais par une rejouée de DDL. On teste donc, pour chaque fichier, **les deux formes**.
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

const lignes = await sql`select id, hash, created_at from drizzle.__drizzle_migrations order by id`;
const enBase = new Map(lignes.map((r) => [String(r.hash), r]));
console.log(`enregistrements en base : ${lignes.length}`);

const fichiers = readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort();
const sha = (s) => createHash("sha256").update(s).digest("hex");
// Retire les lignes de commentaire et normalise les fins de ligne (forme « instructions seules »).
const sansCommentaires = (t) =>
  t
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n")
    .trim();

let brut = 0;
let instructions = 0;
let aucun = 0;
const detail = [];
for (const f of fichiers) {
  const texte = readFileSync(`drizzle/${f}`, "utf8");
  const hBrut = sha(texte);
  const hInstr = sha(sansCommentaires(texte));
  const enBrut = enBase.has(hBrut);
  const enInstr = !enBrut && enBase.has(hInstr);
  if (enBrut) brut++;
  else if (enInstr) instructions++;
  else aucun++;
  detail.push(
    `${f.padEnd(42)} brut=${enBrut ? "OUI" : "non"}  sans-commentaires=${enInstr ? "OUI" : "non"}${enInstr ? `  (hash base ${[...enBase.keys()].find((k) => k === hInstr)?.slice(0, 12)}…)` : ""}`,
  );
}
console.log(detail.join("\n"));

const hashesBruts = new Set(fichiers.map((f) => sha(readFileSync(`drizzle/${f}`, "utf8"))));
const orphelins = lignes.filter((r) => !hashesBruts.has(String(r.hash)));
console.log(`\nCOMPTE : fichiers ${fichiers.length} · reconnus par hash BRUT ${brut} · par hash SANS-COMMENTAIRES seulement ${instructions} · non reconnus ${aucun} · enregistrements sans fichier ${orphelins.length}`);
orphelins.forEach((r) => console.log(`  [orphelin] id=${r.id} hash=${String(r.hash).slice(0, 16)}… ${new Date(Number(r.created_at)).toISOString().slice(0, 10)}`));
console.log(`FORME_DE_HASH_EN_BASE : ${brut === fichiers.length - aucun ? "brute (sha256 du fichier tel quel) — identique à celle de Drizzle" : "mixte — voir le compte ci-dessus"}`);
console.log("MESURE_EXIT=0");
