/**
 * Preuve live C-106 / P062 : émission Factur-X (CII) de bout en bout.
 *
 * 1. Provisionne un opérateur réel + identité légale du vendeur.
 * 2. Crée un contact (acheteur) via les routes gouvernées.
 * 3. Renseigne son identité acheteuse via `PATCH /api/crm/contacts/identity` (route RÉELLE).
 * 4. Crée une facture, la passe `draft → sent` (le GEL copie l'identité en instruction unique).
 * 5. Valide le XML CII : namespaces, montants, raison sociale.
 * 6. Balance : supprime le tenant éphémère.
 *
 * Exigences : serveur dev sur localhost:3777 + DATABASE_URL dans .env.local.
 * Lancement : `npx tsx scripts/verify-einvoicing-live.ts`
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { neon } from "@neondatabase/serverless";
import { provisionRealUser } from "@/lib/kernel/identities";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const PASSWORD = "einvo-proof-2026";
const SLUG = `einvo-live-${Date.now().toString(36)}`;
const EMAIL = `${SLUG}@test.einvoicing.local`;
// Faits additifs exercités par la preuve live : référence commande (BT-17) + IBAN normalisé attendu.
const ORDER_REF = "CMD-LIVE-P062";
const EXPECTED_IBAN = "FR7630004000031234567890143";
// Remise documentaire exercitée (BG-20) : 10,00 € HT taxés à 20 % → son effet sur la base et la TVA.
const ALLOWANCE_CENTS = 1000;
const ALLOWANCE_TAX_BPS = 2000;

const sql = neon(process.env.DATABASE_URL!);
let exitCode = 0;

async function step(label: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
  } catch (e) {
    console.error(`  ✗ ${label} → ${e instanceof Error ? e.message : String(e)}`);
    exitCode = 1;
  }
}

async function main() {
  console.log(`\n═══ verify-einvoicing-live ═══ base=${BASE}\n`);

  let tenantId = "";
  let contactId = "";
  let docId = "";
  let token = "";

  // 1. Provisionnement opérateur + identité légale vendeur
  await step("Provisionne l'opérateur réel", async () => {
    const user = await provisionRealUser({
      email: EMAIL,
      password: PASSWORD,
      tenantSlug: SLUG,
      label: "Opérateur E2E Einvoicing",
      scopes: [
        "identity:read", "mission:read", "erp:read", "erp:write",
        "crm:read", "crm:write", "company:read", "company:write",
      ],
    });
    tenantId = user.tenantId;
  });

  // 2. Login → token de session
  await step("Login session réelle", async () => {
    const res = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    if (!res.ok) throw new Error(`login HTTP ${res.status}: ${await res.text().catch(() => "")}`);
    const setCookie = res.headers.get("set-cookie") ?? "";
    token = setCookie.match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    if (token.length < 10) throw new Error("token trop court");
  });

  // 2b. Identité légale du vendeur via la VRAIE route `/api/company` (celle que l'écran Réglages
  //     emprunte) — SIREN Luhn-valide (552100554 = Peugeot SA) + IBAN/BIC du compte à créditer,
  //     qui sera gelé au rôle `payee` à la transition. Plus AUCUN UPDATE brut : la route JUGE.
  await step("Identité vendeur via PATCH /api/company (route réelle, IBAN inclus)", async () => {
    const res = await fetch(`${BASE}/api/company`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({
        legalName: "KELYOS E-Invoicing Test SARL",
        legalForm: "SARL",
        addressLine1: "12 avenue de la République",
        postalCode: "75011",
        city: "Paris",
        countryCode: "fr",
        siren: "552100554",
        vatNumber: "FR 96 552100554",
        iban: "FR76 3000 4000 0312 3456 7890 143",
        bic: "BNPAFRPPXXX",
        vatOnDebits: false,
      }),
    });
    if (!res.ok) throw new Error(`company HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const verdict = (await res.json())?.data?.emission;
    if (!verdict?.ready) throw new Error(`profil vendeur jugé incomplet : ${JSON.stringify(verdict)}`);
  });

  // 3. Crée un contact via la route CRM
  await step("Crée le contact acheteur", async () => {
    const res = await fetch(`${BASE}/api/crm/contacts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({ name: "Client Facturable", email: "client@facturable.test" }),
    });
    if (!res.ok) throw new Error(`contact HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    contactId = body.data?.contact?.id ?? body.data?.id ?? body.id;
    if (!contactId) throw new Error(`pas d'id de contact — body=${JSON.stringify(body).slice(0, 200)}`);
  });

  // 4. Crée une facture via la route ERP
  await step("Crée la facture", async () => {
    const res = await fetch(`${BASE}/api/erp/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({
        kind: "invoice",
        contactId,
        issuedOn: "2026-10-30",
        currency: "EUR",
        // Nature déclarée par le vendeur — la garde d'émission (T015) refuse l'envoi sans elle.
        operationNature: "services",
        // Multi-taux (20 % + 5,5 %) + article normé + unité : prouve le breakdown persisté.
        lines: [
          {
            description: "Prestation de développement",
            quantityHundredths: 100,
            unitPriceCents: 10000,
            taxBps: 2000,
            unitCode: "H87",
            itemName: "Développement full-stack",
            sellerItemId: "KB-DEV-01",
          },
          {
            description: "Abonnement maintenance",
            quantityHundredths: 120,
            unitPriceCents: 2750,
            taxBps: 550,
            unitCode: "MON",
            itemName: "Maintenance mensuelle",
          },
        ],
        // Référence commande (BT-17) + date de livraison (BT-72) + conditions (BT-20) + pénalité (BT-93).
        references: [{ kind: "order", value: ORDER_REF }],
        deliveryDate: "2026-10-28",
        paymentTerms: "Paiement à 30 jours",
        latePaymentInterestBps: 300,
        // Remise documentaire de 10,00 € HT (BG-20), taxée à 20 %.
        allowances: [{ kind: "allowance", amountCents: 1000, taxBps: 2000, reasonText: "Geste commercial" }],
      }),
    });
    if (!res.ok) throw new Error(`facture HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    docId = body.data?.document?.id ?? body.data?.id ?? body.id;
    if (!docId) throw new Error(`pas d'id de document — body=${JSON.stringify(body).slice(0, 200)}`);
  });

  // 5. Saisie de l'identité acheteuse via la VRAIE route gouvernée `/crm/contacts/identity` —
  //    c'est le chemin d'écriture que l'écran CRM emprunte. Plus AUCUN INSERT brut : si cette
  //    étape passe, un humain peut la refaire depuis le dock.
  await step("Renseigne l'identité via PATCH /crm/contacts/identity (route réelle)", async () => {
    const res = await fetch(`${BASE}/api/crm/contacts/identity?id=${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      // FR + clé 96 + SIREN 552100554 : `(12 + 3×(552100554 mod 97)) mod 97 = 96`, clef vérifiable.
      body: JSON.stringify({
        partyType: "company",
        legalForm: "SARL",
        billingAddress: { line1: "8 rue des Acheteurs", postalCode: "69001", city: "Lyon", countryCode: "FR" },
        deliveryAddress: { line1: "5 quai de la Livraison", postalCode: "44000", city: "Nantes", countryCode: "FR" },
        taxIds: [{ scheme: "EU_VAT", value: "FR96552100554" }],
        electronicAddress: { scheme: "EM", value: "facturation@acheteur.test" },
        contactName: "Camille Contact",
        contactPhone: "+33 1 23 45 67 89",
        contactEmail: "camille@acheteur.test",
      }),
    });
    if (!res.ok) throw new Error(`identity HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const identity = (await res.json())?.data?.identity;
    if (!identity?.billingAddress || identity.partyType !== "company") {
      throw new Error(`identité non relue après saisie : ${JSON.stringify(identity).slice(0, 200)}`);
    }

    // Fail-closed à la SAISIE : une valeur présente mais hors forme (SIREN hors Luhn) est REFUSÉE
    // (400), et la base n'est pas touchée — `mustParse` juge avant toute écriture.
    const bad = await fetch(`${BASE}/api/crm/contacts/identity?id=${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({ taxIds: [{ scheme: "FR_SIREN", value: "123456789" }] }),
    });
    if (bad.ok) throw new Error(`un SIREN hors Luhn aurait dû être refusé, reçu HTTP ${bad.status}`);
  });

  // 5b. LE GEL — testé par la VRAIE transition HTTP (`draft → sent`), AUCUN INSERT brut de partie.
  //     Le dépôt doit écrire `erp_document_parties` (vendeur + acheteur) dans la MÊME instruction
  //     que le changement d'état (règle neon-http). C'est CE chemin-là que l'UI emprunte.
  await step("Gèle via la transition réelle PATCH {status:sent}", async () => {
    const res = await fetch(`${BASE}/api/erp/documents?id=${docId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({ status: "sent" }),
    });
    if (!res.ok) throw new Error(`PATCH sent HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = await res.json();
    if (body?.data?.document?.status !== "sent") {
      throw new Error(`statut après envoi inattendu : ${JSON.stringify(body).slice(0, 200)}`);
    }
    // Les deux parties doivent exister SANS qu'on ait inséré une seule ligne à la main.
    const parties = await sql.query(
      `SELECT role, name, line1, city, country_code, tax_scheme, tax_value
         FROM erp_document_parties WHERE tenant_id = '${tenantId}' AND document_id = '${docId}' ORDER BY role`,
    );
    const buyer = parties.find((p) => p.role === "buyer");
    const seller = parties.find((p) => p.role === "seller");
    if (!buyer) throw new Error("aucune partie acheteuse gelée par la transition");
    if (!seller) throw new Error("aucune partie vendeuse gelée par la transition");
    if (buyer.name !== "Client Facturable") throw new Error(`nom acheteur gelé inattendu : ${buyer.name}`);
    if (buyer.line1 !== "8 rue des Acheteurs") throw new Error(`adresse acheteur non gelée : ${buyer.line1}`);
    if (buyer.country_code !== "FR") throw new Error(`pays acheteur non gelé : ${buyer.country_code}`);
    if (buyer.tax_scheme !== "VAT" || buyer.tax_value !== "FR96552100554") {
      throw new Error(`identifiant acheteur non gelé : ${buyer.tax_scheme}/${buyer.tax_value}`);
    }
    if (seller.name !== "KELYOS E-Invoicing Test SARL") {
      throw new Error(`nom vendeur gelé inattendu : ${seller.name}`);
    }
    console.log("    → parties gelées par la transition : vendeur + acheteur (adresse/TVA copiés du CRM)");
  });

  // 5c. Les FAITS additifs persistés, relus en base (source de vérité serveur) : découpage TVA par
  //     (catégorie, taux) avec DEUX taux, référence commande, destinataire `ship_to` nommé, compte
  //     `payee` avec IBAN, et identité électronique/contact acheteur recopiés au gel.
  // 5c. Les FAITS additifs GELÉS à la transition, relus en base : référence commande (posée à la
  //     création), destinataire `ship_to` nommé, compte `payee` avec IBAN, identité électronique /
  //     contact acheteur recopiés au gel. (Le découpage TVA se lit à l'étape 6d, APRÈS émission.)
  await step("Preuves additives gelées relues en base (référence, destinataire, payee IBAN, électronique)", async () => {
    const refs = (await sql.query(
      `SELECT kind, value FROM erp_document_references WHERE tenant_id='${tenantId}' AND document_id='${docId}'`,
    )) as Array<{ kind: string; value: string }>;
    if (!refs.some((r: { kind: string; value: string }) => r.kind === "order" && r.value === ORDER_REF)) {
      throw new Error(`référence commande absente : ${JSON.stringify(refs)}`);
    }

    const parties = (await sql.query(
      `SELECT role, name, line1, city, country_code, iban, electronic_scheme, electronic_value, contact_name
         FROM erp_document_parties WHERE tenant_id='${tenantId}' AND document_id='${docId}'`,
    )) as Array<{
      role: string;
      name: string | null;
      line1: string | null;
      city: string | null;
      country_code: string | null;
      iban: string | null;
      electronic_scheme: string | null;
      electronic_value: string | null;
      contact_name: string | null;
    }>;
    const ship = parties.find((p: { role: string }) => p.role === "ship_to");
    if (!ship || ship.line1 !== "5 quai de la Livraison") throw new Error(`destinataire non gelé : ${JSON.stringify(ship)}`);
    const payee = parties.find((p: { role: string }) => p.role === "payee");
    if (!payee || payee.iban !== EXPECTED_IBAN) throw new Error(`compte payee/IBAN non gelé : ${JSON.stringify(payee)}`);
    const buyer = parties.find((p: { role: string }) => p.role === "buyer");
    if (buyer?.electronic_value !== "facturation@acheteur.test") {
      throw new Error(`adresse électronique acheteur non gelée : ${buyer?.electronic_value}`);
    }
    if (buyer?.contact_name !== "Camille Contact") {
      throw new Error(`contact acheteur non gelé : ${buyer?.contact_name}`);
    }
    console.log("    → référence + destinataire + payee IBAN + électronique gelés");
  });

  // 6. XML CII seul (opt-in explicite `?format=xml`). On CONSERVE le corps émis : c'est ce texte
  //    EXACT qui sert de fixture à la réception (7b) — un aller-retour émission→réception sur des
  //    octets réellement produits par le serveur, capture avant que l'étape 7 ne gèle plus rien.
  let ciiXml = "";
  await step("GET /factur-x?format=xml → XML CII seul", async () => {
    const res = await fetch(`${BASE}/api/erp/documents/${docId}/factur-x?format=xml`, {
      headers: { cookie: `kelyos_session=${token}` },
    });
    const body = await res.text();
    if (res.status === 422) {
      const json = JSON.parse(body);
      throw new Error(`refus 422: ${json.reason} — missing=[${json.missing}] invalid=[${json.invalid}]`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
    ciiXml = body;

    // Valide la structure CII
    if (!body.includes("CrossIndustryInvoice")) throw new Error("XML sans élément CrossIndustryInvoice");
    if (!body.includes("urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100")) {
      throw new Error("namespace CII (CrossIndustryInvoice:100) absent");
    }
    if (!body.includes("urn:cen.eu:en16931:2017")) {
      throw new Error("profil EN 16931 absent du guid");
    }
    if (!body.includes("KELYOS E-Invoicing Test SARL")) throw new Error("nom vendeur absent du XML");
    if (!body.includes("Client Facturable")) throw new Error("nom acheteur absent du XML");
    // Additifs rendus dans le XML : second taux (5,5 %), référence commande, destinataire, IBAN, remise.
    if (!body.includes("5.5")) throw new Error("taux 5,5 % (2ᵉ ApplicableTradeTax) absent du XML");
    if (!body.includes(ORDER_REF)) throw new Error(`référence commande ${ORDER_REF} absente du XML`);
    if (!body.includes(EXPECTED_IBAN)) throw new Error("IBAN du compte bénéficiaire absent du XML");
    if (!body.includes("5 quai de la Livraison")) throw new Error("adresse de livraison (BG-14) absente du XML");
    if (!body.includes("Geste commercial")) throw new Error("motif de la remise (BG-20) absent du XML");
    console.log(`    → XML CII reçu (${body.length} octets) : multi-taux, référence, destinataire, IBAN, remise présents`);
  });

  // 6b. Pont PDF : le conteneur hybride Factur-X (PDF lisible + XML embarqué) via ?format=pdf
  await step("GET /factur-x?format=pdf → conteneur hybride", async () => {
    const res = await fetch(`${BASE}/api/erp/documents/${docId}/factur-x?format=pdf`, {
      headers: { cookie: `kelyos_session=${token}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const ctype = res.headers.get("content-type") ?? "";
    if (!ctype.includes("application/pdf")) throw new Error(`Content-Type attendu application/pdf, reçu « ${ctype} »`);
    const buf = new Uint8Array(await res.arrayBuffer());
    const header = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
    if (header !== "%PDF") throw new Error(`en-tête PDF invalide : ${JSON.stringify(header)}`);
    if (buf.length < 1000) throw new Error(`PDF trop court (${buf.length} octets)`);
    // Scan structurel (latin1) : le hybride doit porter les marqueurs Factur-X.
    let raw = "";
    for (let i = 0; i < buf.length; i += 1) raw += String.fromCharCode(buf[i]);
    const markers = {
      xmp: raw.includes("/Metadata") && raw.includes("<?xpacket"),
      pdfaid3: /pdfaid:part[^0-9]*3/.test(raw),
      af: /\/AF\b/.test(raw),
      embedded: raw.includes("/EmbeddedFile") && raw.includes("factur-x.xml"),
      font: raw.includes("/FontFile2") || raw.includes("/FontFile3"),
    };
    const missing = Object.entries(markers).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length > 0) throw new Error(`marqueurs Factur-X absents du PDF : ${missing.join(", ")}`);
    console.log(`    → conteneur hybride PDF reçu (${buf.length} octets), 5 marqueurs présents`);
  });

  // 6c. Exigence : **Factur-X est le format PAR DÉFAUT de la facturation** — sans paramètre,
  //     `GET /factur-x` doit rendre le conteneur hybride PDF (et non plus le XML CII seul).
  await step("GET /factur-x sans paramètre → défaut Factur-X (PDF hybride)", async () => {
    const res = await fetch(`${BASE}/api/erp/documents/${docId}/factur-x`, {
      headers: { cookie: `kelyos_session=${token}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const ctype = res.headers.get("content-type") ?? "";
    if (!ctype.includes("application/pdf")) {
      throw new Error(`le DÉFAUT doit être le PDF Factur-X, mais Content-Type = « ${ctype} »`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    const header = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
    if (header !== "%PDF") throw new Error(`défaut non PDF : en-tête ${JSON.stringify(header)}`);
    console.log(`    → défaut = conteneur hybride Factur-X (${buf.length} octets)`);
  });

  // 6d. Le découpage TVA est PERSISTÉ À L'ÉMISSION : la route `/factur-x` recalcule depuis les
  //     lignes puis réécrit `erp_document_tax_breakdown` (source serveur des `ApplicableTradeTax`
  //     du XML ci-dessus). DEUX taux. Et surtout : le découpage est la BASE IMPOSABLE NETTE (BT-112),
  //     alors que `erp_documents.*_cents` restent les SOMMES BRUTES de lignes (BT-106). Les deux ne
  //     sont PAS deux noms pour la même chose — ils se RÉCONCILIENT exactement par la remise
  //     documentaire. C'est cette réconciliation, et non une égalité naïve, qu'on prouve ici : la
  //     remise mord sur la base ET sur la TVA, sans perte silencieuse entre le gel et l'émission.
  await step("Découpage TVA persisté à l'émission (deux taux) réconcilié avec le brut par la remise", async () => {
    const bd = (await sql.query(
      `SELECT vat_category, tax_bps, taxable_base_cents, tax_amount_cents
         FROM erp_document_tax_breakdown WHERE tenant_id='${tenantId}' AND document_id='${docId}' ORDER BY tax_bps`,
    )) as Array<{ vat_category: string; tax_bps: number; taxable_base_cents: number; tax_amount_cents: number }>;
    const rates = bd.map((r: { tax_bps: number }) => r.tax_bps).sort((x: number, y: number) => x - y);
    if (JSON.stringify(rates) !== JSON.stringify([550, 2000])) {
      throw new Error(`découpage TVA attendu [550,2000], reçu ${JSON.stringify(rates)}`);
    }
    // Chaque ligne du découpage est arithmétiquement équilibrée : TVA = base × taux (arrondi serveur).
    for (const r of bd as Array<{ tax_bps: number; taxable_base_cents: number; tax_amount_cents: number }>) {
      const expected = Math.floor((r.taxable_base_cents * r.tax_bps + 5000) / 10000);
      if (r.tax_amount_cents !== expected) {
        throw new Error(`groupe ${r.tax_bps} : TVA ${r.tax_amount_cents} ≠ base ${r.taxable_base_cents}×taux (${expected})`);
      }
    }
    const [doc] = await sql.query(
      `SELECT subtotal_cents, tax_cents, total_cents FROM erp_documents WHERE tenant_id='${tenantId}' AND id='${docId}'`,
    );
    // En-tête auto-cohérent (le CHECK de la base le garantit déjà) : brut TTC = brut HT + brut TVA.
    if (doc.total_cents !== doc.subtotal_cents + doc.tax_cents) {
      throw new Error(`en-tête incohérent : ${doc.total_cents} ≠ ${doc.subtotal_cents}+${doc.tax_cents}`);
    }
    // La TVA de la remise, à la MÊME formule d'arrondi que le dépôt (FLOOR((x·bps+5000)/10000)).
    const allowanceTax = Math.floor((ALLOWANCE_CENTS * ALLOWANCE_TAX_BPS + 5000) / 10000);
    const sumBase = bd.reduce((s: number, r: { taxable_base_cents: number }) => s + r.taxable_base_cents, 0);
    const sumTax = bd.reduce((s: number, r: { tax_amount_cents: number }) => s + r.tax_amount_cents, 0);
    // Le découpage NET = l'en-tête BRUT moins la remise (base) et moins sa TVA (TVA). C'est LA preuve
    // que la remise documentaire traverse l'émission sans perte ni double-emploi d'un des deux bords.
    if (sumBase !== doc.subtotal_cents - ALLOWANCE_CENTS) {
      throw new Error(`base nette (${sumBase}) ≠ brut (${doc.subtotal_cents}) − remise (${ALLOWANCE_CENTS})`);
    }
    if (sumTax !== doc.tax_cents - allowanceTax) {
      throw new Error(`TVA nette (${sumTax}) ≠ brut (${doc.tax_cents}) − TVA remise (${allowanceTax})`);
    }
    if (sumBase + sumTax !== doc.total_cents - ALLOWANCE_CENTS - allowanceTax) {
      throw new Error(`TTC net du découpage (${sumBase + sumTax}) ≠ brut (${doc.total_cents}) − remise(${ALLOWANCE_CENTS}+${allowanceTax})`);
    }
    console.log(`    → découpage [550,2000] ; brut ${doc.subtotal_cents}/TVA ${doc.tax_cents} − remise ${ALLOWANCE_CENTS}(+TVA ${allowanceTax}) = net ${sumBase}/TVA ${sumTax}`);
  });

  // 7. Équilibre : vérifie le refus sans parties gelées (supprime puis ré-appelle)
  await step("Refus sans partie acheteuse (422 buyer_identity_incomplete)", async () => {
    // supprime le party gelé
    await sql.query(`DELETE FROM erp_document_parties WHERE tenant_id='${tenantId}' AND document_id='${docId}'`);
    const res = await fetch(`${BASE}/api/erp/documents/${docId}/factur-x`, {
      headers: { cookie: `kelyos_session=${token}` },
    });
    if (res.status !== 422) throw new Error(`attendu 422, reçu ${res.status}`);
    const json = await res.json();
    if (!json.reason?.includes("buyer_identity_incomplete") && !json.reason?.includes("buyer")) {
      throw new Error(`reason inattendu: ${json.reason}`);
    }
  });

  // 7b. RÉCEPTION C-106 (T022) : le serveur LIT les octets reçus et enregistre les champs TELS
  //     QUELS (FR-011). On exerce la réception avec le CII capturé à l'étape 6 — un aller-retour
  //     émission→réception sur des octets réels, pas une fixture à la main.
  await step("POST /api/erp/inbound (CII réel) → une ligne 'received', champs extraits par le SERVEUR", async () => {
    if (!ciiXml) throw new Error("CII de préparation indisponible (étape 6 échouée)");
    if (!ciiXml.includes("CrossIndustryInvoice")) throw new Error("le CII émis n'est pas un CrossIndustryInvoice");

    const res = await fetch(`${BASE}/api/erp/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({ fileBase64: Buffer.from(ciiXml, "utf-8").toString("base64") }),
    });
    if (!res.ok) throw new Error(`inbound HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const json = await res.json();
    const inbound = json.data?.inbound;
    if (!inbound || inbound.status !== "received") throw new Error(`ligne 'received' attendue : ${JSON.stringify(json).slice(0, 200)}`);
    // Les champs viennent du FICHIER (émis à l'étape 4), pas du requérant — vérification FR-011.
    if (inbound.issuerName !== "KELYOS E-Invoicing Test SARL") throw new Error(`émetteur lu inattendu : ${inbound.issuerName}`);
    if (typeof inbound.totalCents !== "number" || inbound.totalCents <= 0) throw new Error(`total lu absent : ${inbound.totalCents}`);
    if (inbound.format !== "cii") throw new Error(`format attendu cii, reçu ${inbound.format}`);
    const sha = await import("node:crypto").then((m) => m.createHash("sha256").update(Buffer.from(ciiXml, "utf-8")).digest("hex"));
    if (inbound.fileSha256 !== sha) throw new Error("empreinte stockée ≠ sha256 des octets envoyés");
    // Le numéro reçu est CELUI que le serveur a émis (aller-retour sans écriture de contrôle) —
    // on relit le document émis, rien n'est supposé.
    const docRes = await fetch(`${BASE}/api/erp/documents?id=${docId}`, {
      headers: { cookie: `kelyos_session=${token}` },
    });
    const docJson = await docRes.json();
    const emittedNumber = docJson.data?.document?.number ?? docJson.data?.number;
    if (!emittedNumber || inbound.number !== emittedNumber) {
      throw new Error(`numéro reçu (${inbound.number}) ≠ numéro émis (${emittedNumber})`);
    }
    const [cnt] = await sql.query(`SELECT count(*)::int AS n FROM erp_inbound_documents WHERE tenant_id='${tenantId}'`);
    if (cnt.n !== 1) throw new Error(`UNE écriture attendue, compté ${cnt.n}`);
    console.log(`    → reçu : ${inbound.number} / ${inbound.issuerName} / ${inbound.totalCents} ct / sha ${inbound.fileSha256.slice(0, 12)}…`);
  });

  // 7c. Illisible → 400 NOMMÉ et ZÉRO écriture (FR-011) : on retire le total du CII ; le refus
  //     doit nommer `total (BT-112)` et la table ne doit PAS avoir bougé.
  await step("POST /api/erp/inbound (CII sans total) → 400 nommé 'total (BT-112)', zéro écriture", async () => {
    if (!ciiXml) throw new Error("CII de préparation indisponible (étape 7b échouée)");
    const broken = ciiXml.replace(/<ram:GrandTotalAmount>[\d.]+<\/ram:GrandTotalAmount>/, "");
    const res = await fetch(`${BASE}/api/erp/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({ fileBase64: Buffer.from(broken, "utf-8").toString("base64") }),
    });
    if (res.status !== 400) throw new Error(`attendu 400, reçu ${res.status}`);
    const json = await res.json();
    const message = JSON.stringify(json);
    if (!message.includes("total (BT-112)")) throw new Error(`refus ne nommant pas le manque : ${message.slice(0, 300)}`);
    const [cnt] = await sql.query(`SELECT count(*)::int AS n FROM erp_inbound_documents WHERE tenant_id='${tenantId}'`);
    if (cnt.n !== 1) throw new Error(`le refus a écrit : ${cnt.n} lignes au lieu de 1`);
  });

  // 7d. Doublon réel : MÊMES octets → 409 DIT (index unique tenant+sha256), toujours une seule ligne.
  await step("POST /api/erp/inbound (mêmes octets) → 409 doublon dit, pas de seconde écriture", async () => {
    if (!ciiXml) throw new Error("CII de préparation indisponible (étape 7b échouée)");
    const res = await fetch(`${BASE}/api/erp/inbound`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: `kelyos_session=${token}` },
      body: JSON.stringify({ fileBase64: Buffer.from(ciiXml, "utf-8").toString("base64") }),
    });
    if (res.status !== 409) throw new Error(`attendu 409, reçu ${res.status}`);
    const [cnt] = await sql.query(`SELECT count(*)::int AS n FROM erp_inbound_documents WHERE tenant_id='${tenantId}'`);
    if (cnt.n !== 1) throw new Error(`doublon a écrit : ${cnt.n} lignes au lieu de 1`);
  });

  // 7e. Journal borné, tenant de session : GET rend LA ligne reçue et dit sa troncature ; aucun
  //     `tenantId` du corps ni du fichier n'entre en ligne (FR-013 — isolation vérifiée en base).
  await step("GET /api/erp/inbound → journal du tenant de session, borné", async () => {
    const res = await fetch(`${BASE}/api/erp/inbound?limit=10`, {
      headers: { cookie: `kelyos_session=${token}` },
    });
    if (!res.ok) throw new Error(`GET inbound HTTP ${res.status}`);
    const json = await res.json();
    if (json.data?.count !== 1 || json.data?.truncated !== false) {
      throw new Error(`journal attendu 1/non tronqué : ${JSON.stringify(json.data).slice(0, 200)}`);
    }
    console.log(`    → journal : ${json.data.count} ligne(s), n° ${json.data.inbound[0].number}`);
  });

  // Balayage
  await step("Nettoyage (tenant éphémère supprimé)", async () => {
    await sql.query(`DELETE FROM kernel_tenants WHERE id = '${tenantId}'`);
    const [check] = await sql.query(`SELECT count(*)::int AS n FROM kernel_tenants WHERE slug = '${SLUG}'`);
    if (check.n !== 0) throw new Error("résidu tenant après cleanup");
  });

  console.log(`\n═══ RÉSULTAT : ${exitCode === 0 ? "TOUS LES TESTS PASSENT" : `${exitCode} ÉCART(S)`} ═══\n`);
  process.exit(exitCode);
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
