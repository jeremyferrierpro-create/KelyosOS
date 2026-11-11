/**
 * Applique la migration 0031 (moteur de services, coûts et tarification — specs/043 / P067 / C-122,
 * acte **W1**) sur la base Neon de l'atelier, et en JOUE les preuves comportementales.
 *
 * Acte consigné : confirmation expresse du propriétaire le **04/11/2026** (« Les deux, 0031 puis 0032 »),
 * rendue dans specs/043/tasks.md T008 et dans les deux registres. Sans cette ligne, ce script refusait.
 *
 * Discipline reprise des `apply-0020` / `apply-0026` / `apply-0028` / `apply-0030` :
 *  1. **journal** : hash du fichier relu dans `drizzle.__drizzle_migrations` — déjà enregistrée ET déjà
 *     appliquée en structure : `SKIP`, aucune instruction rejouée, EXIT 0 (idempotence **jouée**, pas promie) ;
 *  2. **état avant** : les dix tables doivent être **lues absentes** — sinon le script échoue en nommant ;
 *  3. **épreuve AVANT** : `INSERT INTO erp_rate_cards` → SQLSTATE lu (42P01), consigné sans être invoqué ;
 *  4. **application** instruction par instruction (`--> statement-breakpoint`) ;
 *  5. **vérification structurelle relue en base** : dix tables, compte de colonnes, et la forme
 *     **réellement stockée** de `erp_rate_cards_period_excl` (`EXCLUDE USING gist`) — pas sa copie du fichier ;
 *  6. **épreuve APRÈS** dans un **tenant éphémère** (D-3 — jamais l'atelier de démo) : la marge à 10 000 bps
 *     est refusée, le recouvrement de deux périodes est refusé **par l'exclusion** (les deux cartes fermées,
 *     cas mesuré **insuffisant** pour `UNIQUE + index partiel`), le geste « clôturer **puis** remplacer »
 *     passe, une unité hors liste fermée est refusée ;
 *  7. **résidu COMPTÉ** à zéro, et lignes des autres tenants relevées **avant = après**.
 *
 * Aucune valeur de `.env.local` n'est affichée : seulement la longueur de `DATABASE_URL`.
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
console.log("DATABASE_URL présent : longueur", url.length, "(valeur jamais affichée)");

const sql = neon(url);
const MIGRATION_FILE = "drizzle/0031_pricing_engine.sql";
const text = readFileSync(MIGRATION_FILE, "utf8");
const hash = createHash("sha256").update(text).digest("hex");
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

let problems = 0;
const fail = (m) => {
  console.error("  ✗ " + m);
  problems += 1;
};
const ok = (m) => console.log("  ✓ " + m);

const LES_DIX = [
  "erp_service_families",
  "erp_services",
  "erp_rate_cards",
  "erp_payment_terms",
  "erp_payment_term_lines",
  "erp_fx_rates",
  "erp_price_versions",
  "erp_price_version_lines",
  "erp_pricing_traces",
  "erp_pricing_settings",
];

const presenceEnBase = async () => {
  const rows = await sql.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN (${LES_DIX.map(quote).join(", ")})`,
  );
  return new Set(rows.map((r) => r.table_name));
};

const lues = await presenceEnBase();
const presentes = LES_DIX.filter((t) => lues.has(t));
const absentes = LES_DIX.filter((t) => !lues.has(t));
console.log(`\n=== 1. ÉTAT AVANT (relu en base) ===`);
console.log(`  sur ${LES_DIX.length} tables attendues : ${presentes.length} présente(s), ${absentes.length} absente(s)`);
if (absentes.length > 0) console.log(`  absentes : ${absentes.join(", ")}`);

const journal = await sql.query(`SELECT hash FROM drizzle.__drizzle_migrations`);
const dejasEnregistree = journal.some((r) => String(r.hash) === hash);
console.log(`  journal : 0031 ${dejasEnregistree ? "DÉJÀ ENREGISTRÉE" : "absente"}`);
if (presentes.length > 0 && !dejasEnregistree) {
  fail(`état incohérent : ${presentes.length} table(s) présente(s) sans enregistrement au journal — à nommer avant d'agir`);
}

if (presentes.length === LES_DIX.length && dejasEnregistree) {
  console.log(`\nSKIP — déjà enregistrée et déjà en structure, AUCUNE instruction rejouée. hash=${hash.slice(0, 12)}`);
} else if (problems > 0) {
  console.error(`\nARRÊT AVANT APPLICATION : ${problems} écart(s) d'état.`);
  console.log("APPLY_EXIT=1");
  process.exit(1);
} else {
  console.log(`\n=== 2. ÉPREUVE AVANT — l'absence est mesurée, pas racontée ===`);
  try {
    await sql.query(`INSERT INTO erp_rate_cards (tenant_id, unit, rate_cents, valid_from) VALUES (gen_random_uuid(), 'day', 1, CURRENT_DATE)`);
    fail("épreuve AVANT : l'insertion dans erp_rate_cards a RÉUSSI alors que la table doit être absente");
  } catch (e) {
    const code = e?.code ?? "INCONNU";
    console.log(`  · INSERT erp_rate_cards → SQLSTATE=${code} :: ${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 120)}`);
    if (code === "42P01") ok("table absente (42P01) — le défaut est bien celui que 0031 vient fermer");
    else fail(`SQLSTATE attendu 42P01, lu ${code}`);
  }

  console.log(`\n=== 3. APPLICATION ${MIGRATION_FILE} ===`);
  const instructions = text
    .split("--> statement-breakpoint")
    .map((c) => c.trim())
    .filter((c) => c.replace(/--.*$/gm, "").trim().length > 0);
  console.log(`  ${instructions.length} instructions à jouer`);
  for (const ins of instructions) {
    const premiere = ins.split("\n").find((l) => l.trim() && !l.trim().startsWith("--")) ?? "";
    try {
      await sql.query(ins);
      console.log("  OK:", premiere.trim().slice(0, 76));
    } catch (e) {
      fail(`instruction refusée :: ${String(e?.message ?? e).slice(0, 200)}\n     (${premiere.trim().slice(0, 76)})`);
    }
  }
  if (problems === 0) {
    await sql.query(
      `INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', '${String(Date.now())}') ON CONFLICT DO NOTHING`,
    );
    console.log("  RECORDED hash=" + hash.slice(0, 12));
  } else {
    console.error("  ÉCARTS pendant l'application — le journal N'EST PAS écrit.");
  }
}

// ---------------------------------------------------------------- 4. vérification structurelle
console.log(`\n=== 4. VÉRIFICATION STRUCTURELLE RELUE EN BASE ===`);
const luesApres = await presenceEnBase();
for (const t of LES_DIX) {
  if (!luesApres.has(t)) fail(`${t} TOUJOURS ABSENTE après application`);
}
console.log(`  tables présentes : ${LES_DIX.filter((t) => luesApres.has(t)).length} / ${LES_DIX.length}`);
const colonnesParTable = await sql.query(
  `SELECT table_name, count(*)::int AS n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name IN (${LES_DIX.map(quote).join(", ")})
   GROUP BY table_name ORDER BY table_name`,
);
console.log("  colonnes par table :", colonnesParTable.map((r) => `${r.table_name}=${r.n}`).join(" "));
const excl = await sql.query(
  `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'erp_rate_cards_period_excl'`,
);
const defExcl = excl[0]?.def ?? "";
console.log(`  erp_rate_cards_period_excl :: ${defExcl.slice(0, 150)}`);
if (!/EXCLUDE USING gist/i.test(defExcl)) fail("la garde de recouvrement n'est PAS en forme EXCLUDE USING gist");
else ok("la garde de recouvrement est stockée en EXCLUDE USING gist (D-3bis rendu par la mesure)");
const idxOuvert = await sql.query(
  `SELECT indexdef FROM pg_indexes WHERE indexname = 'erp_rate_cards_open_unique'`,
);
console.log(`  erp_rate_cards_open_unique :: ${String(idxOuvert[0]?.indexdef ?? "ABSENT").slice(0, 150)}`);
if (!idxOuvert[0]) fail("index partiel erp_rate_cards_open_unique absent");
const btree = await sql.query(`SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`);
console.log(`  extension btree_gist installée : ${btree.length === 1}`);

// ---------------------------------------------------------------- 5. épreuve APRÈS, tenant éphémère
if (problems > 0) {
  console.log(`\n=== 5. ÉPREUVE APRÈS — NON JOUÉE : l'application n'est pas saine ===`);
} else {
  const slug = `epreuve-0031-${Date.now()}`;
  console.log(`\n=== 5. ÉPREUVE APRÈS dans un tenant éphémère (slug ${slug}) — l'atelier de démo n'est pas touché ===`);
  const [t] = await sql.query(
    `INSERT INTO kernel_tenants (slug, name, is_demo) VALUES (${quote(slug)}, ${quote("Épreuve 0031")}, false) RETURNING id`,
  );
  const T = t.id;
  const compteHors = async () => {
    const r = await sql.query(
      `SELECT (SELECT count(*)::int FROM erp_rate_cards WHERE tenant_id <> ${quote(T)}) AS cartes,
              (SELECT count(*)::int FROM erp_service_families WHERE tenant_id <> ${quote(T)}) AS familles,
              (SELECT count(*)::int FROM erp_price_versions WHERE tenant_id <> ${quote(T)}) AS versions`,
    );
    return r[0];
  };
  const horsAvant = await compteHors();

  const carte = (colonnes) =>
    sql.query(
      `INSERT INTO erp_rate_cards (tenant_id, rate_kind, unit, rate_cents, currency, valid_from${
        colonnes.valid_to ? ", valid_to" : ""
      }) VALUES (${quote(T)}, 'bill', ${quote(colonnes.unit ?? "day")}, ${colonnes.rate_cents}, 'EUR', ${quote(
        colonnes.valid_from,
      )}${colonnes.valid_to ? `, ${quote(colonnes.valid_to)}` : ""}) RETURNING id`,
    );
  const tente = async (label, fn, attendu) => {
    let code = "AUCUNE_ERREUR";
    let message = null;
    let rendu = null;
    try {
      rendu = await fn();
    } catch (e) {
      code = e?.code ?? "INCONNU";
      message = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160);
    }
    const conforme = code === attendu;
    console.log(`  · ${label} → SQLSTATE=${code}${message ? ` :: ${message}` : ""}`);
    if (conforme) ok(`${label} : ${attendu === "AUCUNE_ERREUR" ? "accepté" : `refusé en ${attendu} comme attendu`}`);
    else fail(`${label} : SQLSTATE lu ${code}, attendu ${attendu}`);
    return rendu?.[0] ?? null;
  };

  await tente(
    "famille avec marge cible à 10 000 bps (= prix sans coût)",
    () =>
      sql.query(
        `INSERT INTO erp_service_families (tenant_id, code, label, target_margin_bps) VALUES (${quote(T)}, 'web_build', 'X', 10000)`,
      ),
    "23514",
  );
  const [famille] = await sql.query(
    `INSERT INTO erp_service_families (tenant_id, code, label, target_margin_bps) VALUES (${quote(T)}, 'web_build', 'Construction web', 3000) RETURNING id`,
  );
  ok(`famille posée à 3 000 bps : ${famille.id}`);
  await tente(
    "carte de taux en unité `page` (hors liste fermée)",
    () => carte({ unit: "page", rate_cents: 100, valid_from: "2026-01-01" }),
    "23514",
  );
  const a = await tente(
    "carte A : du 2026-01-01 au 2026-05-31 (période FERMÉE)",
    () => carte({ rate_cents: 80000, valid_from: "2026-01-01", valid_to: "2026-05-31" }),
    "AUCUNE_ERREUR",
  );
  console.log(`     carte A posée : ${a ? a.id : "ÉCHEC"}`);
  await tente(
    "carte B OUVERTE chevauche A (2026-03-01 → en cours) — l'index partiel puis l'exclusion doivent juger",
    () => carte({ rate_cents: 90000, valid_from: "2026-03-01" }),
    "23P01",
  );
  await tente(
    "deux périodes FERMÉES qui se recouvrent (2026-02-01 → 2026-04-01) : le cas mesuré INSUFFISANT pour UNIQUE+partiel",
    () => carte({ rate_cents: 90000, valid_from: "2026-02-01", valid_to: "2026-04-01" }),
    "23P01",
  );
  const b = await tente(
    "geste D14 légal : remplacer **à compter du** 2026-06-01, après clôture de A",
    () => carte({ rate_cents: 90000, valid_from: "2026-06-01" }),
    "AUCUNE_ERREUR",
  );
  console.log(`     carte B (successeur de A) posée : ${b ? b.id : "ÉCHEC"}`);
  await tente(
    "carte à taux négatif",
    () => carte({ rate_cents: -1, valid_from: "2027-01-01" }),
    "23514",
  );
  await tente(
    "prestation rattachée à la famille, en `day`",
    () =>
      sql.query(
        `INSERT INTO erp_services (tenant_id, family_id, code, title, unit) VALUES (${quote(T)}, ${quote(famille.id)}, 'J-DEV', 'Journée de développement', 'day') RETURNING id`,
      ),
    "AUCUNE_ERREUR",
  );
  const termes = await tente(
    "modalité `three_parts` posée",
    () =>
      sql.query(
        `INSERT INTO erp_payment_terms (tenant_id, code, label) VALUES (${quote(T)}, 'three_parts', 'Trois parts') RETURNING id`,
      ),
    "AUCUNE_ERREUR",
  );
  if (termes) {
    await tente(
      "ligne de modalité **sans** part ni montant (date saisie à côté) — la loi d'exclusivité",
      () =>
        sql.query(
          `INSERT INTO erp_payment_term_lines (tenant_id, term_id, position, trigger_code, due_after_days, fixed_on)
           VALUES (${quote(T)}, ${quote(termes.id)}, 1, 'on_acceptance', 0, NULL)`,
        ),
      "23514",
    );
    await tente(
      "ligne de modalité à 10 001 bps",
      () =>
        sql.query(
          `INSERT INTO erp_payment_term_lines (tenant_id, term_id, position, share_bps, trigger_code, due_after_days)
           VALUES (${quote(T)}, ${quote(termes.id)}, 1, 10001, 'on_acceptance', 0)`,
        ),
      "23514",
    );
    await tente(
      "ligne de modalité **avec** les deux à la fois (part ET montant)",
      () =>
        sql.query(
          `INSERT INTO erp_payment_term_lines (tenant_id, term_id, position, share_bps, amount_cents, trigger_code, due_after_days)
           VALUES (${quote(T)}, ${quote(termes.id)}, 1, 3000, 10000, 'on_acceptance', 0)`,
        ),
      "23514",
    );
  }

  const horsApres = await compteHors();
  for (const k of Object.keys(horsApres)) {
    if (horsAvant[k] !== horsApres[k]) fail(`FR-011 : ${k} passe de ${horsAvant[k]} à ${horsApres[k]} hors tenant de preuve`);
    else ok(`FR-011 : ${k} inchangé hors tenant de preuve (${horsApres[k]})`);
  }

  console.log(`\n=== 6. RÉSIDU COMPTÉ ===`);
  for (const table of [
    "erp_payment_term_lines",
    "erp_payment_terms",
    "erp_services",
    "erp_rate_cards",
    "erp_service_families",
  ]) {
    await sql.query(`DELETE FROM "${table}" WHERE tenant_id = ${quote(T)}`);
  }
  await sql.query(`DELETE FROM kernel_tenants WHERE id = ${quote(T)}`);
  let residu = 0;
  for (const table of [
    "erp_payment_term_lines",
    "erp_payment_terms",
    "erp_services",
    "erp_rate_cards",
    "erp_service_families",
  ]) {
    const r = await sql.query(`SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id = ${quote(T)}`);
    residu += r[0].n;
    console.log(`  ${table} : ${r[0].n}`);
  }
  const tenantReste = await sql.query(`SELECT count(*)::int AS n FROM kernel_tenants WHERE id = ${quote(T)}`);
  residu += tenantReste[0].n;
  console.log(`  kernel_tenants (tenant de preuve) : ${tenantReste[0].n}`);
  if (residu !== 0) fail(`RÉSIDU ${residu}`);
  else ok("résidu compté : 0");
}

console.log(problems === 0 ? "\n0031 : PREUVE OK — le modèle de tarification est en base" : `\n0031 : ${problems} écart(s)`);
console.log(`APPLY_EXIT=${problems === 0 ? 0 : 1}`);
process.exit(problems === 0 ? 0 : 1);
