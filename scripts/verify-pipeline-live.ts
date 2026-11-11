/**
 * specs/044 T033 (FR-011, SC-006) — PREUVE LIVE du pipeline, des relances et de l'échéancier,
 * contre **Neon réel**.
 *
 * **Cinq mouvements** (plan § 2.5) :
 *   M1 créer, dans un tenant de preuve nommé, un contact, une affaire et une facture, puis les RELIRE ;
 *   M2 poser un échéancier de **trois** lignes dont la somme fait **exactement 10 000 bps**, relire les
 *      lignes écrites **et** les montants résolus sur le total du document ;
 *   M3 programmer une relance `mail`, relire la ligne `crm_followups` (`result` NULL, `due_on` posé) ;
 *   M4 relire `kernel_mail_outbox` : **0 ligne** — voir l'écart consigné plus bas ;
 *   M5 rapprocher un règlement **ciblé sur une échéance**, puis relire l'état **dérivé** ligne à ligne.
 *
 * **Neuf refus nommés** (plan § 2.5, rendu ici par les codes et les contrainte réellement mesurés) :
 * étape hors liste, somme fausse, XOR part/montant violé, échéance déjà rapprochée que l'on veut
 * réécrire, recul d'étape, relance close avant son jour, cross-tenant lu depuis un voisin, `result`
 * sans auteur, suppression d'une échéance rapprochée.
 *
 * ÉCART AVEC LE PLAN, CONSIGNÉ (et non ravalé) : le plan § 2.5 écrivait M4 « relire la ligne d'outbox
 * en `approval_required` ». La loi **jouée** du module est autre, et plus forte : `scheduleFollowup`
 * n'écrit **qu'une** ligne `crm_followups` — « Programmer n'envoie rien » (invariant 4) — donc **une
 * ligne d'outbox est absente**, et c'est ce que M4 vérifie en base. Le mouvement a été **écrit contre
 * la mesure**, pas contre la prose du plan.
 *
 * PRÉFLET OBLIGATOIRE : `drizzle/0032_pipeline_followups_schedules.sql` doit être **appliquée en
 * base** (deux tables **et** la colonne `erp_payments.installment_id`). Son application est l'acte
 * **D-1** (case T010) : un acte d'écriture dans la base de l'atelier qui exige l'accord **daté** du
 * propriétaire. Sans cet accord, le script s'arrête **avant la première instruction d'écriture** et le
 * dit avec la mesure (`to_regclass`, `information_schema`) : il ne simule pas la preuve et ne se colore
 * pas en succès — **sortie 3, 0 assertion jouée**.
 *
 * Le préflight mesure **les trois** objets, et pas seulement les tables : la colonne seule peut manquer
 * (mesuré le 04/11, `log/v7-gate-7-sonde.log` — c'est exactement ce qui a rougi la porte Playwright).
 *
 * Exécution :  node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-pipeline-live.ts
 *              (sortie : log/v7-verify-pipeline.log)
 */
import { and, eq, inArray, sql, count } from "drizzle-orm";
import * as dotenv from "dotenv";

import {
  crmContacts,
  crmDeals,
  crmFollowups,
  crmPartyAddresses,
  erpDocumentInstallments,
  erpDocumentLines,
  erpDocuments,
  erpNumberSequences,
  erpPayments,
  getDb,
  isDatabaseConfigured,
  kernelMailOutbox,
  kernelPrincipals,
  kernelTenants,
} from "../src/lib/db";
import { pgErrorCode, pgErrorConstraint } from "../src/lib/db/pg-error";
import { closeFollowup, listFollowups, scheduleFollowup } from "../src/lib/crm/followups-store";
import { FollowupError } from "../src/lib/crm/followups";
import { createDeal, dealInTenant, updateDeal } from "../src/lib/crm/repository";
import { InstallmentError } from "../src/lib/erp/installments";
import { deleteSchedule, poseInstallments, readSchedule } from "../src/lib/erp/installments-store";
import { addPayment, createDocument, getDocument, updateDocument } from "../src/lib/erp/repository";
import { draftFromCreate } from "../src/lib/erp/erp-input";
import { todayIsoUtc } from "../src/lib/erp/schedule";
import { PricingError } from "../src/lib/pricing/refs";

dotenv.config({ path: ".env.local" });

const MARQUE = `v7-pipeline-${Date.now().toString(36)}`;

/** Les deux tables nées de `0032`, et la colonne additif de cette même migration. */
const TABLES_0032 = ["crm_followups", "erp_document_installments"];
const COLONNE_0032 = { table: "erp_payments", colonne: "installment_id" };

let jouees = 0;
let rouges = 0;

/** Une assertion dit la valeur **MESURÉE**. Un refus attendu et obtenu est une ligne `[OK]`. */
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

/** Un refus porte son **code**, qu'il vienne d'un module ou de la base : c'est ce que la ligne rend. */
function codeDeErreur(e: unknown): string {
  if (e instanceof FollowupError) return e.code;
  if (e instanceof InstallmentError) return e.code;
  if (e instanceof PricingError) return e.code;
  if (e instanceof Error && "code" in e && typeof (e as { code: unknown }).code === "string") {
    return `${(e as { code: string }).code} (non nommé ci-dessus)`;
  }
  return `base/${pgErrorCode(e) ?? "?"}`;
}

function dumpCause(err: unknown): void {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const e = current as { message?: unknown; code?: unknown; constraint?: unknown; constraint_name?: unknown; cause?: unknown };
    console.error(`  [cause ${depth}] message=${e.message}`);
    if (e.code) console.error(`  [cause ${depth}] SQLSTATE=${e.code} contrainte=${e.constraint ?? e.constraint_name}`);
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
    console.log("ARRÊT : base non configurée — la preuve live exige Neon réel, 0 assertion jouée.");
    process.exit(3);
  }

  const db = getDb();

  /* ------------------------------------------- PRÉFLET : 0032 est-elle en base, intégralement ? */

  const relus = await db.execute(
    sql`SELECT t AS name, to_regclass('public.' || t) AS reg
        FROM unnest(string_to_array(${TABLES_0032.join(",")}, ',')) AS t`,
  );
  const lignesPreflet =
    (relus as unknown as { rows?: Array<{ name: string; reg: string | null }> }).rows ?? [];
  const tablesAbsentes = lignesPreflet.filter((r) => r.reg === null);

  const colonneLue = await db.execute(
    sql`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${COLONNE_0032.table}
          AND column_name = ${COLONNE_0032.colonne}`,
  );
  const colonnePresente =
    ((colonneLue as unknown as { rows?: Array<{ column_name: string }> }).rows ?? []).length > 0;

  console.log(
    `\nPRÉFLET 0032 — tables absentes : ${tablesAbsentes.length} / ${TABLES_0032.length}, ` +
      `colonne ${COLONNE_0032.table}.${COLONNE_0032.colonne} présente : ${colonnePresente}`,
  );
  for (const t of tablesAbsentes) console.log(`  ABSENTE : ${t.name}`);
  if (!colonnePresente) console.log(`  ABSENTE : ${COLONNE_0032.table}.${COLONNE_0032.colonne}`);

  if (tablesAbsentes.length > 0 || !colonnePresente) {
    console.log(
      "\nARRÊT : `0032_pipeline_followups_schedules.sql` n'est pas appliquée dans la base de l'atelier.\n" +
        "Son application est T010 (acte **D-1**) : un acte d'écriture qui exige l'accord **daté** du\n" +
        "propriétaire, lequel n'est pas consigné à ce jour. Ce script ne SIMULE PAS la preuve —\n" +
        "**0 assertion jouée, sortie 3** : les cinq mouvements et les neuf refus sont écrits, typés,\n" +
        "rejouables dès l'acte signé, et **rien de ce qui n'a pas été joué n'est crédité ici**.\n" +
        "Hors base, tout le reste de la feature est vert : `log/v7-gate-3-socle.log` (3146 tests),\n" +
        "`log/v7-gate-6-audit.log` (`total : 0`), `log/v7-gate-8-build.log` (`BUILD_EXIT=0`).\n" +
        "Ce que l'absence de l'acte coûte **déjà**, mesuré hors de ce script : la porte Playwright\n" +
        "`log/v7-gate-7-playwright.log` rend 1 rouge (`e2e/navigation-parcours.spec.ts` N2) dont la cause\n" +
        "est **cette colonne absente** — `log/v7-gate-7-sonde.log` : `column \"installment_id\" does not exist`.",
    );
    process.exit(3);
  }

  /* ------------------------------------------------------- M1 — écrire puis relire dans le tenant */

  console.log("\nM1 — contact, affaire, facture : écrire puis RELIRE dans le tenant de preuve");
  const [tenantA] = await db
    .insert(kernelTenants)
    // Le tenant de preuve déclare un pays et l'acheteur une adresse de facturation : la garde
    // d'émission EN 16931 (`checkEmissionReadiness`, feature 027) bloque `draft → sent` sans ces deux
    // données. Or `canReceivePayment` (feature 018) refuse tout règlement sur une facture non émise :
    // sans émission jouée, M5 ne peut pas approcher une échéance et R4/R9 n'ont plus de plan rapproché.
    .values({ slug: `${MARQUE}-a`, name: "Vérif pipeline A", isDemo: true, countryCode: "FR" })
    .returning();
  const [tenantB] = await db
    .insert(kernelTenants)
    .values({ slug: `${MARQUE}-b`, name: "Vérif pipeline voisin", isDemo: true })
    .returning();
  const tA = tenantA!.id;
  const tB = tenantB!.id;
  const [principal] = await db
    .insert(kernelPrincipals)
    .values({ tenantId: tA, label: "verify-pipeline", kind: "human", scopes: [] })
    .returning();
  const auteur = principal!.id;

  const [contactA] = await db
    .insert(crmContacts)
    .values({ tenantId: tA, name: "Client preuve", status: "client" })
    .returning();
  await db
    .insert(crmPartyAddresses)
    .values({ tenantId: tA, contactId: contactA!.id, role: "billing", line1: "1 rue de la Preuve", countryCode: "FR" });
  const [contactB] = await db
    .insert(crmContacts)
    .values({ tenantId: tB, name: "Voisin preuve", status: "lead" })
    .returning();

  const affaire = await createDeal(
    tA,
    { contactId: contactA!.id, title: `${MARQUE} — affaire de preuve`, amountCents: 1_200_000, currency: "EUR", stage: "new", expectedCloseDate: "2026-12-31", notes: null },
    auteur,
  );
  assert("T-A affaire relue à son étape", affaire.stage === "new" && affaire.contactId === contactA!.id, `stage = ${affaire.stage}, contact = ${affaire.contactId.slice(0, 8)}`);

  const ecritureDoc = await createDocument(
    tA,
    draftFromCreate({
      kind: "invoice",
      contactId: contactA!.id,
      operationNature: "services",
      lines: [{ description: "Prestation de preuve", quantityHundredths: 100, unitPriceCents: 1_200_000, taxBps: 2000 }],
    }),
    auteur,
  );
  if (!ecritureDoc.ok) die(`M1 : la facture de preuve est refusée par le dépôt : ${ecritureDoc.error.message}`);
  const facture = ecritureDoc.ok ? ecritureDoc.document : null;
  const relue = await getDocument(tA, facture!.id);
  assert(
    "T-A facture relue avec son total SERVEUR",
    relue !== null && relue.totalCents > 0 && relue.number !== null,
    `numéro = ${relue?.number}, total_cents = ${relue?.totalCents}`,
  );

  /* ------------------------------------- M2 — poser l'échéancier (3 lignes, somme 10 000 bps) */

  console.log("\nM2 — trois lignes à 30/30/40 % : la somme est jugée AVANT l'écriture, le montant APRÈS");
  const troisLignes = [
    { position: 1, label: "Apport", shareBps: 3000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01", sourceTermsCode: null },
    { position: 2, label: "Milieu", shareBps: 3000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-01-05", sourceTermsCode: null },
    { position: 3, label: "Solde", shareBps: 4000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-02-05", sourceTermsCode: null },
  ] as const;

  const pose = await poseInstallments(tA, { documentId: facture!.id, totalCents: facture!.totalCents, lines: troisLignes.map((l) => ({ ...l })) });
  assert("T-B pose acceptée", pose.ok === true, pose.ok ? `lignes = ${pose.lines.length}, total = ${pose.totalCents}` : `refus = ${pose.reason}`);
  const echeances = pose.ok ? pose.lines : [];
  assert(
    "T-B la part écrite, le montant **résolu** (pas la promesse figée)",
    echeances.length === 3 && echeances[0]!.shareBps === 3000 && echeances[0]!.amountCents === null,
    `parts = ${echeances.map((e) => e.shareBps).join("/")}, montants stockés = ${echeances.map((e) => e.amountCents).join("/")}`,
  );
  const sommeResolue = echeances.reduce((s, e) => s + (e.shareBps ?? 0), 0);
  assert("T-B somme des parts = 10 000 bps", sommeResolue === 10_000, `somme = ${sommeResolue}`);

  /* ----------------------------------------------------- M3 — programmer une relance `mail` */

  console.log("\nM3 — programmer une relance : UNE ligne `crm_followups`, et rien d'autre");
  const aujourdHui = todayIsoUtc();
  const dueOn = aujourdHui;
  /** Un jour de relance **à venir**, calculé sur 30 jours : la date du jour n'est pas une cible d'échéance. */
  const dansTrenteJours = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const programmation = await scheduleFollowup(
    tA,
    { dealId: affaire.id, channel: "mail", dueOn, templateCode: "relance_devis", title: "Relance de preuve", notes: null },
    auteur,
  );
  assert("T-C relance programmée", programmation.ok === true, programmation.ok ? `id = ${programmation.followup.id.slice(0, 8)}, result = ${programmation.followup.result}` : `refus = ${programmation.reason}`);
  const relanceId = programmation.ok ? programmation.followup.id : "";
  const relanceLue = await listFollowups(tA, { limit: 10, dealId: affaire.id });
  assert(
    "T-C relue ouverte, à son jour, avec son auteur",
    relanceLue.length === 1 && relanceLue[0]!.result === null && relanceLue[0]!.dueOn === dueOn && relanceLue[0]!.dueState === "today",
    `lignes = ${relanceLue.length}, result = ${relanceLue[0]?.result}, due_on = ${relanceLue[0]?.dueOn}, état dérivé = ${relanceLue[0]?.dueState}`,
  );

  /* ------------------------------- M4 — l'outbox : ce que « programmer » n'écrit PAS (0 ligne) */

  console.log("\nM4 — `kernel_mail_outbox` : la relance programmée n'y écrit RIEN (invariant 4)");
  const [compteOutbox] = await db
    .select({ n: count() })
    .from(kernelMailOutbox)
    .where(eq(kernelMailOutbox.tenantId, tA));
  assert("T-D aucune ligne d'outbox créée par la programmation", Number(compteOutbox?.n ?? 0) === 0, `lignes d'outbox du tenant de preuve = ${compteOutbox?.n}`);

  /* --------------------------- M5 — rapprocher un règlement ciblé, et relire l'état DÉRIVÉ */

  console.log("\nM5 — un règlement sur la première échéance, puis l'état lu **dérivé**, jamais stocké");
  // La facture de preuve est ÉMISE avant l'encaissement : `canReceivePayment` (feature 018, loi jouée
  // par `verify-erp-live.ts:249`) refuse `not_encaissable` tant que le document est `draft`. Ce n'est
  // pas la règle de la feature 044 qui est en cause — c'est la scène de preuve qui doit la précéder.
  const emission = await updateDocument(tA, facture!.id, { status: "sent" });
  const emise = await getDocument(tA, facture!.id);
  assert(
    "T-E la facture de preuve est émise (`sent`) avant l'encaissement",
    emise?.status === "sent",
    emission.ok
      ? `statut lu = ${emise?.status}`
      : `statut lu = ${emise?.status}, refus = ${emission.reason}${"message" in emission && emission.message ? ` :: ${emission.message}` : ""}`,
  );
  const premiere = echeances[0]!.id;
  // Le montant à payer se **lit** avant l'écriture : la part de 3 000 bps se résout sur le total du
  // document (1 440 000 €c TTC → 432 000 €c), pas sur le hors taxe. Écrire `360_000` dans la preuve
  // aurait payé 83 % de l'échéance et rendu `partial` : l'attendu doit venir de la mesure, pas d'une
  // constante que le texte de l'épreuve suppose.
  const horaireAvant = await readSchedule(tA, facture!.id, aujourdHui);
  const montantPremiere = horaireAvant?.lines.find((l) => l.id === premiere)?.amountCents ?? 0;
  assert(
    "T-E la première échéance porte son montant **résolu** (3 000 bps du total)",
    montantPremiere === Math.round((facture!.totalCents * 3000) / 10_000),
    `montant résolu = ${montantPremiere} pour un total de ${facture!.totalCents}`,
  );
  const reglement = await addPayment(
    tA,
    { documentId: facture!.id, installmentId: premiere, amountCents: montantPremiere, paidOn: aujourdHui },
    auteur,
  );
  assert("T-E règlement accepté sur sa cible", reglement.ok === true, reglement.ok ? `montant = ${reglement.payment.amountCents}` : `refus = ${reglement.reason}`);
  const horaire = await readSchedule(tA, facture!.id, aujourdHui);
  const etatLigne1 = horaire?.lines.find((l) => l.id === premiere)?.state ?? "(absente)";
  assert(
    "T-E l'échéance réglée est `paid`, les deux autres `unpaid`",
    etatLigne1 === "paid" && (horaire?.lines ?? []).filter((l) => l.state === "unpaid").length === 2,
    `état ligne 1 = ${etatLigne1}, unpaid = ${(horaire?.lines ?? []).filter((l) => l.state === "unpaid").length}`,
  );
  assert(
    "T-E le document porte son encaissé",
    (horaire?.document.paidCents ?? 0) === montantPremiere,
    `paid_cents = ${horaire?.document.paidCents}, attendu ${montantPremiere}`,
  );
  const colonnesEtat = await db.execute(
    sql`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'erp_document_installments'
          AND column_name IN ('state', 'status', 'settled', 'paid_cents')`,
  );
  const nColonneEtat = ((colonnesEtat as unknown as { rows?: unknown[] }).rows ?? []).length;
  assert("T-F l'état n'est PAS une colonne : il est dérivé à la lecture", nColonneEtat === 0, `colonnes d'état dans le schéma = ${nColonneEtat}`);

  /* ------------------------------------------------------ R — les neuf refus nommés, joués */

  console.log("\nR — les neuf refus (un refus attendu qui ne vient pas est une ROUGE)");

  // R1 — étape hors liste : la base, pas seulement le module (`crm_deals_stage_chk`, **remplacé** par 0032).
  const etapeFausse = await attendantErreur(
    "R1 affaire à une étape hors des dix",
    db.insert(crmDeals).values({ tenantId: tA, contactId: contactA!.id, title: "Étape inventée", stage: "gagnee" }),
  );
  assert(
    "R1 `crm_deals_stage_chk` mord en base",
    etapeFausse !== null && pgErrorCode(etapeFausse) === "23514" && pgErrorConstraint(etapeFausse) === "crm_deals_stage_chk",
    `sqlstate = ${pgErrorCode(etapeFausse)}, contrainte = ${pgErrorConstraint(etapeFausse)}`,
  );

  // R2 — somme fausse : 3 000 + 5 000 ≠ 10 000, jugé par le module shared avec la feature 043.
  const sommeFausse = await attendantErreur(
    "R2 échéancier dont les parts ne soldent pas le total",
    poseInstallments(tA, {
      documentId: facture!.id,
      totalCents: facture!.totalCents,
      lines: [
        { position: 1, label: "A", shareBps: 3000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01", sourceTermsCode: null },
        { position: 2, label: "B", shareBps: 5000, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn: "2027-01-05", sourceTermsCode: null },
      ],
    }),
  );
  assert("R2 `SCHEDULE_SHARE_SUM`", codeDeErreur(sommeFausse) === "SCHEDULE_SHARE_SUM", `code = ${codeDeErreur(sommeFausse)}`);
  const planApresR2 = await readSchedule(tA, facture!.id, aujourdHui);
  assert("R2 le refus n'a PAS effacé le plan posé en M2", (planApresR2?.lines ?? []).length === 3, `lignes relues = ${planApresR2?.lines.length}`);

  // R3 — XOR part/montant : le module refuse, et la contrainte `kind_chk` refuse aussi.
  const xorModule = await attendantErreur(
    "R3 une ligne avec part ET montant",
    poseInstallments(tA, {
      documentId: facture!.id,
      totalCents: facture!.totalCents,
      lines: [{ position: 1, label: "Les deux à la fois", shareBps: 10_000, amountCents: 1_200_000, triggerCode: "date", dueAfterDays: null, dueOn: "2026-12-01", sourceTermsCode: null }],
    }),
  );
  assert("R3 `INSTALLMENT_LINE_KIND`", codeDeErreur(xorModule) === "INSTALLMENT_LINE_KIND", `code = ${codeDeErreur(xorModule)}`);
  const xorBase = await attendantErreur(
    "R3 la base refuse la même ligne (écriture nue)",
    db.insert(erpDocumentInstallments).values({
      tenantId: tA,
      documentId: facture!.id,
      position: 9,
      label: "Écrite à la main",
      shareBps: 5000,
      amountCents: 600_000,
      triggerCode: "date",
      dueOn: "2026-12-31",
    }),
  );
  assert(
    "R3 `erp_document_installments_kind_chk` mord",
    xorBase !== null && pgErrorCode(xorBase) === "23514" && pgErrorConstraint(xorBase) === "erp_document_installments_kind_chk",
    `sqlstate = ${pgErrorCode(xorBase)}, contrainte = ${pgErrorConstraint(xorBase)}`,
  );

  // R4 — réécrire un plan dont une échéance a déjà reçu un règlement.
  const reecriture = await poseInstallments(tA, {
    documentId: facture!.id,
    totalCents: facture!.totalCents,
    lines: troisLignes.map((l) => ({ ...l, label: `(${MARQUE}) ${l.label}` })),
  });
  assert(
    "R4 pose refusée sur un plan rapproché",
    reecriture.ok === false && reecriture.reason === "reconciled" && reecriture.count === 1,
    reecriture.ok
      ? "aucun refus rendu"
      : reecriture.reason === "reconciled"
        ? `reason = ${reecriture.reason}, lignes rapprochées = ${reecriture.count}`
        : `reason = ${reecriture.reason}`,
  );

  // R5 — recul d'étape.
  const avancee = await updateDeal(tA, affaire.id, { stage: "qualified" });
  assert("R5 l'avancement est reçu", avancee.ok === true, avancee.ok ? `stage = ${avancee.deal.stage}` : `refus = ${avancee.reason}`);
  const recul = await updateDeal(tA, affaire.id, { stage: "new" });
  assert(
    "R5 le recul est refusé",
    recul.ok === false && recul.reason === "illegal_transition",
    recul.ok
      ? "le recul a été écrit"
      : recul.reason === "illegal_transition"
        ? `reason = ${recul.reason}, message = ${recul.message.slice(0, 60)}`
        : `reason = ${recul.reason}`,
  );
  const affaireRelue = await dealInTenant(tA, affaire.id);
  assert("R5 l'étape restée en base est bien celle d'avant le refus", affaireRelue !== null && affaireRelue.stage === "qualified", `stage = ${affaireRelue?.stage}`);

  // R6 — relance close avant son jour (la « date future exécutable » du plan).
  const plusTard = await scheduleFollowup(
    tA,
    { dealId: affaire.id, channel: "tel", dueOn: dansTrenteJours, templateCode: "relance_attente", title: "Rappel dans le mois", notes: null },
    auteur,
  );
  const tropTot = await closeFollowup(tA, plusTard.ok ? plusTard.followup.id : "", { result: "answered", completedOn: aujourdHui }, auteur);
  assert(
    "R6 clôture avant le jour attendu refusée",
    tropTot.ok === false && tropTot.reason === "closed_before_due",
    tropTot.ok
      ? "aucun refus rendu"
      : tropTot.reason === "closed_before_due"
        ? `reason = ${tropTot.reason}, due_on = ${tropTot.dueOn}, jours avant = ${tropTot.joursAvant}`
        : `reason = ${tropTot.reason}`,
  );

  // R7 — cross-tenant : le voisin ne voit rien, ne touche rien, et ne peut pas s'accrocher.
  const voisinTente = await scheduleFollowup(
    tB,
    { dealId: affaire.id, channel: "mail", dueOn, templateCode: "relance_devis", title: "Relance d'un autre", notes: null },
    null,
  );
  assert(
    "R7 la FK composite rend l'affaire d'un autre ABSENTE",
    voisinTente.ok === false && voisinTente.reason === "not_found",
    voisinTente.ok ? "la relance du voisin a été écrite" : `reason = ${voisinTente.reason}`,
  );
  const relancesVoisin = await listFollowups(tB, { limit: 10 });
  assert("R7 le voisin ne voit aucune relance", relancesVoisin.length === 0, `lignes vues = ${relancesVoisin.length}`);
  const echeancesVoisin = await readSchedule(tB, facture!.id, aujourdHui);
  assert("R7 le voisin ne voit aucun échéancier", echeancesVoisin === null, `plan rendu = ${echeancesVoisin === null ? "aucun" : "un"}`);

  // R8 — un `result` sans auteur : la base refuse le fait incomplet (`crm_followups_closure_chk`).
  const sansAuteur = await attendantErreur(
    "R8 écrire un résultat sans jour ni auteur",
    db.update(crmFollowups).set({ result: "answered" }).where(and(eq(crmFollowups.tenantId, tA), eq(crmFollowups.id, relanceId))),
  );
  assert(
    "R8 `crm_followups_closure_chk` mord",
    sansAuteur !== null && pgErrorCode(sansAuteur) === "23514" && pgErrorConstraint(sansAuteur) === "crm_followups_closure_chk",
    `sqlstate = ${pgErrorCode(sansAuteur)}, contrainte = ${pgErrorConstraint(sansAuteur)}`,
  );

  // R9 — supprimer l'échéance rapprochée. Le plan se retire **en bloc** : le verrou du dépôt ne
  // supprime aucune ligne quand une seule a été rapprochée, donc le `count` rendu est celui des
  // lignes RESTANTES du plan (3), pas celui des lignes rapprochées (1). Confondre les deux ferait
  // passer une preuve juste pour une rouge.
  const retrait = await deleteSchedule(tA, facture!.id);
  assert(
    "R9 retrait refusé sur un plan rapproché",
    retrait.deleted === false && retrait.reason === "reconciled" && retrait.count === echeances.length,
    retrait.deleted
      ? "le plan a été effacé"
      : retrait.reason === "reconciled"
        ? `reason = ${retrait.reason}, lignes du plan restées entières = ${retrait.count}`
        : `reason = ${retrait.reason}`,
  );

  /* ------------------------------------------------------ N — nettoyage et résidu MESURÉ à 0 */

  console.log("\nN — nettoyage et résidu MESURÉ");
  const tablesLiees = [
    erpPayments,
    erpDocumentInstallments,
    crmFollowups,
    crmDeals,
    crmPartyAddresses,
    erpDocumentLines,
    erpDocuments,
    erpNumberSequences,
    crmContacts,
    kernelMailOutbox,
    kernelPrincipals,
  ] as const;
  for (const t of tablesLiees) {
    await db.delete(t).where(inArray(t.tenantId, [tA, tB]));
  }
  await db.delete(kernelTenants).where(inArray(kernelTenants.id, [tA, tB]));

  let residu = 0;
  for (const t of tablesLiees) {
    const [reste] = await db
      .select({ n: count() })
      .from(t)
      .where(inArray(t.tenantId, [tA, tB]));
    residu += Number(reste?.n ?? 0);
  }
  {
    const [tenantsRestants] = await db
      .select({ n: count() })
      .from(kernelTenants)
      .where(inArray(kernelTenants.id, [tA, tB]));
    residu += Number(tenantsRestants?.n ?? 0);
  }
  assert(
    "T-G résidu 0 sur les tables liées et les deux tenants",
    residu === 0,
    `lignes résiduelles = ${residu} sur ${tablesLiees.length} tables comptées (compte rendu par le code, pas recopié)`,
  );

  console.log(`\nASSERTIONS : ${jouees} jouées, ${rouges} rouges.`);
  if (rouges > 0) {
    console.log("\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n");
    process.exit(1);
  }
  console.log("\n✅ PREUVE LIVE PIPELINE / RELANCES / ÉCHÉANCIER VERTE SUR NEON RÉEL.\n");
  process.exit(0);
}

main().catch((err) => {
  dumpCause(err);
  die(err instanceof Error ? err.message : String(err));
});
