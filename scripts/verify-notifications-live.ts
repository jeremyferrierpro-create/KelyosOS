/**
 * Feature 021 (P056) — PREUVE LIVE du réveil borné, sur **Neon réel**.
 *
 * Les tests de cette feature vérifient le contrat, les bornes et la dérivation **en soi** ; ce
 * fichier vérifie que ces phrases disent vrai contre la BASE et contre les dépôts de domaine
 * réellement livrés (mandat §11.3 : « implémenté » = atteignable ET mesuré ; une simulation ne
 * remplace jamais une intégration).
 *
 * Ce qui ne se prouve qu'ici :
 *  - une source sans portée de domaine est **dite non lue** et ne produit AUCUNE alerte — un
 *    centre qui répondrait « rien à signaler » sur ce qu'il n'a pas le droit de lire mentirait
 *    (T-A, T-G) ;
 *  - le retard persisté est **égal au nombre de jours rappelé** par `overdueDays()` sur la ligne
 *    ERP relue en base, et le corps servi n'est pas un chiffre que l'écran recompte (T-B) ;
 *  - la fenêtre « expire bientôt » est une FRACTION de la durée réellement accordée : le noyau
 *    pose 15 min par défaut, donc la demande vivante est `approval_pending` et non `expiring`
 *    (défaut mesuré en phase 6, décision 6 du spec) — puis re-datée pour atteindre le dernier
 *    tiers sans attendre, ce qui produit `approval_expiring` ET éteint l'ancienne alerte (T-C, T-I) ;
 *  - un scan **n'écrit rien dans le noyau** : compteurs missions/événements/approbations/
 *    orchestrées identiques avant/après (T-D) ;
 *  - le second scan crée 0 ligne (SC-003) et DEUX scans concurrents n'en créent qu'une au total —
 *    l'arbitrage est l'index unique partiel, pas une lecture préalable (T-E, T-F) ;
 *  - lu / écarté **survit** à la relecture et à la réécriture du relevé (T-H) ;
 *  - un objet soldé **éteint** son alerte, sans effacement (T-J) ;
 *  - une source tronquée à la borne n'est utilisée pour éteindre AUCUNE alerte (T-K) ;
 *  - cross-tenant = absence, y compris pour les gestes humains (T-L) ;
 *  - un horizon hors borne est un **refus typé**, jamais une réduction silencieuse (T-M).
 *
 * Résidu ZÉRO compté en fin de course (tenants éphémères supprimés ; totaux relus en base) et
 * aucun fichier posé — la demande d'approbation n'est jamais honorée, donc rien ne s'exécute.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-notifications-live.ts
 * Requires : DATABASE_URL (Neon) dans .env.local.
 */
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as dotenv from "dotenv";
import { count, eq, inArray, like } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelTenants,
  kernelPrincipals,
  kernelProjects,
  kernelMissions,
  kernelMissionEvents,
  kernelMissionApprovals,
  kernelNotifications,
  orchestratedMissions,
  erpDocuments,
  crmContacts,
  crmDeals,
  prdDeliverables,
} from "../src/lib/db";
import {
  listNotifications,
  markNotificationRead,
  dismissNotification,
  scanTenant,
  DEFAULT_HORIZON_DAYS,
} from "../src/lib/notifications/repository";
import { MAX_ROWS_PER_SOURCE, SOURCE_REQUIRED_SCOPE } from "../src/lib/notifications/limits";
import { createDocument, getDocument, listDocuments, updateDocument } from "../src/lib/erp/repository";
import { draftFromCreate } from "../src/lib/erp/erp-input";
import { addDaysIso, overdueDays, todayIsoUtc } from "../src/lib/erp/schedule";
import { ensureProject } from "../src/lib/projects/repository";
import { createDeliverable, updateDeliverable } from "../src/lib/production/repository";
import { draftFromCreate as deliverableDraft } from "../src/lib/production/production-input";
import { createMission } from "../src/lib/kernel/operator";
import { executeMission } from "../src/lib/kernel/execution";
import { buildDefaultRegistry } from "../src/lib/kernel/tools";
import { defaultMissionStore } from "../src/lib/kernel/missionstore";
import { defaultApprovalStore } from "../src/lib/kernel/approvalstore";
import { DEMO_SCOPES } from "../src/lib/kernel/session";
import type { AuthContext, Principal, Session, Tenant } from "../src/lib/kernel/types";

dotenv.config({ path: ".env.local" });

const NEVER_WRITTEN = ".kelyos-notif-proof/jamais-ecrit.txt";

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

/**
 * Échec DANS le corps de l'épreuve. Distinct de `die` À DESSEIN : `process.exit` court-circuite
 * le `finally`, donc le balayage des tenants. DÉFAUT MESURÉ à la première exécution de ce fichier
 * (T-J refusé) : deux tenants éphémères sont restés en base, `finally` n'ayant jamais tourné.
 */
function fail(msg: string): never {
  throw new Error(msg);
}

/** Vide la chaîne `cause` d'une erreur Drizzle/Neon : le message racine, pas l'enveloppe. */
function dumpCause(err: unknown): void {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const e = current as { message?: unknown; code?: unknown; cause?: unknown };
    console.error(`  [cause ${depth}] message=${e.message} code=${e.code ?? ""}`);
    current = e.cause;
  }
}

/** Code d'erreur typé, lu sur le champ (le module peut être chargé deux fois sous `tsx`). */
function errCode(err: unknown): string | null {
  return (err as { code?: string } | null)?.code ?? null;
}

async function expectRejection(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (err) {
    return errCode(err);
  }
}

const corr = () => crypto.randomUUID();

function minutes(ms: number): string {
  return `${Math.round(ms / 600) / 100} min`;
}

async function main() {
  if (!isDatabaseConfigured()) {
    die("DATABASE_URL absent/invalide — la preuve live exige Neon réel, pas un dépôt simulé.");
  }
  const db = getDb();
  const approvalStore = defaultApprovalStore();
  const missionStore = defaultMissionStore();
  if (!approvalStore || !missionStore) die("Magasins du noyau indisponibles : la preuve ne peut pas juger l'attente.");

  // Deux tenants ÉPHÉMÈRES. Les portées sont celles de la session de démonstration AUGMENTÉES des
  // trois lectures de domaine : sans elles, le réveil ne LIT aucun domaine — et c'est T-A qui le
  // mesure, plutôt que de le supposer.
  const DOMAIN_READ_SCOPES = [SOURCE_REQUIRED_SCOPE.erp_documents, SOURCE_REQUIRED_SCOPE.prd_deliverables, SOURCE_REQUIRED_SCOPE.crm_deals];
  /** Les sources à lire pour ces portées, écrites ici plutôt que déduites à l'exécution. */
  const DOMAIN_SOURCES = ["crm_deals", "erp_documents", "prd_deliverables"];
  const FULL_SCOPES = [...DEMO_SCOPES, ...DOMAIN_READ_SCOPES];
  const suffix = crypto.randomUUID().slice(0, 8);

  async function mkTenant(name: string, scopes: string[]) {
    const [row] = await db
      .insert(kernelTenants)
      .values({ slug: `verify-notif-${name}-${suffix}`, name: `Vérif Réveil ${name}`, isDemo: true })
      .returning();
    const [principal] = await db
      .insert(kernelPrincipals)
      .values({ tenantId: row.id, label: `verify-notif-${name}`, kind: "human", scopes })
      .returning();
    const tenant: Tenant = { id: row.id, slug: row.slug, name: row.name, isDemo: row.isDemo, createdAt: row.createdAt.toISOString() };
    const prin: Principal = { id: principal.id, tenantId: principal.tenantId, label: principal.label, kind: "human", scopes: principal.scopes ?? [] };
    const session: Session = { id: principal.id, principalId: principal.id, tenantId: principal.tenantId, tokenHash: "n/a", createdAt: row.createdAt.toISOString(), expiresAt: null, revokedAt: null };
    return { auth: { tenant, principal: prin, session } as AuthContext, tenantId: row.id, principalId: principal.id, slug: row.slug };
  }

  // Balayage AVANT toute création : débarrasse les tenants d'épreuve d'une exécution
  // INTERROMPUE (le préfixe est propre à ce fichier). Sans lui, un échec en cours de route
  // laisserait ses lignes au voisin — défaut constaté sur la première exécution.
  const stale = await db.delete(kernelTenants).where(like(kernelTenants.slug, `verify-notif-%`)).returning({ id: kernelTenants.id });
  if (stale.length > 0) console.log(`  Balayage : ${stale.length} tenant(s) d'épreuve d'une exécution interrompue supprimé(s) (cascade).`);

  const A = await mkTenant("a", FULL_SCOPES);
  const B = await mkTenant("b", FULL_SCOPES);

  const today = todayIsoUtc();
  const missionIds: string[] = [];

  /** Compteurs du noyau, lus en base — ce qu'un scan ne doit jamais déplacer. */
  async function kernelCounts(tenantId: string, ids: string[]) {
    const [m] = await db.select({ n: count() }).from(kernelMissions).where(eq(kernelMissions.tenantId, tenantId));
    const [ap] = await db.select({ n: count() }).from(kernelMissionApprovals).where(eq(kernelMissionApprovals.tenantId, tenantId));
    const [or] = await db.select({ n: count() }).from(orchestratedMissions).where(eq(orchestratedMissions.tenantId, tenantId));
    const [ev] = ids.length
      ? await db.select({ n: count() }).from(kernelMissionEvents).where(inArray(kernelMissionEvents.missionId, ids))
      : [{ n: 0 }];
    return { missions: Number(m?.n ?? 0), approvals: Number(ap?.n ?? 0), orchestrated: Number(or?.n ?? 0), events: Number(ev?.n ?? 0) };
  }

  /** Les alertes VIVANTES du principal, lues en base (pas via la projection du dépôt). */
  async function liveAlerts(tenantId: string, principalId: string) {
    const rows = await db.select().from(kernelNotifications).where(eq(kernelNotifications.tenantId, tenantId));
    return rows.filter((r) => r.principalId === principalId);
  }

  async function alertRow(tenantId: string, principalId: string, kind: string) {
    const rows = await liveAlerts(tenantId, principalId);
    return rows.find((r) => r.kind === kind) ?? null;
  }

  console.log(
    `\nPreuve live réveil borné — Neon réel, tenants éphémères ${A.tenantId.slice(0, 8)} / ${B.tenantId.slice(0, 8)}, jour jugé ${today}\n`,
  );

  try {
    /* ── TERRAIN : chaque source reçoit une matière RÉELLE, créée par son dépôt gouverné. ──── */

    const [contactA] = await db.insert(crmContacts).values({ tenantId: A.tenantId, name: "Client Réveil A", status: "client" }).returning();
    const [contactB] = await db.insert(crmContacts).values({ tenantId: B.tenantId, name: "Client Réveil B", status: "client" }).returning();

    // Facture EN RETARD : émise il y a 32 jours, 30 jours de délai ⇒ échéance il y a 2 jours.
    // `sent` est requis par `settlementOf` (une facture brouillon n'est pas recouvrable).
    const issued = addDaysIso(today, -32) ?? today;
    const invoice = await createDocument(
      A.tenantId,
      draftFromCreate({ kind: "invoice", contactId: contactA.id, issuedOn: issued, paymentTermDays: 30, lines: [{ description: "Prestation", quantityHundredths: 100, unitPriceCents: 25_000, taxBps: 2000 }] }),
      A.principalId,
    );
    if (!invoice.ok) fail(`facture d'épreuve refusée par le dépôt : ${invoice.error.message}`);
    await updateDocument(A.tenantId, invoice.document.id, { status: "sent" });
    const invoiceDb = await getDocument(A.tenantId, invoice.document.id);
    if (!invoiceDb) fail("facture d'épreuve illisible juste après écriture.");

    // Livrable EN RETARD, dans un espace réel : la production est scannée espace par espace.
    const { project } = await ensureProject(A.tenantId, { name: `Réveil ${suffix}` }, A.principalId);
    const deliverable = await createDeliverable(A.tenantId, project.id, deliverableDraft({ title: "Maquette en retard", dueOn: addDaysIso(today, -3) }), A.principalId);
    if (!deliverable.ok) fail(`livrable d'épreuve refusé par le dépôt : ${deliverable.error.message}`);

    // Affaire à clôturer dans l'horizon par défaut.
    const [deal] = await db
      .insert(crmDeals)
      .values({
        tenantId: A.tenantId,
        contactId: contactA.id,
        title: "Affaire à clôturer",
        stage: "negotiation",
        expectedCloseDate: addDaysIso(today, 3),
        createdBy: A.principalId,
      })
      .returning();

    // Mission RÉELLEMENT arrêtée en attente d'un humain : l'outil d'écriture à risque n'est jamais
    // dispatché, et la demande d'approbation reçoit la durée de validité du NOYAU (`approvalTtlMs`).
    const mission = await createMission(missionStore, A.auth, corr(), { request: "preuve réveil borné" });
    missionIds.push(mission.id);
    const exec = await executeMission({
      store: missionStore,
      registry: buildDefaultRegistry(),
      auth: A.auth,
      correlationId: corr(),
      missionId: mission.id,
      input: { tool: "file.write", args: { subpath: NEVER_WRITTEN, content: "PREUVE-NOTIF", createOnly: true } },
      root: process.cwd(),
      approvals: approvalStore,
    });
    const pending = (await approvalStore.listForMission(A.tenantId, mission.id)).filter((x) => x.status === "pending");
    if (exec.outcome !== "awaiting_approval" || pending.length !== 1) {
      fail(`l'attente d'approbation n'a pas été obtenue : outcome=${exec.outcome} demandes=${pending.length}`);
    }
    const approval = pending[0];

    // Tenant B : une facture en retard par le dépôt, plus 49 brouillons posés en UNE instruction.
    // Les 49 servent la BORNE (50 lignes lues ⇒ source tronquée) ; leur création gouvernée est
    // déjà prouvée par `verify-erp-live.ts` T-A, la rejouer 49 fois ne prouverait rien de plus.
    const invoiceB = await createDocument(
      B.tenantId,
      draftFromCreate({ kind: "invoice", contactId: contactB.id, issuedOn: issued, paymentTermDays: 30, lines: [{ description: "Prestation B", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 0 }] }),
      B.principalId,
    );
    if (!invoiceB.ok) fail(`facture du tenant B refusée : ${invoiceB.error.message}`);
    await updateDocument(B.tenantId, invoiceB.document.id, { status: "sent" });
    await db.insert(erpDocuments).values(
      Array.from({ length: MAX_ROWS_PER_SOURCE - 1 }, (_, i) => ({
        tenantId: B.tenantId,
        contactId: contactB.id,
        kind: "invoice",
        number: `FA-${new Date().getUTCFullYear()}-${900_001 + i}`,
        status: "draft",
        currency: "EUR",
        issuedOn: today,
        paymentTermDays: 30,
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
      })),
    );

    /* ── T-A : sans portée de domaine, la source est DITE non lue. ─────────────────────────── */
    const demoOnly = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: DEMO_SCOPES });
    const skippedNames = demoOnly.skippedSources.map((s) => s.source).sort();
    const reasonsCiteScope = DOMAIN_READ_SCOPES.every((scope) => demoOnly.skippedSources.some((s) => s.reason.includes(scope)));
    const domainAlertsAfterNarrow = (await liveAlerts(A.tenantId, A.principalId)).filter((r) =>
      ["invoice_overdue", "deliverable_overdue", "deal_expected_close"].includes(r.kind),
    );
    assert(
      "T-A portées de session seules : les trois domaines sont DITS non lus, et nulle alerte de domaine ne naît",
      skippedNames.length === DOMAIN_SOURCES.length &&
        skippedNames.join(",") === DOMAIN_SOURCES.join(",") &&
        reasonsCiteScope &&
        domainAlertsAfterNarrow.length === 0 &&
        demoOnly.counters.read > 0,
      `nonLues=[${skippedNames.join(",")}] motifsCitentPortée=${reasonsCiteScope} lignesLues=${demoOnly.counters.read} créées=${demoOnly.counters.created} alertesDeDomaine=${domainAlertsAfterNarrow.length}`,
    );

    /* ── T-B : le retard persisté = `overdueDays()` RAPPELÉE sur la ligne ERP relue. ───────── */
    const full = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES });
    const docsRead = await listDocuments(A.tenantId, MAX_ROWS_PER_SOURCE, { kind: "invoice" });
    const invoiceRead = docsRead.find((d) => d.id === invoice.document.id);
    const recalledDays = invoiceRead
      ? overdueDays({ kind: "invoice", status: invoiceRead.status, dueOn: invoiceRead.dueOn, paidCents: invoiceRead.paidCents, totalCents: invoiceRead.totalCents, todayIso: today })
      : -1;
    const invoiceAlert = await alertRow(A.tenantId, A.principalId, "invoice_overdue");
    const deliverableAlert = await alertRow(A.tenantId, A.principalId, "deliverable_overdue");
    const dealAlert = await alertRow(A.tenantId, A.principalId, "deal_expected_close");
    assert(
      "T-B scan complet : facture/livrable/affaire relevés, retard persisté égal au rappel de `overdueDays()`",
      recalledDays === 2 &&
        !!invoiceAlert &&
        !!invoiceRead &&
        invoiceAlert.entityId === invoiceRead.id &&
        invoiceAlert.asOf === today &&
        (invoiceAlert.body ?? "").includes(`${recalledDays} jour`) &&
        invoiceAlert.title.includes(invoiceRead.number) &&
        !!deliverableAlert &&
        deliverableAlert.entityId === deliverable.deliverable.id &&
        !!dealAlert &&
        dealAlert.entityId === deal.id &&
        full.skippedSources.length === 0,
      `joursRappelés=${recalledDays} (échéance ${invoiceRead?.dueOn}) corps="${(invoiceAlert?.body ?? "").slice(0, 78)}…" livrable=${deliverableAlert ? "OUI" : "ABSENT"} affaire=${dealAlert ? "OUI" : "ABSENT"} nonLues=${full.skippedSources.length} créées=${full.counters.created}`,
    );

    /* ── T-C : la fenêtre d'expiration suit la DURÉE RÉELLE de la demande (décision 6). ───── */
    const approvalAlert = await alertRow(A.tenantId, A.principalId, "approval_pending");
    const requestedMs = Date.parse(approval.requestedAt);
    const expiryMs = Date.parse(approval.expiresAt);
    const lifetime = expiryMs - requestedMs;
    const remaining = expiryMs - Date.now();
    const ratio = remaining / lifetime;
    assert(
      "T-C demande vivante du noyau : `approval_pending` (et non `expiring`), durée bornée par le noyau",
      !!approvalAlert &&
        approvalAlert.kind === "approval_pending" &&
        Number.isFinite(lifetime) &&
        lifetime > 0 &&
        lifetime <= 24 * 3600_000 &&
        ratio > 1 / 3,
      `durée=${minutes(lifetime)} restant=${minutes(remaining)} fraction=${ratio.toFixed(2)} (> 1/3 ⇒ pending) type=${approvalAlert?.kind ?? "ABSENT"}`,
    );

    /* ── T-D / T-E : un scan n'écrit rien dans le noyau ; le second scan crée 0 (SC-003). ─── */
    const beforeScan = await kernelCounts(A.tenantId, missionIds);
    const second = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES });
    const afterScan = await kernelCounts(A.tenantId, missionIds);
    assert(
      "T-D aucun scan n'écrit dans le noyau (missions, événements, approbations, orchestrées)",
      JSON.stringify(beforeScan) === JSON.stringify(afterScan),
      `avant=${JSON.stringify(beforeScan)} après=${JSON.stringify(afterScan)}`,
    );
    assert(
      "T-E second scan : 0 création, tout est déjà là (SC-003), total cohérent",
      second.counters.created === 0 &&
        second.counters.alreadyPresent === second.signals &&
        second.counters.created + second.counters.refreshed + second.counters.alreadyPresent === second.signals,
      `créées=${second.counters.created} déjàLà=${second.counters.alreadyPresent} rafraîchies=${second.counters.refreshed} signaux=${second.signals}`,
    );

    /* ── T-F / T-K : deux scans CONCURRENTS, et la borne de 50 lignes dite tronquée. ──────── */
    const [c1, c2] = await Promise.all([
      scanTenant({ tenantId: B.tenantId, principalId: B.principalId, scopes: FULL_SCOPES }),
      scanTenant({ tenantId: B.tenantId, principalId: B.principalId, scopes: FULL_SCOPES }),
    ]);
    const bAlerts = await liveAlerts(B.tenantId, B.principalId);
    const createdSum = c1.counters.created + c2.counters.created;
    assert(
      "T-F deux scans concurrents : une seule alerte née au total, arbitrée par l'index unique partiel",
      createdSum === 1 && bAlerts.length === 1 && c1.signals === 1 && c2.signals === 1,
      `créées=${c1.counters.created}+${c2.counters.created}=${createdSum} lignes=${bAlerts.length} signaux=${c1.signals}/${c2.signals}`,
    );
    assert(
      "T-K borne atteinte : `erp_documents` dite TRONQUÉE (50 lues), aucune alerte éteinte dessus",
      c1.truncatedSources.includes("erp_documents") &&
        c2.truncatedSources.includes("erp_documents") &&
        c1.counters.revoked === 0 &&
        c2.counters.revoked === 0 &&
        c1.counters.read === MAX_ROWS_PER_SOURCE,
      `tronquées=[${c1.truncatedSources.join(",")}] lues=${c1.counters.read}/${MAX_ROWS_PER_SOURCE} éteintes=${c1.counters.revoked}/${c2.counters.revoked}`,
    );

    /* ── T-G : une source non lue n'EFFACE pas ce qu'elle avait signalé. ─────────────────── */
    const narrowAgain = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: DEMO_SCOPES });
    const invoiceStill = await alertRow(A.tenantId, A.principalId, "invoice_overdue");
    assert(
      "T-G scan sans `erp:read` : la source est dite non lue, l'alerte de facture reste VIVANTE",
      narrowAgain.skippedSources.some((s) => s.source === "erp_documents") &&
        !!invoiceStill &&
        invoiceStill.revokedAt === null &&
        narrowAgain.counters.revoked === 0,
      `nonLues=[${narrowAgain.skippedSources.map((s) => s.source).join(",")}] factureVivante=${invoiceStill?.revokedAt === null} éteintes=${narrowAgain.counters.revoked}`,
    );

    /* ── T-H : lu et écarté SURVIVENT à la relecture du relevé (FR-009). ─────────────────── */
    if (!invoiceStill || !dealAlert) fail("T-H : les alertes d'épreuve ont disparu avant les gestes.");
    const readResult = await markNotificationRead({ tenantId: A.tenantId, principalId: A.principalId, id: invoiceStill.id, now: new Date() });
    const dismissResult = await dismissNotification({ tenantId: A.tenantId, principalId: A.principalId, id: dealAlert.id, now: new Date() });
    const rescanned = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES });
    const readAfter = await alertRow(A.tenantId, A.principalId, "invoice_overdue");
    const dismissedAfter = await alertRow(A.tenantId, A.principalId, "deal_expected_close");
    assert(
      "T-H lu/écarté : les horodatages survivent au scan, aucune ligne recréée",
      readResult.ok &&
        dismissResult.ok &&
        !!readAfter &&
        readAfter.readAt !== null &&
        !!dismissedAfter &&
        dismissedAfter.dismissedAt !== null &&
        dismissedAfter.readAt === null &&
        readAfter.id === invoiceStill.id &&
        dismissedAfter.id === dealAlert.id &&
        rescanned.counters.created === 0,
      `lue=${readAfter?.readAt ? "datée" : "NULL"} écartée=${dismissedAfter?.dismissedAt ? "datée" : "NULL"} créées=${rescanned.counters.created} déjàLà=${rescanned.counters.alreadyPresent}`,
    );

    /* ── T-I : la demande entre dans son dernier tiers ⇒ nouvelle nature, ancienne ÉTEINTE. ─ */
    const nowMs = Date.now();
    await db
      .update(kernelMissionApprovals)
      .set({ requestedAt: new Date(nowMs - 14 * 60_000), expiresAt: new Date(nowMs + 60_000) })
      .where(eq(kernelMissionApprovals.id, approval.id));
    await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES });
    const expiringAlert = await alertRow(A.tenantId, A.principalId, "approval_expiring");
    const pendingRow = await alertRow(A.tenantId, A.principalId, "approval_pending");
    assert(
      "T-I demande re-datée dans son dernier tiers : `approval_expiring` naît, `approval_pending` s'éteint",
      !!expiringAlert &&
        expiringAlert.entityId === approval.id &&
        expiringAlert.revokedAt === null &&
        !!pendingRow &&
        pendingRow.revokedAt !== null,
      `naissance=${expiringAlert ? "approval_expiring" : "AUCUNE"} ancienneÉteinte=${pendingRow?.revokedAt ? "datée" : "VIVANTE(?)"} corps="${(expiringAlert?.body ?? "").slice(0, 60)}…"`,
    );

    /* ── T-J : objet soldé ⇒ alerte ÉTEINTE, sans effacement. ────────────────────────────── */
    // Le cycle du livrable est NORMÉ (`todo → doing → blocked|done`), donc on le PARCOURT :
    // `todo → done` est refusé par le domaine (mesuré à la première exécution de ce fichier).
    // Un échec d'épreuve qui sauterait une étape testerait sa propre fiction, pas le domaine.
    const started = await updateDeliverable(A.tenantId, project.id, deliverable.deliverable.id, { state: "doing" });
    if (!started.ok) fail(`T-J : mise en cours refusée (${JSON.stringify(started)}).`);
    const closed = await updateDeliverable(A.tenantId, project.id, deliverable.deliverable.id, { state: "done" });
    if (!closed.ok) fail(`T-J : clôture du livrable refusée (${JSON.stringify(closed)}).`);
    const afterClose = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES });
    const deliverableRevoked = await alertRow(A.tenantId, A.principalId, "deliverable_overdue");
    const served = await listNotifications({ tenantId: A.tenantId, principalId: A.principalId, limit: 50 });
    assert(
      "T-J livrable clôturé : son alerte est éteinte (date posée), retirée de la liste, rien d'effacé",
      afterClose.counters.revoked >= 1 &&
        !!deliverableRevoked &&
        deliverableRevoked.revokedAt !== null &&
        served.notifications.every((n) => n.id !== deliverableRevoked.id) &&
        served.notifications.some((n) => n.id === invoiceStill.id),
      `éteintes=${afterClose.counters.revoked} livrableRevokedAt=${deliverableRevoked?.revokedAt ? "daté" : "NULL"} servies=${served.notifications.length} factureToujoursServie=${served.notifications.some((n) => n.id === invoiceStill.id)}`,
    );

    /* ── T-L : cross-tenant = absence, gestes compris. ──────────────────────────────────── */
    const listB = await listNotifications({ tenantId: B.tenantId, principalId: B.principalId, limit: 50 });
    const foreignGesture = await markNotificationRead({ tenantId: B.tenantId, principalId: B.principalId, id: invoiceStill.id, now: new Date() });
    const aRowAfter = await alertRow(A.tenantId, A.principalId, "invoice_overdue");
    assert(
      "T-L isolation : la liste de B ne sert que ses lignes, un geste de B sur l'alerte de A est `not_found`",
      listB.notifications.every((n) => n.entityId !== invoiceRead?.id) &&
        foreignGesture.ok === false &&
        foreignGesture.code === "not_found" &&
        aRowAfter?.id === invoiceStill.id &&
        aRowAfter?.readAt?.getTime() === readAfter?.readAt?.getTime(),
      `serviesB=${listB.notifications.length}/${bAlerts.length} gesteB=${foreignGesture.ok ? "ACCEPTÉ(?)" : foreignGesture.code} alerteAIntacte=${aRowAfter?.id === invoiceStill.id} horodatageAInchangé=${aRowAfter?.readAt?.getTime() === readAfter?.readAt?.getTime()}`,
    );

    /* ── T-M : horizon hors borne = refus typé (jamais une réduction silencieuse). ───────── */
    const horizonRefusal = await expectRejection(() =>
      scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES, requestedHorizon: 90 }),
    );
    const horizonAccepted = await scanTenant({ tenantId: A.tenantId, principalId: A.principalId, scopes: FULL_SCOPES, requestedHorizon: 3 });
    assert(
      "T-M horizon hors borne refusé (typé), horizon licite accepté et rendu",
      horizonRefusal === "invalid_input" && horizonAccepted.horizonDays === 3 && DEFAULT_HORIZON_DAYS === 7,
      `refus=${horizonRefusal} horizonRendu=${horizonAccepted.horizonDays} défaut=${DEFAULT_HORIZON_DAYS}`,
    );
  } finally {
    /* ── RÉSIDU ZÉRO : on le COMPTE, on ne l'affirme pas. ────────────────────────────────── */
    await db.delete(kernelTenants).where(eq(kernelTenants.id, A.tenantId));
    await db.delete(kernelTenants).where(eq(kernelTenants.id, B.tenantId));

    const ids = [A.tenantId, B.tenantId];
    const tally = {
      notifications: Number((await db.select({ n: count() }).from(kernelNotifications).where(inArray(kernelNotifications.tenantId, ids)))[0]?.n ?? 0),
      missions: Number((await db.select({ n: count() }).from(kernelMissions).where(inArray(kernelMissions.tenantId, ids)))[0]?.n ?? 0),
      approbations: Number((await db.select({ n: count() }).from(kernelMissionApprovals).where(inArray(kernelMissionApprovals.tenantId, ids)))[0]?.n ?? 0),
      orchestrées: Number((await db.select({ n: count() }).from(orchestratedMissions).where(inArray(orchestratedMissions.tenantId, ids)))[0]?.n ?? 0),
      documents: Number((await db.select({ n: count() }).from(erpDocuments).where(inArray(erpDocuments.tenantId, ids)))[0]?.n ?? 0),
      livrables: Number((await db.select({ n: count() }).from(prdDeliverables).where(inArray(prdDeliverables.tenantId, ids)))[0]?.n ?? 0),
      affaires: Number((await db.select({ n: count() }).from(crmDeals).where(inArray(crmDeals.tenantId, ids)))[0]?.n ?? 0),
      contacts: Number((await db.select({ n: count() }).from(crmContacts).where(inArray(crmContacts.tenantId, ids)))[0]?.n ?? 0),
      projets: Number((await db.select({ n: count() }).from(kernelProjects).where(inArray(kernelProjects.tenantId, ids)))[0]?.n ?? 0),
      principaux: Number((await db.select({ n: count() }).from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids)))[0]?.n ?? 0),
      événements: missionIds.length
        ? Number((await db.select({ n: count() }).from(kernelMissionEvents).where(inArray(kernelMissionEvents.missionId, missionIds)))[0]?.n ?? 0)
        : 0,
    };
    const residue = Object.values(tally).reduce((a, b) => a + b, 0);
    const neverWritten = fs.existsSync(path.resolve(process.cwd(), NEVER_WRITTEN));
    const proofDirLeft = fs.existsSync(path.resolve(process.cwd(), ".kelyos-notif-proof"));
    console.log(`\n  Résidu compté : ${JSON.stringify(tally)} · fichier d'épreuve écrit=${neverWritten ? "OUI(?)" : "non"}`);
    assert(
      "T-N résidu zéro compté (11 tables) et aucune exécution n'a eu lieu",
      residue === 0 && !neverWritten && !proofDirLeft,
      `total=${residue} missionsCréées=${missionIds.length} écriture=${neverWritten ? "OUI(?)" : "aucune"}`,
    );
  }

  console.log(`\n──────────────────────────────────────────────────────────`);
  console.log(`PREUVE LIVE RÉVEIL BORNÉ : ${passed} OK / ${failed} KO`);
  if (failed > 0) {
    console.log(`Assertions en échec : ${failures.join(", ")}`);
    console.log(`\n✗ LA PREUVE LIVE N'EST PAS VERTE.\n`);
    process.exit(1);
  }
  console.log(`\n✅ PREUVE LIVE RÉVEIL BORNÉ VERTE SUR NEON RÉEL.\n`);
  process.exit(0);
}

main().catch((err) => {
  dumpCause(err);
  die(err instanceof Error ? err.message : String(err));
});
