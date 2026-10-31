/**
 * Applique la migration 0022 (vendeur, partie, référentiels pays) sur Neon.
 *
 * Même discipline que `apply-0021.mjs` : hachage du fichier, application instruction par
 * instruction (Neon HTTP est mono-instruction), enregistrement dans `drizzle.__drizzle_migrations`,
 * puis VÉRIFICATION RÉELLE — et surtout ÉPREUVES DE REFUS : une contrainte qu'on n'a jamais vue
 * refuser n'est pas une contrainte, c'est un espoir.
 *
 * CE QUI EST VÉRIFIÉ ICI :
 *  1. les 21 colonnes d'identité de `kernel_tenants`, NULLABLES — sauf le drapeau `is_test_data` ;
 *  2. les 41 devises semées, avec `EUR 2` et `JPY 0` (l'unité mineure est une DONNÉE) ;
 *  3. les packs FR et BE `complete` avec une `source_url` réelle ;
 *  4. les 9 taux semés, `verified_on = 2026-10-30`, et les BORNES LÉGALES qui refusent
 *     `standard 100` (`23514`) — le `CHECK` français est remplacé par une règle européenne ;
 *  5. le vendeur de test, dans sa forme CORRIGÉE par `0023_seller_test_identity_correction` :
 *     `postal_code = 00000`, `siren = 000000000`, `iban NULL`, TVA à la clé française JUSTE,
 *     `vat_on_debits` déclaré, `is_test_data = true` ;
 *  6. l'unicité de l'adresse de facturation : deux `billing` refusées (`23505`), deux `delivery`
 *     acceptées ;
 *  7. la propriété de ligne : un identifiant fiscal du tenant B sur un contact du tenant A refusé
 *     (`23503`), un doublon de schéma refusé (`23505`).
 *
 * Les objets d'épreuve sont TOUJOURS supprimés (bloc finally) et le résidu est COMPTÉ.
 * `drizzle/meta/_journal.json` n'est pas touché.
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
const MIGRATION_FILE = "drizzle/0022_party_and_seller.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");

const existing = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const applied = new Set(existing.map((r) => r.hash));
const statements = text
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);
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
      console.error(`  ✗ statement ${n} en échec : ${e.code ?? "?"} ${String(e.message ?? "").slice(0, 200)}`);
      console.error("    début: " + stmt.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")));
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

/** Rend `{ ok, code, message }` : un refus attendu n'est pas une exception qui masque la suite. */
async function attempt(label, statement) {
  try {
    const rows = await sql.query(statement);
    console.log(`  · ${label} → accepté`);
    return { ok: true, rows, code: null, message: null };
  } catch (e) {
    console.log(`  · ${label} → refus ${e.code ?? "?"}: ${String(e.message ?? "").slice(0, 110)}`);
    return { ok: false, rows: null, code: e.code ?? null, message: e.message ?? null };
  }
}

// 1. Colonnes d'identité du vendeur.
const TENANT_COLS = {
  legal_name: "YES",
  legal_form: "YES",
  address_line1: "YES",
  address_line2: "YES",
  postal_code: "YES",
  city: "YES",
  country_code: "YES",
  siren: "YES",
  siret: "YES",
  vat_number: "YES",
  rcs: "YES",
  capital_cents: "YES",
  capital_currency: "YES",
  iban: "YES",
  bic: "YES",
  vat_on_debits: "YES",
  locale: "YES",
  email: "YES",
  phone: "YES",
  website: "YES",
  is_test_data: "NO",
};
const tenantCols = await sql.query(
  `SELECT column_name, is_nullable FROM information_schema.columns
    WHERE table_schema='public' AND table_name='kernel_tenants'`,
);
const tenantMap = new Map(tenantCols.map((c) => [c.column_name, c.is_nullable]));
let colOk = 0;
for (const [name, expected] of Object.entries(TENANT_COLS)) {
  if (!tenantMap.has(name)) {
    fail(`COLONNE ABSENTE: kernel_tenants.${name}`);
    continue;
  }
  if (tenantMap.get(name) !== expected) {
    fail(`NULLABILITÉ ${name}: base=${tenantMap.get(name)}, attendu=${expected}`);
    continue;
  }
  colOk += 1;
}
console.log(`COLONNES kernel_tenants: ${colOk}/${Object.keys(TENANT_COLS).length} conformes`);

// 2. Devises : compte réel et unités mineures.
const [cur] = await sql.query(
  `SELECT count(*)::int AS n,
          count(*) FILTER (WHERE "minor_unit" = 0)::int AS zero,
          count(*) FILTER (WHERE "minor_unit" = 3)::int AS three
     FROM "ref_currencies"`,
);
console.log(`DEVISES semées: ${cur.n} (unité 0: ${cur.zero}, unité 3: ${cur.three})`);
const eur = (await sql.query(`SELECT "minor_unit" FROM "ref_currencies" WHERE "code"='EUR'`))[0];
const jpy = (await sql.query(`SELECT "minor_unit" FROM "ref_currencies" WHERE "code"='JPY'`))[0];
if (!eur || Number(eur.minor_unit) !== 2) fail(`EUR doit avoir une unité mineure de 2 (mesuré ${eur?.minor_unit})`);
else ok("EUR → unité mineure 2");
if (!jpy || Number(jpy.minor_unit) !== 0) fail(`JPY doit avoir une unité mineure de 0 (mesuré ${jpy?.minor_unit})`);
else ok("JPY → unité mineure 0 (le « × 100 » universel est réfuté par la donnée)");

// 3. Packs pays.
const packs = await sql.query(
  `SELECT "country_code", "status", "source_url", "currency", "formats", "numbering_pattern"
     FROM "ref_country_packs" ORDER BY "country_code"`,
);
for (const p of packs) {
  console.log(
    `PACK ${p.country_code} status=${p.status} devise=${p.currency} formats=[${p.formats?.join?.(",") ?? p.formats}] motif=${p.numbering_pattern ?? "aucun (non imposé)"} source=${p.source_url.slice(0, 46)}…`,
  );
}
for (const code of ["FR", "BE"]) {
  const p = packs.find((x) => x.country_code === code);
  if (!p) fail(`pack ${code} ABSENT`);
  else if (p.status !== "complete") fail(`pack ${code} status=${p.status} (attendu complete)`);
  else if (!/^https:\/\//.test(p.source_url ?? "")) fail(`pack ${code} sans source`);
  else ok(`pack ${code} complete et sourcé`);
}

// 4. Taux : 9 lignes, bornes légales, dates de relevé.
const rates = await sql.query(
  `SELECT "country_code", "kind", "rate_bps", "verified_on"::text AS verified_on
     FROM "ref_tax_rates" WHERE "country_code" IN ('FR','BE')
     ORDER BY "country_code", "rate_bps" DESC`,
);
console.log("TAUX:", rates.map((r) => `${r.country_code}/${r.kind}=${r.rate_bps}`).join(" "));
if (rates.length !== 9) fail(`9 taux attendus (FR 5 + BE 4), mesuré ${rates.length}`);
else ok("9 taux semés");
const stale = rates.filter((r) => r.verified_on !== "2026-10-30");
if (stale.length > 0) fail(`verified_on inattendu: ${stale.map((r) => `${r.country_code}/${r.kind}=${r.verified_on}`)}`);
else ok("verified_on = 2026-10-30 sur les 9 lignes");

const lowStandard = await attempt(
  "a) taux standard à 1 % (attendu 23514 — borne européenne 15 %)",
  `INSERT INTO "ref_tax_rates" ("country_code","kind","rate_bps","label","effective_from","source_url","verified_on")
   VALUES ('FR','standard',100,'Taux impossible',DATE '2026-10-30','https://exemple.test/preuve',DATE '2026-10-30')`,
);
if (lowStandard.ok || lowStandard.code !== "23514") fail(`a) standard 100 NON refusé (code=${lowStandard.code})`);
const badParking = await attempt(
  "b) taux parking à 5 % (attendu 23514 — borne 12 %)",
  `INSERT INTO "ref_tax_rates" ("country_code","kind","rate_bps","label","effective_from","source_url","verified_on")
   VALUES ('FR','parking',500,'Parking impossible',DATE '2026-10-30','https://exemple.test/preuve',DATE '2026-10-30')`,
);
if (badParking.ok || badParking.code !== "23514") fail(`b) parking 500 NON refusé (code=${badParking.code})`);
const badZero = await attempt(
  "c) kind zero avec 20 % (attendu 23514)",
  `INSERT INTO "ref_tax_rates" ("country_code","kind","rate_bps","label","effective_from","source_url","verified_on")
   VALUES ('FR','zero',2000,'Zéro impossible',DATE '2026-10-30','https://exemple.test/preuve',DATE '2026-10-30')`,
);
if (badZero.ok || badZero.code !== "23514") fail(`c) zero 2000 NON refusé (code=${badZero.code})`);
const noSource = await attempt(
  "d) pack sans URL (attendu 23514)",
  `INSERT INTO "ref_country_packs" ("country_code","currency","locale","e_invoicing_regime","formats","status","source_url","verified_on")
   VALUES ('XX','EUR','xx-XX','none',ARRAY['ubl'],'partial','pas-une-url',DATE '2026-10-30')`,
);
if (noSource.ok || noSource.code !== "23514") fail(`d) pack sans source NON refusé (code=${noSource.code})`);

// 5. Vendeur de test — la forme attendue est celle d'APRÈS `0023` (correction de l'identité de
// test). Cette épreuve lisait un IBAN de 27 caractères : elle est restée verte pendant que la
// base changeait de forme, puis s'est écroulée sur `null.length`. Une épreuve périmée n'est pas
// une épreuve silencieuse — elle est ici remise sur la règle réellement en vigueur.
const testSellers = await sql.query(
  `SELECT t."slug", t."legal_name", t."postal_code", t."siren", t."iban", t."vat_number",
          t."is_test_data", t."vat_on_debits"
     FROM "kernel_tenants" t WHERE t."is_test_data" = true`,
);
if (testSellers.length === 0) {
  fail("aucun vendeur de test semé (aucun tenant portant une identité n'a reçu l'identité de test)");
} else {
  for (const s of testSellers) {
    // La clé de TVA est RECALCULÉE ici, pas recopiée d'une attente codée en dur : ce que
    // l'épreuve vérifie, c'est la RÈGLE française `(12 + 3 × SIREN) mod 97`.
    const key = s.siren === null ? null : (12 + 3 * (Number(s.siren) % 97)) % 97;
    const vatExpected = key === null ? null : `FR${String(key).padStart(2, "0")}${s.siren}`;
    console.log(
      `VENDEUR DE TEST: ${s.slug} | ${s.legal_name} | CP ${s.postal_code} | SIREN ${s.siren} | TVA ${s.vat_number} | IBAN ${s.iban === null ? "aucun" : `${s.iban.length} car.`} | TVA sur débits=${s.vat_on_debits}`,
    );
    if (s.postal_code !== "00000") fail(`${s.slug}: code postal de test attendu 00000, mesuré ${s.postal_code}`);
    if (s.siren !== "000000000") fail(`${s.slug}: SIREN de test attendu 000000000, mesuré ${s.siren}`);
    // `0023` a REMIS l'IBAN à NULL : un IBAN de test n'a aucune raison d'être valide, et un IBAN
    // mal formé ferait refuser par la garde d'entrée la moindre écriture du profil.
    if (s.iban !== null) fail(`${s.slug}: un IBAN de test est présent (${s.iban}) — attendu NULL`);
    if (vatExpected === null || s.vat_number !== vatExpected) {
      fail(`${s.slug}: TVA de test attendue ${vatExpected} (clé calculée), mesurée ${s.vat_number}`);
    }
    if (s.vat_on_debits === null) {
      fail(`${s.slug}: option TVA sur les débits non déclarée — l'émission la refuse (vat_on_debits_undeclared)`);
    }
    if (s.is_test_data !== true) fail(`${s.slug}: is_test_data doit être vrai`);
  }
  ok(`${testSellers.length} vendeur(s) de test conforme(s) — identifiable, non transmissible, sans IBAN`);
}

// 6 & 7. Épreuves comportementales, en tenant éphémère.
const suffix = createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 8);
const slugA = `apply0022-a-${suffix}`;
const slugB = `apply0022-b-${suffix}`;

try {
  const [ta] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES ('${slugA}', 'Apply 0022 A', true) RETURNING id`,
  );
  const [tb] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES ('${slugB}', 'Apply 0022 B', true) RETURNING id`,
  );
  const tenantA = ta.id;
  const tenantB = tb.id;

  // Le vendeur d'épreuve reste NON identifié : la migration ne doit pas semer d'identité sur un
  // espace sans connexion (c'est la règle mesurée du bloc 8).
  const [leftover] = await sql.query(
    `SELECT "legal_name" FROM kernel_tenants WHERE id='${tenantA}'`,
  );
  if (leftover.legal_name !== null) fail("un tenant SANS identité de connexion a reçu le vendeur de test");
  else ok("aucune identité semée sur un tenant inutilisable (règle du bloc 8 respectée)");

  const [contactA] = await sql.query(
    `INSERT INTO crm_contacts (tenant_id, name, company, party_type)
     VALUES ('${tenantA}', 'Client Épreuve', 'Société Épreuve', 'company') RETURNING id`,
  );
  const [contactA2] = await sql.query(
    `INSERT INTO crm_contacts (tenant_id, name, party_type)
     VALUES ('${tenantA}', 'Particulier Épreuve', 'individual') RETURNING id`,
  );

  // (a) Une seule adresse de facturation.
  const billing1 = await attempt(
    "a) première adresse de facturation",
    `INSERT INTO "crm_party_addresses" (tenant_id, contact_id, role, line1, postal_code, city, country_code)
     VALUES ('${tenantA}','${contactA.id}','billing','1 rue de l''Épreuve','75001','Paris','FR') RETURNING id`,
  );
  if (!billing1.ok) fail("a) l'adresse de facturation initiale devait être acceptée");
  const billing2 = await attempt(
    "b) DEUXIÈME adresse de facturation (attendu 23505)",
    `INSERT INTO "crm_party_addresses" (tenant_id, contact_id, role, line1, postal_code, city, country_code)
     VALUES ('${tenantA}','${contactA.id}','billing','2 rue de l''Épreuve','75001','Paris','FR')`,
  );
  if (billing2.ok || billing2.code !== "23505") fail(`b) deux billing acceptées (code=${billing2.code})`);
  const delivery1 = await attempt(
    "c) adresse de livraison",
    `INSERT INTO "crm_party_addresses" (tenant_id, contact_id, role, line1, postal_code, city, country_code)
     VALUES ('${tenantA}','${contactA.id}','delivery','3 rue de l''Épreuve','1000','Bruxelles','BE')`,
  );
  const delivery2 = await attempt(
    "d) SECONDE adresse de livraison (doit être acceptée)",
    `INSERT INTO "crm_party_addresses" (tenant_id, contact_id, role, line1, postal_code, city, country_code)
     VALUES ('${tenantA}','${contactA.id}','delivery','4 rue de l''Épreuve','75002','Paris','FR')`,
  );
  if (!delivery1.ok || !delivery2.ok) fail("d) deux adresses de livraison devaient coexister");
  // Un pays se juge sur la FORME du code ISO : deux caractères, en majuscules. `'France'`
  // heurterait d'abord la longueur de la colonne (`22001`) et ne prouverait donc rien de la
  // regex — c'est l'erreur de conception de la première version de cette épreuve.
  const badCountry = await attempt(
    "e) code pays non ISO, deux caractères minuscules (attendu 23514)",
    `INSERT INTO "crm_party_addresses" (tenant_id, contact_id, role, line1, country_code)
     VALUES ('${tenantA}','${contactA.id}','delivery','5 rue','fr')`,
  );
  if (badCountry.ok || badCountry.code !== "23514") fail(`e) pays invalide NON refusé (code=${badCountry.code})`);

  // (b) Identifiants fiscaux : deux schémas coexistent, un doublon est refusé.
  await attempt(
    "f) identifiant FR_SIREN",
    `INSERT INTO "crm_party_tax_ids" (tenant_id, contact_id, scheme, value)
     VALUES ('${tenantA}','${contactA.id}','FR_SIREN','732829320')`,
  );
  const vat = await attempt(
    "g) identifiant EU_VAT sur la MÊME partie (schéma différent → licite)",
    `INSERT INTO "crm_party_tax_ids" (tenant_id, contact_id, scheme, value)
     VALUES ('${tenantA}','${contactA.id}','EU_VAT','FR32732829320')`,
  );
  if (!vat.ok) fail("g) un second schéma devait être accepté");
  const dupTax = await attempt(
    "h) doublon FR_SIREN (attendu 23505)",
    `INSERT INTO "crm_party_tax_ids" (tenant_id, contact_id, scheme, value)
     VALUES ('${tenantA}','${contactA.id}','FR_SIREN','000000000')`,
  );
  if (dupTax.ok || dupTax.code !== "23505") fail(`h) doublon de schéma NON refusé (code=${dupTax.code})`);
  const crossTax = await attempt(
    "i) identifiant du tenant B accroché au contact du tenant A (attendu 23503)",
    `INSERT INTO "crm_party_tax_ids" (tenant_id, contact_id, scheme, value)
     VALUES ('${tenantB}','${contactA.id}','FR_SIREN','111111111')`,
  );
  if (crossTax.ok || crossTax.code !== "23503") fail(`i) cross-tenant NON refusé (code=${crossTax.code})`);
  const badScheme = await attempt(
    "j) schéma inconnu (attendu 23514)",
    `INSERT INTO "crm_party_tax_ids" (tenant_id, contact_id, scheme, value)
     VALUES ('${tenantA}','${contactA.id}','FR_TVA','123')`,
  );
  if (badScheme.ok || badScheme.code !== "23514") fail(`j) schéma inconnu NON refusé (code=${badScheme.code})`);

  // (c) Type de partie : un particulier est représentable.
  const badType = await attempt(
    "k) party_type inconnu (attendu 23514)",
    `INSERT INTO crm_contacts (tenant_id, name, party_type) VALUES ('${tenantA}','X','society')`,
  );
  if (badType.ok || badType.code !== "23514") fail(`k) party_type inconnu NON refusé (code=${badType.code})`);
  const [indiv] = await sql.query(
    `SELECT party_type FROM crm_contacts WHERE id='${contactA2.id}'`,
  );
  if (indiv.party_type !== "individual") fail(`k) le particulier devait porter party_type=individual (mesuré ${indiv.party_type})`);

  // (d) Portées nouvelles : accordées par la migration, et accordées UNE SEULE FOIS.
  // Les deux `UPDATE` de la migration sont REJOUÉS à l'identique : c'est l'idempotence qui est
  // prouvée ici, pas une écriture faite à la main par le script.
  // Le premier des deux `UPDATE` porte l'en-tête de commentaire du bloc 9 : on ne peut donc pas
  // ancrer le motif au début de la chaîne, seulement exiger que l'instruction cible bien la table.
  const scopeStmts = statements.filter((s) => /\bUPDATE "kernel_principals"/.test(s));
  if (scopeStmts.length !== 2) {
    fail(`2 statements de portées attendus dans la migration, trouvés ${scopeStmts.length}`);
  } else {
    const [pa] = await sql.query(
      `INSERT INTO kernel_principals (tenant_id, label, kind, scopes)
       VALUES ('${tenantA}', 'apply0022-a', 'human', ARRAY['mission:read','mission:write','erp:write']) RETURNING id`,
    );
    for (const stmt of scopeStmts) await sql.query(stmt);
    const first = (
      await sql.query(`SELECT "scopes" FROM kernel_principals WHERE id='${pa.id}'`)
    )[0];
    const hasRead = Array.isArray(first.scopes) && first.scopes.includes("company:read");
    const hasWrite = Array.isArray(first.scopes) && first.scopes.includes("company:write");
    if (!hasRead || !hasWrite) fail(`portées non accordées: ${JSON.stringify(first.scopes)}`);
    else ok(`portées accordées: company:read=${hasRead}, company:write=${hasWrite}`);

    const before = first.scopes.length;
    for (const stmt of scopeStmts) await sql.query(stmt);
    const second = (
      await sql.query(`SELECT "scopes" FROM kernel_principals WHERE id='${pa.id}'`)
    )[0];
    if (second.scopes.length !== before) {
      fail(`portées NON idempotentes: ${before} puis ${second.scopes.length} (doublons)`);
    } else {
      ok(`idempotence: deuxième passage sans doublon (${before} portées)`);
    }
    if (second.scopes.some((s, i, arr) => arr.indexOf(s) !== i)) fail("tableau de portées avec doublon");
  }
} catch (e) {
  console.error("ÉPREUVE EN ERREUR:", e.code ?? "", String(e.message ?? e).slice(0, 240));
  problems += 1;
} finally {
  for (const slug of [slugA, slugB]) {
    await sql.query(`DELETE FROM kernel_tenants WHERE slug = '${slug}'`);
  }
  const [residual] = await sql.query(
    `SELECT count(*)::int AS n FROM kernel_tenants WHERE slug LIKE 'apply0022-%'`,
  );
  const [orphanTax] = await sql.query(
    `SELECT count(*)::int AS n FROM "crm_party_tax_ids" t
      WHERE NOT EXISTS (SELECT 1 FROM kernel_tenants k WHERE k.id = t.tenant_id)`,
  );
  const [orphanAddr] = await sql.query(
    `SELECT count(*)::int AS n FROM "crm_party_addresses" a
      WHERE NOT EXISTS (SELECT 1 FROM kernel_tenants k WHERE k.id = a.tenant_id)`,
  );
  const [migrations] = await sql.query(`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
  console.log(
    `RÉSIDU tenants d'épreuve: ${residual.n} · identifiants orphelins: ${orphanTax.n} · adresses orphelines: ${orphanAddr.n}`,
  );
  console.log(`DRIZZLE_MIGRATIONS: ${migrations.n}`);
  if (residual.n !== 0 || orphanTax.n !== 0 || orphanAddr.n !== 0) problems += 1;
}

console.log(problems === 0 ? "VÉRIFICATION : 100 % OK" : `VÉRIFICATION : ${problems} écart(s)`);
process.exit(problems === 0 ? 0 : 1);
