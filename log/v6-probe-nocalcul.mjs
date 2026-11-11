/**
 * specs/043 T024 (C-122 / P067) — sonde « pas de calcul client ».
 *
 * L'invariant 6 de la constitution dit qu'un prix se calcule à un seul endroit. Cette sonde ne
 * vérifie pas le moteur (déjà gardé par `src/lib/pricing/absence-io.test.ts`) : elle vérifie le
 * risque **inverse**, celui qu'aucun test de route ne peut voir — un écran qui recalcule le prix
 * pour l'afficher. Un écran qui recalcule est un écran qui peut rendre un total présentable pendant
 * que le moteur, lui, a faux.
 *
 * Ce qu'elle compte, dans les DEUX composants d'écran de la feature :
 *   1. une opération (`*` ou `/`) appliquée à un identifiant de money (`*Cents`, `*Bps`, `cents`,
 *      `bps`) — commentaire et littéraux exclus, on juge le code exécutable ;
 *   2. un import de `@/lib/db`, `@/lib/services/store` ou du moteur qui **écrit** (`engine`) — la
 *      seule voie acceptable est `@/lib/pricingClient` (le client navigateur) et `refs.ts` (liste
 *      fermée, pur) ;
 *   3. le nombre de routes `/api` rendues par `next build`, lu dans le journal de build passé en
 *      argument — 71 attendues avant la feature, **75** après (4 nouvelles).
 *
 * Compte attendu : **0** opération monétaire côté écran. Un compte non nul n'est pas une
 * approximation à tolérer : c'est un second endroit où le prix est écrit.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const COMPOSANTS = [
  "src/components/apps/pricing/PricingSettingsPanel.tsx",
  "src/components/apps/ServicesSection.tsx",
];

/** Identifiants monétaires : centimes, points de base, taux, totaux. */
const MONEY = /\b[A-Za-z_$][\w$]*(?:Cents|Bps|cents|bps)[\w$]*\b/;

/** `money * …`, `… * money`, `money / …`, `… / money` — avec l'espace autorisé de part et d'autre. */
const OPERATEURS = [
  ["gauche", new RegExp(MONEY.source + "\\s*[*/](?!\\*|/|=)", "g")],
  ["droite", new RegExp("[*/]\\s*" + MONEY.source, "g")],
];

/** Ôte blocs de commentaires, lignes de commentaires puis littéraux : on juge le code exécutable. */
function horsProse(source) {
  return sansCommentaires(source)
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
}

/** Commentaires only : la liste des `import` se lit sur les module specifier **réels**. */
function sansCommentaires(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[\t ]*\/\/.*$/gm, " ");
}

let totalOperations = 0;
let totalImportsInterdits = 0;

for (const chemin of COMPOSANTS) {
  const brut = readFileSync(chemin, "utf8");
  const code = horsProse(brut);
  const codeAvecChaines = sansCommentaires(brut);

  const lignes = code.split("\n");
  const operations = [];
  lignes.forEach((ligne, i) => {
    for (const [cote, motif] of OPERATEURS) {
      motif.lastIndex = 0;
      if (motif.test(ligne)) {
        operations.push(`    ${chemin}:${i + 1} [${cote}] ${ligne.trim().slice(0, 110)}`);
      }
    }
  });

  const interdits = [];
  for (const m of codeAvecChaines.matchAll(/import[^;]*from\s+["']([^"']+)["']/g)) {
    const sourceImporte = m[1];
    const tolere =
      sourceImporte === "@/lib/pricingClient" ||
      sourceImporte === "@/lib/pricing/refs" ||
      sourceImporte === "@/lib/services/services-input" ||
      sourceImporte === "@/lib/company/capital" ||
      sourceImporte === "@/components/ui/Icon" ||
      sourceImporte === "react";
    if (!tolere) interdits.push(`    ${chemin} importe ${sourceImporte}`);
  }

  totalOperations += operations.length;
  totalImportsInterdits += interdits.length;

  console.log(`${chemin}`);
  console.log(`  opérations sur un montant ou un taux : ${operations.length}`);
  operations.forEach((o) => console.log(o));
  console.log(`  imports hors client-pur : ${interdits.length}`);
  interdits.forEach((i) => console.log(i));
}

/* --- routes /api rendues par le build -------------------------------------------------- */

const journalDeBuild = process.argv[2];
let compteDeBuild = null;
if (journalDeBuild) {
  const brut = readFileSync(journalDeBuild, "utf8");
  const routes = new Set();
  for (const m of brut.matchAll(/(?:^|\s)(\/api\/[^\s|]*)/gm)) {
    routes.add(m[1].replace(/\/$/, ""));
  }
  compteDeBuild = routes.size;
}

// Recoupement structural : une route `route.ts` par dossier, mesurée dans le dépôt.
function compteDossiersApi(dossier) {
  let n = 0;
  for (const entree of readdirSync(dossier)) {
    const chemin = join(dossier, entree);
    if (!statSync(chemin).isDirectory()) {
      if (entree === "route.ts") n += 1;
      continue;
    }
    n += compteDossiersApi(chemin);
  }
  return n;
}
const routesFichiers = compteDossiersApi("src/app/api");

console.log("");
console.log("TOTAL opérations monétaires dans les deux écrans :", totalOperations, "(attendu : 0)");
console.log("TOTAL imports hors client-pur :", totalImportsInterdits, "(attendu : 0)");
console.log("routes /api — fichiers `route.ts` dans src/app/api :", routesFichiers, "(attendu : 75 = 71 + 4)");
console.log(
  "routes /api — journal de build :",
  compteDeBuild === null ? "non joué (passer le chemin du log en argument 2)" : compteDeBuild,
);

const echo = process.argv[3];
if (echo) {
  const attendu = Number(echo);
  if (compteDeBuild !== null && compteDeBuild !== attendu) {
    console.log(`ÉCART build : rendu ${compteDeBuild}, attendu ${attendu}`);
  }
}

process.exit(totalOperations === 0 && totalImportsInterdits === 0 && routesFichiers === 75 ? 0 : 1);
