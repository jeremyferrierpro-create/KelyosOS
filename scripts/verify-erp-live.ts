/**
 * Feature 018 — PREUVE LIVE de l'ERP gouverné, exécutée contre **Neon réel**.
 *
 * Un mock ne prouve jamais une intégration (mandat §11.3). Ce fichier ne se contente donc pas
 * d'appeler le dépôt : il confronte le code à la base elle-même, sur des tenants ÉPHÉMÈRES, et
 * vérifie que les `CHECK` de la migration 0018 MORDENT réellement — pas seulement ceux que
 * `repository.ts` croit appliquer. Les assertions sont étiquetées T-A→T-J ; chacune dit la
 * valeur MESURÉE, jamais une promesse.
 *
 * À l'issue, résidu ZÉRO vérifié : les tenants sont supprimés et le compte des lignes ERP/CRM
 * qui leurs restent liées est affiché à 0. Aucune donnée persistante, aucun seed.
 *
 * Exécution :  node node_modules/tsx/dist/cli.mjs scripts/verify-erp-live.ts
 * Requires :   DATABASE_URL (Neon) dans .env.local.
 */
import { and, eq, inArray, count } from "drizzle-orm";
import * as dotenv from "dotenv";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  crmContacts,
  erpDocuments,
  erpDocumentLines,
  erpPayments,
  erpNumberSequences,
} from "../src/lib/db";
import { pgErrorCode, pgErrorConstraint } from "../src/lib/db/pg-error";
import {
  addPayment,
  convertQuote,
  createDocument,
  deleteDocument,
  deriveDocumentState,
  getDocument,
  listDocumentLines,
  listDocuments,
  updateDocument,
} from "../src/lib/erp/repository";
import { draftFromCreate } from "../src/lib/erp/erp-input";
import { computeLineTaxCents, computeLineTotalCents } from "../src/lib/erp/money";
import { todayIsoUtc } from "../src/lib/erp/schedule";

dotenv.config({ path: ".env.local" });

let passed = 0;
let failed = 0;
const failures: string[] = [];

function assert(label: string, cond: boolean, measured: string): void {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${label} — ${measured}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  ✗ ${label} — ${measured}`);
  }
}

function die(msg: string): never {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
}

/** Vide la chaîne `cause` d'une erreur Drizzle/Neon : le message racine, pas l'enveloppe. */
function dumpCause(err: unknown): void {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const e = current as { message?: unknown; code?: unknown; constraint?: unknown; constraint_name?: unknown; detail?: unknown; cause?: unknown };
    console.error(`  [cause ${depth}] message=${e.message}`);
    if (e.code) console.error(`  [cause ${depth}] SQLSTATE=${e.code} constraint=${e.constraint ?? e.constraint_name}`);
    if (e.detail) console.error(`  [cause ${depth}] detail=${e.detail}`);
    current = e.cause;
  }
}

/** Un numéro `DE-<année>-<n>` dans l'année courante UTC, pour les écritures directes en base. */
const YEAR = new Date().getUTCFullYear();

async function main() {
  if (!isDatabaseConfigured()) {
    die("DATABASE_URL absent/invalide — la preuve live exige Neon réel, pas un dépôt simulé.");
  }
  const db = getDb();

  // Deux tenants éphémères : l'isolation se juge entre DEUX espaces, jamais dans un seul.
  const slugA = `verify-erp-a-${crypto.randomUUID().slice(0, 8)}`;
  const slugB = `verify-erp-b-${crypto.randomUUID().slice(0, 8)}`;
  const [tenantA] = await db
    .insert(kernelTenants)
    .values({ slug: slugA, name: "Vérif ERP A", isDemo: true })
    .returning();
  const [tenantB] = await db
    .insert(kernelTenants)
    .values({ slug: slugB, name: "Vérif ERP B", isDemo: true })
    .returning();
  const [principalA] = await db
    .insert(kernelPrincipals)
    .values({ tenantId: tenantA.id, label: "verify-erp", kind: "human", scopes: [] })
    .returning();

  const [contactA] = await db
    .insert(crmContacts)
    .values({ tenantId: tenantA.id, name: "Client A", status: "client" })
    .returning();
  const [contactB] = await db
    .insert(crmContacts)
    .values({ tenantId: tenantB.id, name: "Client B", status: "client" })
    .returning();

  const createdBy = principalA.id;
  const line = (description: string, qty: number, price: number, taxBps = 550) => ({
    description,
    quantityHundredths: qty,
    unitPriceCents: price,
    taxBps,
  });

  console.log(`\nPreuve live ERP — Neon réel, tenants éphémères ${tenantA.id.slice(0, 8)} / ${tenantB.id.slice(0, 8)}\n`);

  try {
    // T-A — La séquence est PAR TENANT : deux espaces créent chacun leur premier devis sous le
    // même numéro, sans se le disputer.
    const a1 = await createDocument(tenantA.id, draftFromCreate({ kind: "quote", contactId: contactA.id, lines: [line("Prestation A", 100, 1000)] }), createdBy);
    if (!a1.ok) die(`T-A création initiale refusée par le dépôt : ${a1.error.message}`);
    const b1 = await createDocument(tenantB.id, draftFromCreate({ kind: "quote", contactId: contactB.id, lines: [line("Prestation B", 100, 1000)] }), createdBy);
    const numA = a1.ok ? a1.document.number : "(échec)";
    const numB = b1.ok ? b1.document.number : "(échec)";
    assert("T-A isolation de numérotation par tenant", numA === `DE-${YEAR}-0001` && numB === `DE-${YEAR}-0001`, `A=${numA}, B=${numB}`);

    // T-B — Atomicité du compteur : 5 créations CONCURRENTES du même tenant produisent 5 numéros
    // consécutifs et uniques, sans trou ni collision (l'`UPSERT … RETURNING` sérialise en base).
    const burst = await Promise.all(
      Array.from({ length: 5 }, () =>
        createDocument(tenantA.id, draftFromCreate({ kind: "invoice", contactId: contactA.id, lines: [line("Ligne", 100, 1000)] }), createdBy),
      ),
    );
    const numbers = burst.map((r) => (r.ok ? r.document.number : "")).sort();
    const uniq = new Set(numbers).size;
    const expectedSeq = [1, 2, 3, 4, 5].map((n) => `FA-${YEAR}-000${n}`).sort();
    assert(
      "T-B atomicité du compteur (5 créations concurrentes)",
      uniq === 5 && JSON.stringify(numbers) === JSON.stringify(expectedSeq),
      `uniq=${uniq}/5, ${numbers.join(", ")}`,
    );

    // T-C — Équivalence de l'arrondi : la valeur STOCKÉE par la base (contrainte `rounding_chk`)
    // est exactement celle que `money.ts` calcule, TVA comprise.
    const docC = a1.ok ? a1.document : null;
    if (!docC) die("T-B/T-A : création initiale inattendue en échec.");
    const linesC = await listDocumentLines(tenantA.id, docC!.id);
    const storedLineTotal = linesC[0]?.lineTotalCents ?? -1;
    const jsLineTotal = computeLineTotalCents(100, 1000) ?? -1;
    const storedTax = docC!.taxCents;
    const jsTax = computeLineTaxCents(jsLineTotal, 550) ?? -1;
    assert(
      "T-C arrondi base == arrondi monnaie (qty 1, prix 10,00 €, TVA 5,5 %)",
      storedLineTotal === jsLineTotal && storedLineTotal === 1000 && storedTax === jsTax && storedTax === 55,
      `base HT=${storedLineTotal} js=${jsLineTotal} · base TVA=${storedTax} js=${jsTax}`,
    );

    // T-D — Le `CHECK` de la liste de TVA MORDE en base : un taux hors liste est refusé 23514,
    // indépendamment de ce que le code d'application penserait.
    let taxChk: { code: string | null; constraint: string | null } = { code: null, constraint: null };
    try {
      await db.insert(erpDocumentLines).values({
        tenantId: tenantA.id,
        documentId: docC!.id,
        position: 99,
        description: "Taux hors liste",
        quantityHundredths: 100,
        unitPriceCents: 1000,
        taxBps: 700,
        // Total conforme à l'arrondi : seule la contrainte de TAUX doit échouer.
        lineTotalCents: 1000,
      });
    } catch (err) {
      taxChk = { code: pgErrorCode(err), constraint: pgErrorConstraint(err) };
    }
    assert(
      "T-D CHECK TVA hors liste refusé en base",
      taxChk.code === "23514" && (taxChk.constraint ?? "").includes("tax_chk"),
      `code=${taxChk.code}, contrainte=${taxChk.constraint}`,
    );

    // T-E — Un total qui contredit ses composantes est INREPRÉSENTABLE (check des totaux).
    let totalsChk: { code: string | null; constraint: string | null } = { code: null, constraint: null };
    try {
      await db.insert(erpDocuments).values({
        tenantId: tenantA.id,
        contactId: contactA.id,
        kind: "quote",
        number: `DE-${YEAR}-9999`,
        status: "draft",
        currency: "EUR",
        issuedOn: todayIsoUtc(),
        subtotalCents: 100,
        taxCents: 50,
        totalCents: 999, // ≠ 100 + 50
      });
    } catch (err) {
      totalsChk = { code: pgErrorCode(err), constraint: pgErrorConstraint(err) };
    }
    assert(
      "T-E CHECK totaux incohérents refusé en base",
      totalsChk.code === "23514" && (totalsChk.constraint ?? "").includes("totals_chk"),
      `code=${totalsChk.code}, contrainte=${totalsChk.constraint}`,
    );

    // T-F — La matrice statut/type est DUO : la base refuse `invoice` + `accepted` comme le code.
    const invoiceF = burst.find((r) => r.ok);
    let kindStatusChk: { code: string | null; constraint: string | null } = { code: null, constraint: null };
    if (invoiceF && invoiceF.ok) {
      try {
        await db.update(erpDocuments).set({ status: "accepted" }).where(and(eq(erpDocuments.tenantId, tenantA.id), eq(erpDocuments.id, invoiceF.document.id)));
      } catch (err) {
        kindStatusChk = { code: pgErrorCode(err), constraint: pgErrorConstraint(err) };
      }
    }
    assert(
      "T-F CHECK invoice+accepted refusé en base (matrice duo)",
      kindStatusChk.code === "23514" && (kindStatusChk.constraint ?? "").includes("kind_status_chk"),
      `code=${kindStatusChk.code}, contrainte=${kindStatusChk.constraint}`,
    );

    // T-G — Conversion tracée et unique : `source_quote_id` voyage dans la CRÉATION (une seule
    // instruction), et une seconde conversion du même devis est refusée.
    const quoteG = await createDocument(tenantA.id, draftFromCreate({ kind: "quote", contactId: contactA.id, lines: [line("Devis à convertir", 100, 5000)] }), createdBy);
    const qgId = quoteG.ok ? quoteG.document.id : "";
    await updateDocument(tenantA.id, qgId, { status: "sent" });
    await updateDocument(tenantA.id, qgId, { status: "accepted" });
    const conv = await convertQuote(tenantA.id, qgId, {}, createdBy);
    const invoiceId = conv.ok ? conv.document.id : "";
    const invoiceRow = conv.ok ? await getDocument(tenantA.id, conv.document.id) : null;
    const conv2 = await convertQuote(tenantA.id, qgId, {}, createdBy);
    assert(
      "T-G conversion tracée (source_quote_id) + unicité",
      conv.ok && invoiceRow?.sourceQuoteId === qgId && !conv2.ok && conv2.reason === "already_converted",
      `invoice=${invoiceId.slice(0, 8)} trace=${invoiceRow?.sourceQuoteId === qgId ? "OK" : "ABSENTE"} second=${conv2.ok ? "ACCEPTÉ(?)": (conv2 as { reason: string }).reason}`,
    );

    // T-H — Les digues d'encaissement sont RÉELLES : brouillon non encaissable, trop-perçu refusé
    // avec le plafond calculé, puis encaissement valide et suppression protégée.
    const invH = conv.ok ? conv.document : null;
    if (!invH) die("T-H : la facture issue de la conversion manque.");
    const draftPay = await addPayment(tenantA.id, { documentId: invH!.id, amountCents: 100 }, createdBy);
    await updateDocument(tenantA.id, invH!.id, { status: "sent" });
    const freshH = await getDocument(tenantA.id, invH!.id);
    const totalH = freshH?.totalCents ?? 0;
    const overPay = await addPayment(tenantA.id, { documentId: invH!.id, amountCents: totalH + 1 }, createdBy);
    const goodPay = await addPayment(tenantA.id, { documentId: invH!.id, amountCents: Math.max(1, totalH - 1) }, createdBy);
    const afterPay = await getDocument(tenantA.id, invH!.id);
    const delWithPay = await deleteDocument(tenantA.id, invH!.id);
    assert(
      "T-H brouillon non encaissable · trop-perçu refusé · encaissement partiel · suppression protégée",
      (!draftPay.ok && draftPay.reason === "not_encaissable") &&
        (!overPay.ok && overPay.reason === "over_capacity" && overPay.allowedCents === totalH) &&
        goodPay.ok &&
        (afterPay?.paidCents ?? -1) === totalH - 1 &&
        (!delWithPay.deleted && delWithPay.reason === "has_payments"),
      `draft=${draftPay.ok ? "?" : (draftPay as { reason: string }).reason} over.allowed=${overPay.ok ? "?" : (overPay as { allowedCents: number }).allowedCents}/${totalH} paid=${afterPay?.paidCents}/${totalH} del=${delWithPay.deleted ? "?" : delWithPay.reason}`,
    );

    // T-I — Un document d'autrui se lit comme une absence (404), jamais comme un refus discriminant.
    const crossRead = await getDocument(tenantB.id, invH!.id);
    const crossList = await listDocuments(tenantB.id, 100);
    assert(
      "T-I lecture inter-tenant = absence",
      crossRead === null && crossList.every((d) => d.id !== invH!.id),
      `getDocument=${crossRead === null ? "null" : "TROUVÉ(?)"} listeB=${crossList.length} document(s)`,
    );

    // T-J — État DÉRIVÉ, jamais stocké : une échéance passée se lit en retard, le solde restant
    // dû se recalcule, et un règlement intégral efface le retard SANS écriture de statut.
    const past = `${YEAR - 1}-01-01`;
    const invJ = await createDocument(tenantA.id, draftFromCreate({ kind: "invoice", contactId: contactA.id, issuedOn: past, paymentTermDays: 30, lines: [line("Facture échue", 100, 2000, 2000)] }), createdBy);
    const jId = invJ.ok ? invJ.document.id : "";
    await updateDocument(tenantA.id, jId, { status: "sent" });
    const jDoc = await getDocument(tenantA.id, jId);
    const jToday = todayIsoUtc();
    const overdueState = jDoc ? deriveDocumentState(jDoc, jToday) : null;
    await addPayment(tenantA.id, { documentId: jId, amountCents: jDoc?.totalCents ?? 0, paidOn: jToday }, createdBy);
    const jPaidDoc = await getDocument(tenantA.id, jId);
    const paidState = jPaidDoc ? deriveDocumentState(jPaidDoc, jToday) : null;
    assert(
      "T-J retard/encours dérivés, effacés par l'encaissement",
      !!overdueState && overdueState.overdue === true && overdueState.settlement === "unpaid" && overdueState.outstandingCents === jDoc!.totalCents &&
        !!paidState && paidState.overdue === false && paidState.settlement === "paid" && paidState.outstandingCents === 0,
      `avant: overdue=${overdueState?.overdue}=${overdueState?.overdueDays}j encours=${overdueState?.outstandingCents} · après: settlement=${paidState?.settlement} retard=${paidState?.overdue}`,
    );
  } finally {
    // Résidu zéro : les tenants sont supprimés, la cascade emporte documents/lignes/règlements/
    // contacts/séquences/principaux. On le COMPTE, on ne l'affirme pas.
    await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantA.id));
    await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantB.id));

    const both = inArray(erpDocuments.tenantId, [tenantA.id, tenantB.id]);
    const [docRes] = await db.select({ n: count() }).from(erpDocuments).where(both);
    const [payRes] = await db.select({ n: count() }).from(erpPayments).where(inArray(erpPayments.tenantId, [tenantA.id, tenantB.id]));
    const [lineRes] = await db.select({ n: count() }).from(erpDocumentLines).where(inArray(erpDocumentLines.tenantId, [tenantA.id, tenantB.id]));
    const [seqRes] = await db.select({ n: count() }).from(erpNumberSequences).where(inArray(erpNumberSequences.tenantId, [tenantA.id, tenantB.id]));
    const [contactRes] = await db.select({ n: count() }).from(crmContacts).where(inArray(crmContacts.tenantId, [tenantA.id, tenantB.id]));
    const residue =
      Number(docRes?.n ?? 0) + Number(payRes?.n ?? 0) + Number(lineRes?.n ?? 0) + Number(seqRes?.n ?? 0) + Number(contactRes?.n ?? 0);
    console.log(
      `\n  Résidu après nettoyage : documents=${docRes?.n} règlements=${payRes?.n} lignes=${lineRes?.n} séquences=${seqRes?.n} contacts=${contactRes?.n}`,
    );
    assert("T-K résidu zéro vérifié", residue === 0, `total=${residue}`);
  }

  console.log(`\n──────────────────────────────────────────────────────────`);
  console.log(`PREUVE LIVE ERP : ${passed} OK / ${failed} KO`);
  if (failed > 0) {
    console.log(`Espaces en échec : ${failures.join(", ")}`);
    console.log(`\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n`);
    process.exit(1);
  }
  console.log(`\n✅ PREUVE LIVE ERP VERTE SUR NEON RÉEL.\n`);
  process.exit(0);
}

main().catch((err) => {
  dumpCause(err);
  die(err instanceof Error ? err.message : String(err));
});
