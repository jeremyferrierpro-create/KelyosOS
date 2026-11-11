/**
 * specs/043 T025 (FR-008, SC-004) — PREUVE LIVE du moteur de tarification, contre **Neon réel**.
 *
 * Cinq mouvements, dans le plan § 2.5, joués sur deux tenants ÉPHÉMÈRES (preuve + voisin) :
 *   M1 écriture/relecture en tenant : famille, prestation, carte de taux ;
 *   M2 **remplacement à date** puis relecture : les deux cartes existent et chacune résout à sa date ;
 *   M3 cinq **refus nommés** : deux périodes chevauchées, somme d'échéances ≠ 10 000, marge 10 000,
 *      change absent, tentative de mutation d'une carte ;
 *   M4 **cloisonnement lu depuis le tenant voisin** : le voisin ne voit rien et ne peut rien toucher ;
 *   M5 **résidu compté à 0**, et **aucune valeur d'environnement affichée** (longueurs seulement).
 *
 * Ce que ce fichier prouve que ni un mock ni un `route.test.ts` ne peuvent prouver : que les
 * `CHECK`, l'`EXCLUDE USING gist` et l'index partiel de `0031` **mordent dans la base elle-même** —
 * un module PUR qui refuse n'engage pas la base ; une base qui refuse n'est pas une intention.
 *
 * PRÉFLET OBLIGATOIRE : la migration `0031_pricing_engine.sql` doit être **appliquée en base**. Son
 * application est un acte d'écriture dans la base de l'atelier (T008 = W1) et exige l'accord DATÉ du
 * propriétaire. Sans cet accord, le script s'arrête **avant la première instruction d'écriture** et le
 * dit avec la mesure (`to_regclass`, table par table) : il ne simule pas la preuve et ne se colore pas
 * en succès.
 *
 * Exécution :  node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-pricing-live.ts
 *              (sortie : log/v6-verify-pricing.log)
 */
import { eq, inArray, sql } from "drizzle-orm";

import * as dotenv from "dotenv";

import {
  erpFxRates,
  erpPaymentTermLines,
  erpPaymentTerms,
  erpPriceVersionLines,
  erpPriceVersions,
  erpPricingSettings,
  erpPricingTraces,
  erpRateCards,
  erpServiceFamilies,
  erpServices,
  getDb,
  isDatabaseConfigured,
  kernelTenants,
} from "../src/lib/db";
import { pgErrorCode, pgErrorConstraint } from "../src/lib/db/pg-error";
import { assertCardMutation, findCardOverlap, resolveCardAt } from "../src/lib/pricing/rate-card";
import { assertScheduleLines } from "../src/lib/pricing/schedule";
import { PricingError } from "../src/lib/pricing/refs";
import { priceEstimate } from "../src/lib/services/estimate";
import { assertCloseOnlyKeys } from "../src/lib/services/services-input";
import {
  closeRateCard,
  createService,
  insertRateCard,
  listRateCards,
  listServices,
  readPricingSettings,
  writePricingSettings,
} from "../src/lib/services/store";

dotenv.config({ path: ".env.local" });

const MARQUE = `v6-pricing-${Date.now().toString(36)}`;

const TABLES_0031 = [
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

let jouees = 0;
let rouges = 0;

/** Une assertion dit la valeur MESURÉE. Un refus attendu et obtenu est une ligne `[OK]`. */
function assert(label: string, cond: boolean, mesure: string): void {
  jouees += 1;
  if (cond) {
    console.log(`  [OK]    ${label} · ${mesure}`);
  } else {
    rouges += 1;
    console.log(`  [ROUGE] ${label} · ${mesure}`);
  }
}

/** Joue une instruction qui DOIT refuser : rendre une valeur est la rougeur. */
async function attendantErreur<T>(label: string, promise: Promise<T>): Promise<unknown | null> {
  try {
    const r = await promise;
    jouees += 1;
    rouges += 1;
    console.log(`  [ROUGE] ${label} · aucune erreur levée, rendu : ${JSON.stringify(r).slice(0, 140)}`);
    return null;
  } catch (e) {
    return e;
  }
}

function codeDeErreur(e: unknown): string {
  return e instanceof PricingError ? e.code : `base/${pgErrorCode(e) ?? "?"}`;
}

function dumpCause(err: unknown): void {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const e = current as { message?: unknown; code?: unknown; constraint?: unknown; constraint_name?: unknown; cause?: unknown };
    console.error(`  [cause ${depth}] message=${e.message}`);
    if (e.code) console.error(`  [cause ${depth}] SQLSTATE=${e.code} constraint=${e.constraint ?? e.constraint_name}`);
    current = e.cause;
  }
}

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL ?? process.env.NEON_DATABASE_URL ?? "";
  console.log(`DATABASE_URL : ${url.length > 0 ? `présent, longueur ${url.length}` : "ABSENT"} (valeur jamais affichée)`);
  if (!isDatabaseConfigured()) {
    console.log("ARRET : base non configurée — la preuve live exige Neon réel, 0 assertion jouée.");
    process.exit(3);
  }

  const db = getDb();

  /* ------------------------------------------------------------ PRÉFLET : 0031 est-elle en base ? */

  const relus = await db.execute(
    sql`SELECT t AS name, to_regclass('public.' || t) AS reg FROM unnest(string_to_array(${TABLES_0031.join(",")}, ',')) AS t`,
  );
  const lignes = (relus as unknown as { rows?: Array<{ name: string; reg: string | null }> }).rows ?? [];
  const absentes = lignes.filter((r) => r.reg === null);

  console.log(`\nPRÉFLET 0031 — tables absentes en base : ${absentes.length} / ${TABLES_0031.length}`);
  for (const t of absentes) console.log(`  ABSENTE : ${t.name}`);

  if (absentes.length > 0) {
    console.log(
      "\nARRET : `0031_pricing_engine.sql` n'est pas appliquée dans la base de l'atelier.\n" +
        "Son application est T008 (W1) : un acte d'écriture qui exige l'accord DATÉ du propriétaire,\n" +
        "lequel n'est pas consigné. Ce script ne SIMULE PAS la preuve — 0 assertion jouée, sortie 3.\n" +
        "Hors base, tout le reste de la feature est vert : log/v6-e9-socle.log (2936 tests),\n" +
        "log/v6-e9-build.log (75 routes /api), log/v6-e9-probe.log (0 calcul client).",
    );
    process.exit(3);
  }

  /* ------------------------------------------------------------ M1 — écrire puis relire en tenant */

  console.log("\nM1 — famille, prestation, carte : écrire puis RELIRE dans le même tenant");
  const [tenantA] = await db
    .insert(kernelTenants)
    .values({ slug: `${MARQUE}-a`, name: "Vérif pricing A", isDemo: true, countryCode: "FR" })
    .returning();
  const [tenantB] = await db
    .insert(kernelTenants)
    .values({ slug: `${MARQUE}-b`, name: "Vérif pricing voisin", isDemo: true })
    .returning();
  const tA = tenantA!.id;
  const tB = tenantB!.id;

  const reglages = await writePricingSettings(tA, {
    defaultCurrency: "EUR",
    familyMargins: [{ code: "web_build", targetMarginBps: 3000 }],
  });
  assert("T-A monnaie relue", reglages.defaultCurrency === "EUR", `defaultCurrency = ${reglages.defaultCurrency}`);
  assert(
    "T-A famille née avec sa marge",
    reglages.families.length === 1 && reglages.families[0]!.targetMarginBps === 3000,
    `familles = ${reglages.families.length}, marge = ${reglages.families[0]?.targetMarginBps}`,
  );
  const famille = reglages.families[0]!;

  const prestation = await createService(tA, { code: `${MARQUE}-site`, title: "Site vitrine", familyCode: "web_build", unit: "flat" }, null);
  assert("T-A prestation relue", prestation.title === "Site vitrine" && prestation.unit === "flat", `code = ${prestation.code}, unit = ${prestation.unit}`);

  const carte = await insertRateCard(
    tA,
    { rateKind: "bill", familyId: famille.id, roleCode: null, rateCents: 450_000, currency: "EUR", unit: "day", validFrom: "2026-01-01", validTo: null },
    null,
  );
  const cartesRelues = await listRateCards(tA, { rateKind: "bill" });
  assert("T-A carte relue à son taux", carte.rateCents === 450_000 && cartesRelues.length === 1, `rate_cents = ${carte.rateCents}, cartes = ${cartesRelues.length}`);

  /* ------------------------------------------------------------ M2 — remplacer à DATE (D14) */

  console.log("\nM2 — remplacer à compter du 01/09/2026 : clôturer PUIS insérer, et résoudre à chaque date");
  const cloturee = await closeRateCard(tA, carte.id, "2026-09-01", null);
  assert("T-B clôture rendue", cloturee !== null && cloturee.validTo === "2026-09-01", `valid_to = ${cloturee?.validTo}`);

  await insertRateCard(
    tA,
    { rateKind: "bill", familyId: famille.id, roleCode: null, rateCents: 480_000, currency: "EUR", unit: "day", validFrom: "2026-09-01", validTo: null },
    null,
  );
  const deux = await listRateCards(tA, { rateKind: "bill" });
  assert("T-B les deux périodes coexistent", deux.length === 2, `cartes = ${deux.length}`);

  const avant = resolveCardAt(deux, { at: "2026-06-01", rateKind: "bill", familyId: famille.id, roleCode: null });
  const apres = resolveCardAt(deux, { at: "2026-10-01", rateKind: "bill", familyId: famille.id, roleCode: null });
  assert("T-B résolution avant le 01/09", avant.rateCents === 450_000, `à 2026-06-01 → ${avant.rateCents}`);
  assert("T-B résolution après le 01/09", apres.rateCents === 480_000, `à 2026-10-01 → ${apres.rateCents}`);

  /* ------------------------------------------------------------ M3 — cinq refus nommés */

  console.log("\nM3 — les cinq refus, joués (un refus attendu qui ne vient pas est une ROUGE)");

  const chevauchee = await attendantErreur(
    "T-C deux périodes qui se recouvrent",
    insertRateCard(tA, { rateKind: "bill", familyId: famille.id, roleCode: null, rateCents: 500_000, currency: "EUR", unit: "day", validFrom: "2026-03-01", validTo: null }, null),
  );
  // La candidate n'a pas encore d'`id` (elle est à insérer) : `id: ""` n'exclut personne de la
  // comparaison, ce qui est exactement ce que l'on veut — une carte neuve ne doit pas se pardonner.
  const purChevauchement = findCardOverlap(deux, {
    id: "",
    rateKind: "bill",
    familyId: famille.id,
    roleCode: null,
    rateCents: 500_000,
    currency: "EUR",
    unit: "day",
    validFrom: "2026-03-01",
    validTo: null,
  });
  assert("T-C le module pur nomme la période", purChevauchement !== null && purChevauchement.avec.id === carte.id, `avec = ${purChevauchement?.avec.id}`);
  assert(
    "T-C la base refuse aussi (EXCLUDE)",
    chevauchee !== null && pgErrorConstraint(chevauchee) === "erp_rate_cards_period_excl",
    `sqlstate = ${pgErrorCode(chevauchee)}, contrainte = ${pgErrorConstraint(chevauchee)}`,
  );

  const sommeFausse = await attendantErreur(
    "T-D somme d'échéances ≠ 10 000",
    Promise.resolve().then(() =>
      assertScheduleLines([
        { position: 1, shareBps: 3000, amountCents: null },
        { position: 2, shareBps: 5000, amountCents: null },
      ]),
    ),
  );
  assert("T-D `SCHEDULE_SHARE_SUM`", codeDeErreur(sommeFausse) === "SCHEDULE_SHARE_SUM", `code = ${codeDeErreur(sommeFausse)}`);

  await db.insert(erpPaymentTerms).values({ tenantId: tA, code: "deposit_30", label: "Acompté + solde" });
  const [terme] = await db.select().from(erpPaymentTerms).where(eq(erpPaymentTerms.tenantId, tA));
  // `trigger_code` a un défaut (`on_acceptance`) et `date_chk` exige un délai pour tout déclencheur
  // hors `date` : sans `due_after_days`, c'est CETTE contrainte qui mordrait en premier et l'épreuve
  // ne dirait plus rien de `share_chk`. La ligne est donc écrite licite sur la date, hors bornes sur
  // la part — c'est la borne de la part que l'on joue.
  const partHorsColonne = await attendantErreur(
    "T-D la base borne chaque part (10 001 bps)",
    db
      .insert(erpPaymentTermLines)
      .values({ tenantId: tA, termId: terme!.id, position: 1, shareBps: 10_001, dueAfterDays: 30 }),
  );
  assert(
    "T-D `erp_payment_term_lines_share_chk` mord",
    partHorsColonne !== null &&
      pgErrorCode(partHorsColonne) === "23514" &&
      pgErrorConstraint(partHorsColonne) === "erp_payment_term_lines_share_chk",
    `sqlstate = ${pgErrorCode(partHorsColonne)}, contrainte = ${pgErrorConstraint(partHorsColonne)}`,
  );

  const margeCent = await attendantErreur(
    "T-E marge cible à 10 000 bps",
    db.insert(erpServiceFamilies).values({ tenantId: tA, code: "training", label: "Formation", targetMarginBps: 10_000 }),
  );
  assert(
    "T-E `erp_service_families_margin_chk` mord",
    margeCent !== null && pgErrorCode(margeCent) === "23514" && pgErrorConstraint(margeCent) === "erp_service_families_margin_chk",
    `sqlstate = ${pgErrorCode(margeCent)}, contrainte = ${pgErrorConstraint(margeCent)}`,
  );

  const changeAbsent = await attendantErreur(
    "T-F chiffrage en devise sans taux de change",
    priceEstimate(tA, { at: "2026-06-01", taxBps: 2000, currency: "XAF", items: [{ kind: "service", serviceId: prestation.id }] }, null),
  );
  assert("T-F `FX_RATE_ABSENT`", codeDeErreur(changeAbsent) === "FX_RATE_ABSENT", `code = ${codeDeErreur(changeAbsent)}`);
  const versionsApresRefus = await db.select({ id: erpPriceVersions.id }).from(erpPriceVersions).where(eq(erpPriceVersions.tenantId, tA));
  assert("T-F aucune version écrite sur refus", versionsApresRefus.length === 0, `versions = ${versionsApresRefus.length}`);

  const mutationRoute = await attendantErreur(
    "T-G mutation d'une carte (garde de la route)",
    Promise.resolve().then(() => assertCloseOnlyKeys({ id: carte.id, rateCents: 999 })),
  );
  assert("T-G `RATE_CARD_IMMUTABLE` rendu sur les CLÉS", codeDeErreur(mutationRoute) === "RATE_CARD_IMMUTABLE", `code = ${codeDeErreur(mutationRoute)}`);
  const mutationPure = await attendantErreur(
    "T-G mutation d'une carte (module pur)",
    Promise.resolve().then(() => assertCardMutation(carte, { rateCents: 999 })),
  );
  assert("T-G `assertCardMutation` nommé", mutationPure instanceof PricingError, `code = ${codeDeErreur(mutationPure)}`);

  /* ------------------------------------------------------------ M4 — cloisonnement depuis le voisin */

  console.log("\nM4 — le tenant voisin ne voit RIEN et ne peut RIEN toucher");
  const reglagesVoisin = await readPricingSettings(tB);
  assert("T-H le voisin ne voit aucune famille", reglagesVoisin.families.length === 0, `familles du voisin = ${reglagesVoisin.families.length}`);
  const cartesVoisin = await listRateCards(tB, { rateKind: "bill" });
  const servicesVoisin = await listServices(tB);
  assert(
    "T-H le voisin ne voit aucune carte ni prestation",
    cartesVoisin.length === 0 && servicesVoisin.length === 0,
    `cartes = ${cartesVoisin.length}, prestations = ${servicesVoisin.length}`,
  );

  const voisinTenteClore = await closeRateCard(tB, carte.id, "2026-12-01", null);
  assert("T-H le voisin ne clôture PAS la carte d'un autre", voisinTenteClore === null, `ligne rendue = ${voisinTenteClore === null ? "aucune" : "une"}`);
  const carteRechargee = await listRateCards(tA, { rateKind: "bill" });
  assert(
    "T-H la carte de A est restée à sa date de clôture",
    carteRechargee.find((c) => c.id === carte.id)?.validTo === "2026-09-01",
    `valid_to = ${carteRechargee.find((c) => c.id === carte.id)?.validTo}`,
  );

  /* ------------------------------------------------------------ M5 — résidu compté à 0 */

  console.log("\nM5 — nettoyage et résidu MESURÉ");
  const tablesLiees = [
    erpPriceVersionLines,
    erpPricingTraces,
    erpPriceVersions,
    erpPaymentTermLines,
    erpPaymentTerms,
    erpRateCards,
    erpServices,
    erpServiceFamilies,
    erpFxRates,
    erpPricingSettings,
  ] as const;
  for (const t of tablesLiees) {
    await db.delete(t).where(inArray(t.tenantId, [tA, tB]));
  }
  await db.delete(kernelTenants).where(inArray(kernelTenants.id, [tA, tB]));

  let residu = 0;
  for (const t of tablesLiees) {
    const reste = await db.select({ id: t.id }).from(t).where(inArray(t.tenantId, [tA, tB]));
    residu += reste.length;
  }
  residu += (await db.select({ id: kernelTenants.id }).from(kernelTenants).where(inArray(kernelTenants.id, [tA, tB]))).length;
  assert("T-I résidu 0 sur les dix tables et les deux tenants", residu === 0, `lignes résiduelles = ${residu}`);

  console.log(`\nASSERTIONS : ${jouees} jouées, ${rouges} rouges.`);
  if (rouges > 0) {
    console.log("\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n");
    process.exit(1);
  }
  console.log("\n✅ PREUVE LIVE TARIFICATION VERTE SUR NEON RÉEL.\n");
  process.exit(0);
}

main().catch((err) => {
  dumpCause(err);
  die(err instanceof Error ? err.message : String(err));
});
