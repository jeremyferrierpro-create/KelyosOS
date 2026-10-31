/**
 * Feature 022 / P057 — T024 : la PREUVE LIVE de la boîte d'envoi gouvernée, sur **Neon réel**.
 *
 * Ce que ce script mesure, et que ni les tests purs ni les tests du dépôt ne peuvent mesurer :
 *   (a) la configuration de transport, résolue sur l'ENVIRONNEMENT RÉEL, et le blocage nommé ;
 *   (b) une composition **depuis un devis réellement écrit en base** (document + ligne + contact) ;
 *   (c) la déduplication par l'index PARTIEL (une demande vivante = une ligne) ;
 *   (d) le refus d'expédier sans décision — et l'ABSENCE d'écriture qui va avec ;
 *   (e) la décision unique (la seconde est refusée, la première n'est pas réécrite) ;
 *   (f) la péremption DÉRIVÉE : `expires_at` reculé en base, `expired` calculé à la lecture ;
 *   (g) `blocked` PERSISTÉ, avec `attempts + 1` et **aucun** `provider_message_id` inventé ;
 *   (h) l'isolation : devis et message d'un autre tenant = `not_found`, file filtrée par tenant ;
 *   (i) **aucune connexion sortante hors du pool Neon** pendant tout le parcours (mouchard `fetch`) ;
 *   (j) le résidu : tenants éphémères supprimés, aucune ligne orpheline.
 *
 * Aucune simulation n'est présentée comme un envoi : si la configuration SMTP était complète, ce
 * script mesurerait un refus `provider_unavailable` **sans écriture** (la décision humaine reste
 * valable) au lieu d'un `sent` qu'aucun fournisseur ne peut produire.
 *
 * Usage : `npx tsx scripts/verify-mail-live.ts`   (lit `.env.local`, comme `verify:pgvector`)
 */
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { eq, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  crmContacts,
  erpDocumentLines,
  erpDocuments,
  kernelMailOutbox,
  kernelPrincipals,
  kernelTenants,
} from "../src/lib/db/schema";
import {
  composeForDocument,
  decideMessage,
  dispatchMessage,
  listMessages,
  readMessage,
} from "../src/lib/mail/repository";
import { resolveTransportConfig } from "../src/lib/mail/transport";
import { SMTP_NOT_CONFIGURED } from "../src/lib/mail/limits";

// --- Harnais d'assertions étiquetées -----------------------------------------

let total = 0;
let failures = 0;

function check(label: string, ok: boolean, detail = ""): void {
  total += 1;
  if (ok) {
    console.log(`[ok] ${label}`);
  } else {
    failures += 1;
    console.log(`[ÉCHEC] ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** La forme d'un appel SQL du pool Neon, telle que `neon-http` la compose. */
const neonSqlUrl = /^https:\/\/api\.[^/]+\.neon\.tech\/sql/;

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL manquant — rien à mesurer.");
    process.exit(1);
  }
  const db = getDb();
  const run = new Date();

  // Le mouchard : il enregistre CHAQUE appel réseau sortant (Neon compris) pour pouvoir dire, à la
  // fin, que rien n'est parti vers un fournisseur. Un envoi réel exigerait une connexion ici.
  const outbound: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    outbound.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    return realFetch(input as never, init);
  }) as typeof fetch;
  const dbHost = (() => {
    try {
      return new URL(process.env.DATABASE_URL ?? "").hostname;
    } catch {
      return "";
    }
  })();

  const slugA = `verify-022-${Date.now().toString(36)}-a`;
  const slugB = `verify-022-${Date.now().toString(36)}-b`;
  let tenantA: string | null = null;
  let tenantB: string | null = null;

  async function makeTenant(slug: string): Promise<{ tenantId: string; principalId: string }> {
    const [tenant] = await db
      .insert(kernelTenants)
      .values({ slug, name: "Épreuve 022 mail", isDemo: false })
      .returning();
    const [principal] = await db
      .insert(kernelPrincipals)
      .values({
        tenantId: tenant.id,
        label: "operateur-epreuve-022",
        kind: "human",
        scopes: ["mail:read", "mail:write", "erp:read", "crm:read"],
      })
      .returning();
    return { tenantId: tenant.id, principalId: principal.id };
  }

  async function makeContact(tenantId: string, principalId: string, name: string, email: string | null) {
    const [contact] = await db
      .insert(crmContacts)
      .values({ tenantId, name, email, status: "client", createdBy: principalId })
      .returning();
    return contact;
  }

  /** Un devis RÉEL : document + une ligne, totaux cohérents avec les `CHECK` de la base. */
  async function makeQuote(tenantId: string, principalId: string, contactId: string, number: string, kind: "quote" | "invoice" = "quote") {
    const [doc] = await db
      .insert(erpDocuments)
      .values({
        tenantId,
        contactId,
        kind,
        number,
        status: "draft",
        currency: "EUR",
        issuedOn: today(),
        dueOn: plusDays(30),
        paymentTermDays: 30,
        subtotalCents: 123_456,
        taxCents: 24_691,
        totalCents: 148_147,
        createdBy: principalId,
      })
      .returning();
    await db.insert(erpDocumentLines).values({
      tenantId,
      documentId: doc.id,
      position: 1,
      description: "Prestation d'épreuve 022 (2 × 617,28 EUR HT)",
      quantityHundredths: 200,
      unitPriceCents: 61_728,
      taxBps: 2000,
      lineTotalCents: 123_456,
    });
    return doc;
  }

  const countRows = async (tenantId: string): Promise<number> => {
    const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(kernelMailOutbox)
      .where(eq(kernelMailOutbox.tenantId, tenantId));
    return row.n;
  };

  try {
    // --- (0) terrain ---------------------------------------------------------
    const a = await makeTenant(slugA);
    tenantA = a.tenantId;
    const b = await makeTenant(slugB);
    tenantB = b.tenantId;

    const contactWithEmail = await makeContact(a.tenantId, a.principalId, "Client Épreuve", "client@exemple.fr");
    const contactNoEmail = await makeContact(a.tenantId, a.principalId, "Contact Sans Adresse", null);

    const quote = await makeQuote(a.tenantId, a.principalId, contactWithEmail.id, `DE-2026-9022`);
    const quoteNoEmail = await makeQuote(a.tenantId, a.principalId, contactNoEmail.id, `DE-2026-9023`);
    const invoice = await makeQuote(a.tenantId, a.principalId, contactWithEmail.id, `FA-2026-9024`, "invoice");
    const quoteExpiring = await makeQuote(a.tenantId, a.principalId, contactWithEmail.id, `DE-2026-9025`);

    const otherContact = await makeContact(b.tenantId, b.principalId, "Client Voisin", "voisin@exemple.fr");
    const otherQuote = await makeQuote(b.tenantId, b.principalId, otherContact.id, `DE-2026-9026`);

    check("terrain : devis écrit avec sa ligne, totaux cohérents", quote.totalCents === 148_147 && quote.number === "DE-2026-9022");

    // --- (a) configuration RÉELLE -------------------------------------------
    const live = resolveTransportConfig(process.env);
    if (live.status === "blocked") {
      check(
        "(a) la config de transport RÉELLE est bloquée, et les clés manquantes sont nommées",
        live.missing.length > 0 && live.reason === SMTP_NOT_CONFIGURED,
        live.missing.join(", "),
      );
      console.log(`      verdict : blocked / ${live.reason} / manquantes = ${live.missing.join(", ")}`);
    } else {
      check(
        "(a) la config de transport RÉELLE est complète — l'expédition devra refuser SANS écrire",
        live.config.host.length > 0 && typeof live.config.hasPassword === "boolean",
      );
      console.log(`      verdict : configured / host=${live.config.host} / user=${live.config.user ? "présent" : "absent"} / mot de passe=${live.config.hasPassword ? "présent" : "absent"}`);
    }

    // --- (b) composition depuis le devis réel --------------------------------
    const composed = await composeForDocument({
      tenantId: a.tenantId,
      principalId: a.principalId,
      documentId: quote.id,
      now: run,
    });
    check("(b) composition depuis le devis réel : acceptée et CRÉÉE", composed.ok && composed.created, composed.ok ? "" : composed.code);
    if (!composed.ok) throw new Error(`composition refusée : ${composed.code}`);
    const message = composed.message;
    check("(b) état de naissance = approval_required, jamais « envoyé »", message.state === "approval_required" && message.storedState === "approval_required");
    check("(b) destinataire = l'e-mail du CONTACT, nom reçu avec", message.toEmail === "client@exemple.fr" && message.toName === "Client Épreuve", `${message.toEmail} / ${message.toName}`);
    check(
      "(b) l'objet nomme le devis, le corps porte le contact et le TTC calculé",
      message.subject.includes("DE-2026-9022") && message.body.includes("Client Épreuve") && /1[\s\u202f\u00a0]481,47/.test(message.body),
      message.subject,
    );
    check("(b) aucun gabarit vide : ni « undefined », ni « null », ni « NaN » dans le corps",
      !/undefined|\bnull\b|NaN/.test(message.body));
    check("(b) l'échéance de décision est une BORNE future (~1 h), pas un verdict stocké",
      Date.parse(message.expiresAt) > run.getTime() && Date.parse(message.expiresAt) < run.getTime() + 2 * 3_600_000,
      message.expiresAt,
    );

    // --- (c) déduplication ---------------------------------------------------
    const before = await countRows(a.tenantId);
    const again = await composeForDocument({ tenantId: a.tenantId, principalId: a.principalId, documentId: quote.id, now: run });
    const after = await countRows(a.tenantId);
    check("(c) une demande vivante existe déjà : rien n'est créé, la ligne est rendue",
      again.ok && again.created === false && again.message.id === message.id && before === after,
      `lignes ${before} → ${after}`);

    // --- (d) pas de décision, pas d'envoi -----------------------------------
    const early = await dispatchMessage({ tenantId: a.tenantId, id: message.id, now: new Date(), env: process.env });
    check("(d) expédier sans décision = refus typé `approval_required`", !early.ok && early.code === "approval_required", early.ok ? "accepté" : early.code);
    const untouched = await readMessage(a.tenantId, message.id, new Date());
    check("(d) le refus n'a RIEN écrit (état et tentatives intacts)", untouched?.storedState === "approval_required" && untouched.attempts === 0);

    // --- (e) décision unique -------------------------------------------------
    const approved = await decideMessage({ tenantId: a.tenantId, principalId: a.principalId, id: message.id, action: "approve", now: new Date() });
    check("(e) l'approbation est horodatée et ATTRIBUÉE à l'opérateur",
      approved.ok && approved.message.state === "approved" && approved.message.decidedBy === a.principalId && approved.message.decidedAt !== null,
      approved.ok ? "" : approved.code,
    );
    const decidedAt = approved.ok ? approved.message.decidedAt : null;
    const replay = await decideMessage({ tenantId: a.tenantId, principalId: a.principalId, id: message.id, action: "reject", now: new Date() });
    const afterReplay = await readMessage(a.tenantId, message.id, new Date());
    check("(e) une seconde décision est refusée et n'écrase pas la première",
      !replay.ok && replay.code === "already_decided" && afterReplay?.storedState === "approved" && afterReplay.decidedAt === decidedAt,
      replay.ok ? "acceptée" : replay.code,
    );

    // --- (g) expédition : le seul verdict honnête ---------------------------
    const dispatched = await dispatchMessage({ tenantId: a.tenantId, id: message.id, now: new Date(), env: process.env });
    const afterDispatch = await readMessage(a.tenantId, message.id, new Date());
    if (live.status === "blocked") {
      check("(g) le blocage est PERSISTÉ : état `blocked`, motif `smtp_not_configured`",
        dispatched.ok && dispatched.outcome === "blocked" && afterDispatch?.storedState === "blocked" && afterDispatch.errorCode === SMTP_NOT_CONFIGURED,
        dispatched.ok ? "" : dispatched.code,
      );
      check("(g) aucune tentative inventée : `attempts` = 1, `provider_message_id` NULL",
        afterDispatch?.attempts === 1 && afterDispatch.providerMessageId === null);
      check("(g) la décision humaine n'est pas réécrite par la tentative", afterDispatch?.decidedAt === decidedAt);
      check("(g) le verdict nomme les clés manquantes, il ne les invente pas",
        dispatched.ok && dispatched.missing.length > 0);
    } else {
      check("(g) config complète sans transport : `provider_unavailable`, et AUCUNE écriture",
        !dispatched.ok && dispatched.code === "provider_unavailable" && afterDispatch?.storedState === "approved" && afterDispatch.attempts === 0,
        dispatched.ok ? "accepté" : dispatched.code,
      );
    }

    // --- (f) péremption DÉRIVÉE ---------------------------------------------
    const expiring = await composeForDocument({ tenantId: a.tenantId, principalId: a.principalId, documentId: quoteExpiring.id, now: run });
    if (!expiring.ok) throw new Error(`composition (f) refusée : ${expiring.code}`);
    // Le temps passe : c'est la LECTURE qui est datée, donc `now` porte le temps écoulé — la ligne
    // ne bouge pas. Reculer `expires_at` en base a été essayé et REFUSÉ par
    // `kernel_mail_outbox_expires_chk` (`expires_at > created_at`) : la contrainte a raison, une
    // borne antérieure à sa création n'a pas de sens. L'épreuve avance l'horloge, elle ne recule pas
    // la borne.
    const later = new Date(Date.parse(expiring.message.expiresAt) + 60_000);
    const readExpired = await readMessage(a.tenantId, expiring.message.id, later);
    check("(f) `expired` est CALCULÉ à la lecture, la colonne reste `approval_required`",
      readExpired?.state === "expired" && readExpired.storedState === "approval_required",
      `${readExpired?.state} / ${readExpired?.storedState}`,
    );
    const decideExpired = await decideMessage({ tenantId: a.tenantId, principalId: a.principalId, id: expiring.message.id, action: "approve", now: later });
    check("(f) une décision hors fenêtre est refusée (`approval_expired`)", !decideExpired.ok && decideExpired.code === "approval_expired", decideExpired.ok ? "acceptée" : decideExpired.code);
    const dispatchExpired = await dispatchMessage({ tenantId: a.tenantId, id: expiring.message.id, now: later, env: process.env });
    check("(f) une approbation PÉRIMÉE ne part pas (`approval_expired`)", !dispatchExpired.ok && dispatchExpired.code === "approval_expired", dispatchExpired.ok ? "accepté" : dispatchExpired.code);
    const stillPending = await readMessage(a.tenantId, expiring.message.id, run);
    check("(f) aucune écriture de péremption : relue à l'instant de sa création, la ligne est ENCORE en attente",
      stillPending?.storedState === "approval_required" && stillPending.state === "approval_required",
      `${stillPending?.state}`,
    );

    // --- refus de composition, sans écriture --------------------------------
    const rowsBeforeRefusals = await countRows(a.tenantId);
    const noRecipient = await composeForDocument({ tenantId: a.tenantId, principalId: a.principalId, documentId: quoteNoEmail.id, now: run });
    check("(refus) un contact sans adresse = `no_recipient`, et le MOTIF nomme le contact",
      !noRecipient.ok && noRecipient.code === "no_recipient" && noRecipient.reason.includes("Contact Sans Adresse"),
      noRecipient.ok ? "accepté" : noRecipient.reason,
    );
    const notQuote = await composeForDocument({ tenantId: a.tenantId, principalId: a.principalId, documentId: invoice.id, now: run });
    check("(refus) une facture n'est pas un devis : `not_a_quote`", !notQuote.ok && notQuote.code === "not_a_quote", notQuote.ok ? "accepté" : notQuote.code);
    const badWindow = await composeForDocument({ tenantId: a.tenantId, principalId: a.principalId, documentId: quote.id, windowMs: 1, now: run });
    check("(refus) une fenêtre hors bornes est refusée, pas rognée", !badWindow.ok && badWindow.code === "invalid_input", badWindow.ok ? "accepté" : badWindow.code);
    check("(refus) aucun refus de composition n'a laissé de ligne", (await countRows(a.tenantId)) === rowsBeforeRefusals);

    // --- (h) isolation -------------------------------------------------------
    const crossCompose = await composeForDocument({ tenantId: a.tenantId, principalId: a.principalId, documentId: otherQuote.id, now: run });
    check("(h) le devis d'un AUTRE tenant est une ABSENCE (`not_found`)", !crossCompose.ok && crossCompose.code === "not_found", crossCompose.ok ? "accepté" : crossCompose.code);
    const crossDecide = await decideMessage({ tenantId: b.tenantId, principalId: b.principalId, id: message.id, action: "approve", now: new Date() });
    check("(h) décider le message d'un autre tenant = `not_found`", !crossDecide.ok && crossDecide.code === "not_found", crossDecide.ok ? "accepté" : crossDecide.code);
    const listA = await listMessages({ tenantId: a.tenantId, now: new Date(), env: process.env });
    const listB = await listMessages({ tenantId: b.tenantId, now: new Date(), env: process.env });
    check("(h) la file est celle du TENANT : aucun identifiant de A chez B",
      listA.messages.length === 2 && !listB.messages.some((m) => m.id === message.id),
      `A=${listA.messages.length} B=${listB.messages.length}`,
    );
    check("(h) le verdict de transport traverse la liste sans divulguer de configuration",
      listA.transport.status === live.status && !JSON.stringify(listA.transport).includes("KELYOS_SMTP_PASSWORD"),
    );

    // --- (i) le mouchard réseau ---------------------------------------------
    // Le pilote `neon-http` ne joint PAS l'hôte de `DATABASE_URL` tel quel : il en déduit
    // `https://api.<région>.aws.neon.tech/sql`. La classe de destination est donc le critère
    // honnête : tout ce qui sort doit être un appel SQL du pool Neon, et rien d'autre. Un envoi
    // réel passerait par un socket SMTP (aucun) ou une API de fournisseur (un autre hôte).
    const foreign = outbound.filter((url) => !neonSqlUrl.test(url));
    check(
      "(i) AUCUNE connexion sortante hors du pool Neon : toutes les sorties sont des appels SQL",
      foreign.length === 0,
      foreign.length > 0 ? foreign.slice(0, 3).join(", ") : `dbHost=${dbHost}`,
    );
    check("(i) le mouchard a bien vu passer le parcours (il n'est pas mort)", outbound.length > 0, `${outbound.length} appels`);
  } finally {
    // --- (j) résidu ---------------------------------------------------------
    for (const id of [tenantA, tenantB]) {
      if (id) await db.delete(kernelTenants).where(eq(kernelTenants.id, id)).catch(() => {});
    }
    globalThis.fetch = realFetch;

    const orphans = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(kernelMailOutbox)
      .where(sql`NOT EXISTS (SELECT 1 FROM kernel_tenants t WHERE t.id = ${kernelMailOutbox.tenantId})`);
    check("(j) aucune ligne de boîte d'envoi orpheline", orphans[0].n === 0, String(orphans[0].n));

    const leftovers = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(kernelTenants)
      .where(sql`${kernelTenants.slug} LIKE 'verify-022%'`);
    check("(j) aucun tenant éphémère laissé derrière", leftovers[0].n === 0, String(leftovers[0].n));

    console.log(`\nASSERTIONS : ${total - failures}/${total} OK`);
    if (failures === 0) console.log("PREUVE LIVE : 100 % OK — contrat isolé, blocage PERSISTÉ, aucune connexion hors base.");
    else console.log(`ÉCHECS : ${failures}`);
  }
}

main()
  .then(() => process.exit(failures === 0 ? 0 : 1))
  .catch((err) => {
    console.error("[verify-mail-live] échec :", err instanceof Error ? err.message : err);
    process.exit(1);
  });
