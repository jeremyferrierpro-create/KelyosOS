/**
 * Applique la migration 0023 (correction de l'identité du vendeur de test) sur Neon.
 *
 * Même discipline que `apply-0022.mjs` : hash du fichier, application instruction par
 * instruction (Neon HTTP est mono-instruction), enregistrement dans
 * `drizzle.__drizzle_migrations`, puis VÉRIFICATION RÉELLE. `drizzle/meta/_journal.json` n'est
 * pas touché.
 *
 * CE QUI EST PROUVÉ ICI :
 *  1. la clé de TVA du vendeur de test est celle que CALCULE la règle française — et le calcul est
 *     refait en SQL dans cette vérification, comme ÉPREUVE, pas comme contrainte (une deuxième
 *     vérité dans le schéma serait le bug suivant) ;
 *  2. plus AUCUNE ligne de la base ne porte la TVA fausse `FR00000000000` ni l'IBAN `FR00…` ;
 *  3. les deux UPDATE sont IDEMPOTENTS : rejoués, ils touchent 0 ligne ;
 *  4. les espaces NON marqués `is_test_data` sont intacts (aucune valeur par défaut semée) ;
 *  5. la règle est lisible dans le CATALOGUE (`col_description`), pas seulement dans un fichier.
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
const MIGRATION_FILE = "drizzle/0023_seller_test_identity_correction.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const statements = text
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
if (applied.has(hash)) {
  console.log("SKIP — déjà enregistrée, VÉRIFICATION quand même. hash=" + hash.slice(0, 12));
} else {
  console.log(`APPLY ${MIGRATION_FILE} (${statements.length} statements)`);
  let n = 0;
  for (const stmt of statements) {
    n += 1;
    try {
      await sql.query(stmt);
    } catch (e) {
      console.error(`  ✗ statement ${n} : ${e.code ?? "?"} ${String(e.message ?? "").slice(0, 200)}`);
      process.exit(1);
    }
    const label = stmt.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
    console.log("  OK:", label.trim().slice(0, 78));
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

// 1. La règle française, refaite ici comme épreuve : clé = (12 + 3 × (SIREN mod 97)) mod 97.
const rule = await sql.query(
  `SELECT (12 + 3 * (('000000000')::int % 97)) % 97 AS expected_key`,
);
const expectedKey = Number(rule[0].expected_key);
if (expectedKey !== 12) fail(`règle de clé recalculée = ${expectedKey}, attendu 12`);
else ok(`règle française recalculée en SQL : clé ${String(expectedKey).padStart(2, "0")}`);

// 2. Ligne par ligne : le vendeur de test porte la clé calculée, et aucun champ bancaire invalide.
const sellers = await sql.query(
  `SELECT "slug", "vat_number", "iban", "bic", "siren", "postal_code", "city", "vat_on_debits",
          "legal_name", "country_code", "is_test_data"
     FROM "kernel_tenants" WHERE "is_test_data" = true ORDER BY "slug"`,
);
if (sellers.length !== 1) fail(`vendeurs de test : ${sellers.length}, attendu 1`);
else {
  const s = sellers[0];
  const expectedVat = `FR${String(expectedKey).padStart(2, "0")}${s.siren}`;
  if (s.vat_number !== expectedVat) fail(`TVA semée ${s.vat_number}, attendu ${expectedVat}`);
  else ok(`TVA du vendeur de test = ${s.vat_number} (clé calculée, pas supposée)`);
  if (s.iban !== null || s.bic !== null) fail(`coordonnées bancaires encore présentes : ${s.iban}/${s.bic}`);
  else ok("iban et bic remis à NULL : aucune valeur bancaire invérifiable en base");
  if (s.postal_code !== "00000" || s.city !== "VILLE DE TEST") {
    fail(`la marque « test » a disparu du profil (${s.postal_code} / ${s.city})`);
  } else ok("les marques non confusables restent : postal 00000, ville VILLE DE TEST");
  if (s.vat_on_debits !== true && s.vat_on_debits !== false) {
    fail("l'option TVA sur les débits n'est pas déclarée");
  } else ok(`option TVA sur les débits DÉCLARÉE (${String(s.vat_on_debits)}) — non supposée`);
  if (s.country_code !== "FR") fail(`pays du vendeur ${s.country_code}`);
  else ok(`pays du vendeur = FR (clé du pack de règles), espace ${s.slug}`);
}

// 3. Aucune ligne, nulle part, ne porte encore une des deux valeurs fausses.
const stale = await sql.query(
  `SELECT COUNT(*)::int AS c FROM "kernel_tenants"
     WHERE "vat_number" = 'FR00000000000' OR "iban" = 'FR0000000000000000000000000'`,
);
if (stale[0].c !== 0) fail(`${stale[0].c} ligne(s) porte(nt) encore une valeur corrigée`);
else ok("zéro ligne avec la TVA ou l'IBAN invalides : la correction est complète");

// 4. Idempotence : rejouer les deux UPDATE ne change RIEN. La preuve est comparative (instantané
//    avant/après), et NON un `rowCount` : le pilote HTTP Neon rend des lignes, pas un compteur —
//    un `undefined` lu comme `0` ferait réussir l'épreuve pour la mauvaise raison.
//    Le filtre cherche le verbe où qu'il soit : un statement commence par son commentaire de bloc.
const updateStmts = statements.filter((s) => /\bUPDATE "kernel_tenants"/.test(s));
if (updateStmts.length !== 2) fail(`UPDATE attendus 2, trouvés ${updateStmts.length}`);
else {
  const before = await sql.query(
    `SELECT "id", "vat_number", "iban", "bic" FROM "kernel_tenants" ORDER BY "id"`,
  );
  for (const stmt of updateStmts) await sql.query(stmt);
  const after = await sql.query(
    `SELECT "id", "vat_number", "iban", "bic" FROM "kernel_tenants" ORDER BY "id"`,
  );
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    fail("rejeu des UPDATE : au moins une ligne a bougé — la migration n'est pas idempotente");
  } else ok(`les deux UPDATE sont idempotents : rejeu sans aucun changement (${before.length} lignes comparées)`);
}

// 5. Les espaces non marqués ne reçoivent AUCUNE identité par défaut.
const untouched = await sql.query(
  `SELECT COUNT(*)::int AS c FROM "kernel_tenants"
     WHERE "is_test_data" = false
       AND ("vat_number" IS NOT NULL OR "iban" IS NOT NULL OR "siren" IS NOT NULL OR "legal_name" IS NOT NULL)`,
);
if (untouched[0].c !== 0) fail(`${untouched[0].c} espace(s) réel(s) ont reçu une identité par défaut`);
else ok("aucun espace non-test ne porte d'identité : pas de valeur par défaut fiscale inventée");

// 6. La règle est dans le catalogue, pas seulement dans un fichier du dépôt.
const comment = await sql.query(
  `SELECT col_description('kernel_tenants'::regclass, a.attnum) AS c
     FROM pg_attribute a
    WHERE a.attrelid = 'kernel_tenants'::regclass AND a.attname = 'vat_number'`,
);
if (!String(comment[0].c ?? "").includes("(12 + 3")) fail("le catalogue ne porte pas la règle de clé TVA");
else ok("col_description(vat_number) porte la règle (12 + 3 × SIREN mod 97) mod 97");

const migrations = await sql.query(`SELECT COUNT(*)::int AS c FROM drizzle.__drizzle_migrations`);
console.log(`DRIZZLE_MIGRATIONS: ${migrations[0].c}`);

console.log(problems === 0 ? "\nVÉRIFICATION : 100 % OK" : `\nVÉRIFICATION : ${problems} ÉCART(S)`);
// Le pilote HTTP Neon n'a pas de connexion à fermer (`sql.end` n'existe pas) : l'appeler faisait
// échouer le script APRÈS un verdict pourtant vert, donc un EXIT 1 menteux pour la CI.
process.exit(problems === 0 ? 0 : 1);
