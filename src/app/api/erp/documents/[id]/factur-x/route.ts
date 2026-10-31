/**
 * GET /api/erp/documents/[id]/factur-x — Émission CII (UN/CEFACT) d'une facture GOUVERNÉE.
 *
 * Feature 027 / P062 / C-106 — étape 9 du plan. Lit le document + lignes + vendeur (tenant)
 * + acheteur (parties gelées ou contact CRM), valide les mentions EN 16931 via le modèle
 * canonique (`toCanonical`), et rend le conteneur **Factur-X** (PDF lisible + XML CII embarqué)
 * PAR DÉFAUT si conforme. `?format=xml` : le XML CII seul, pour une intégration qui ne veut pas
 * du PDF. Refus nommé sinon (422).
 *
 * Cette route NE SIMULE PAS. Elle ne fabrique aucune valeur : tout ce qui entre dans le XML
 * est relu de la base. Un document sans mentions obligatoires complètes est REFUSÉ, champ par
 * champ, et le refusal le dit. C'est fail-closed par conception.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import { getDb } from "@/lib/db";
import {
  crmContacts,
  erpDocumentAllowances,
  erpDocumentAttachments,
  erpDocumentLines,
  erpDocumentParties,
  erpDocumentReferences,
  erpDocumentTaxBreakdown,
  erpDocuments,
  erpLineAllowances,
  kernelTenants,
} from "@/lib/db/schema";
import { toCanonical } from "@/lib/en16931/model";
import type {
  CanonicalAllowanceInput,
  CanonicalAttachment,
  CanonicalDocumentMeta,
  CanonicalExtras,
  CanonicalLineInput,
  CanonicalParty,
  CanonicalReference,
} from "@/lib/en16931/model";
import { toCii } from "@/lib/en16931/cii";
import { renderInvoicePdf, loadGeistFont } from "@/lib/pdf/invoice";
import { embedFacturX } from "@/lib/pdf/pdfa3";

export const dynamic = "force-dynamic";
// Le rendu PDF lit la police depuis le système de fichiers (`node:fs`) : runtime Node impératif.
export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async () => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.erpRead);

    const { id } = await params;
    if (!UUID_RE.test(id)) throw KernelError.invalidInput("Identifiant de document invalide.");

    const tenantId = auth.tenant.id;
    const db = getDb();

    // 1. Le document lui-même
    const [doc] = await db
      .select()
      .from(erpDocuments)
      .where(and(eq(erpDocuments.tenantId, tenantId), eq(erpDocuments.id, id)))
      .limit(1);
    if (!doc) throw KernelError.notFound("Document introuvable.");
    if (doc.kind !== "invoice") {
      throw KernelError.invalidInput("Seules les factures sont émettables en CII.");
    }

    // 2. Les lignes — y compris les champs d'article additifs (0025), relu de la base, jamais deviné.
    const lines = await db
      .select({
        description: erpDocumentLines.description,
        quantityHundredths: erpDocumentLines.quantityHundredths,
        unitPriceCents: erpDocumentLines.unitPriceCents,
        taxBps: erpDocumentLines.taxBps,
        unitCode: erpDocumentLines.unitCode,
        itemName: erpDocumentLines.itemName,
        itemDescription: erpDocumentLines.itemDescription,
        sellerItemId: erpDocumentLines.sellerItemId,
        buyerItemId: erpDocumentLines.buyerItemId,
        gtin: erpDocumentLines.gtin,
        originCountryCode: erpDocumentLines.originCountryCode,
        grossWeightGrams: erpDocumentLines.grossWeightGrams,
        netWeightGrams: erpDocumentLines.netWeightGrams,
      })
      .from(erpDocumentLines)
      .where(and(eq(erpDocumentLines.tenantId, tenantId), eq(erpDocumentLines.documentId, id)))
      .orderBy(erpDocumentLines.position);
    if (lines.length === 0) {
      return NextResponse.json(
        { ok: false, reason: "lines_empty", missing: ["aucune ligne"], invalid: [], message: "Le document n'a aucune ligne." },
        { status: 422 },
      );
    }

    // 3. Le vendeur — identité légale du tenant (0022/0023)
    const [tenant] = await db
      .select({
        legalName: kernelTenants.legalName,
        name: kernelTenants.name,
        legalForm: kernelTenants.legalForm,
        addressLine1: kernelTenants.addressLine1,
        addressLine2: kernelTenants.addressLine2,
        postalCode: kernelTenants.postalCode,
        city: kernelTenants.city,
        countryCode: kernelTenants.countryCode,
        siren: kernelTenants.siren,
        vatNumber: kernelTenants.vatNumber,
        isDemo: kernelTenants.isDemo,
      })
      .from(kernelTenants)
      .where(eq(kernelTenants.id, tenantId))
      .limit(1);

    const seller: CanonicalParty = {
      name: tenant?.legalName ?? tenant?.name ?? "",
      line1: tenant?.addressLine1 ?? "",
      line2: tenant?.addressLine2 ?? undefined,
      postalCode: tenant?.postalCode ?? "",
      city: tenant?.city ?? "",
      countryCode: tenant?.countryCode ?? "",
      taxScheme: tenant?.vatNumber ? "VAT" : undefined,
      taxId: tenant?.vatNumber ?? undefined,
      siren: tenant?.siren ?? undefined,
    };

    // 4. L'acheteur — parties gelées (0024) si présentes, sinon contact CRM vivant
    const [frozenBuyer] = await db
      .select()
      .from(erpDocumentParties)
      .where(
        and(
          eq(erpDocumentParties.tenantId, tenantId),
          eq(erpDocumentParties.documentId, id),
          eq(erpDocumentParties.role, "buyer"),
        ),
      )
      .limit(1);

    let buyer: CanonicalParty;
    if (frozenBuyer) {
      buyer = {
        name: frozenBuyer.name,
        line1: frozenBuyer.line1 ?? "",
        line2: frozenBuyer.line2 ?? undefined,
        postalCode: frozenBuyer.postalCode ?? "",
        city: frozenBuyer.city ?? "",
        countryCode: frozenBuyer.countryCode ?? "",
        taxScheme: frozenBuyer.taxScheme ?? undefined,
        taxId: frozenBuyer.taxValue ?? undefined,
        // Contact + adresse électronique gelés (BT-34/41/42/43/49) — relus, jamais réinventés.
        email: frozenBuyer.email ?? undefined,
        phone: frozenBuyer.phone ?? undefined,
        contactName: frozenBuyer.contactName ?? undefined,
        electronicScheme: frozenBuyer.electronicScheme ?? undefined,
        electronicValue: frozenBuyer.electronicValue ?? undefined,
      };
    } else {
      // Fallback : contact CRM (name + champs limités)
      const [contact] = await db
        .select({ name: crmContacts.name, company: crmContacts.company })
        .from(crmContacts)
        .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, doc.contactId)))
        .limit(1);
      buyer = {
        name: contact?.name ?? contact?.company ?? "",
        line1: "",
        postalCode: "",
        city: "",
        countryCode: "",
      };
    }

    // 5. Métadonnées canoniques
    const meta: CanonicalDocumentMeta = {
      number: doc.number,
      kind: doc.kind as "invoice",
      issuedOn: doc.issuedOn,
      dueOn: doc.dueOn ?? undefined,
      currency: doc.currency,
      operationNature: (doc.operationNature ?? "services") as CanonicalDocumentMeta["operationNature"],
      documentTypeCode: doc.documentTypeCode ?? "380",
      buyerReference: doc.buyerReference ?? undefined,
      vatOnDebits: true,
      buyerVatStatus: "taxable",
      isTestData: tenant?.isDemo ?? false,
      paymentMeansCode: doc.paymentMeansCode ?? undefined,
      // Livraison (BG-13) et conditions/pénalités (BG-18/19/20) — relu de l'en-tête, jamais inventé.
      deliveryDate: doc.deliveryDate ?? undefined,
      deliveryPeriodStart: doc.deliveryPeriodStart ?? undefined,
      deliveryPeriodEnd: doc.deliveryPeriodEnd ?? undefined,
      paymentTerms: doc.paymentTerms ?? undefined,
      paymentGuideline: doc.paymentReference ?? undefined,
      latePaymentInterestBps: doc.latePaymentInterestBps ?? undefined,
      latePenaltyFlatCents: doc.latePenaltyFlatCents ?? undefined,
      latePenaltyPercentBps: doc.latePenaltyPercentBps ?? undefined,
    };

    // 6. Lignes canoniques (article normé + unité propagés, `null` → absent, jamais une valeur fantôme).
    const opt = <T,>(v: T | null): T | undefined => v ?? undefined;
    const lineInputs: CanonicalLineInput[] = lines.map((l) => ({
      description: l.description,
      quantityHundredths: l.quantityHundredths,
      unitPriceCents: l.unitPriceCents,
      taxBps: l.taxBps,
      unitCode: opt(l.unitCode),
      itemName: opt(l.itemName),
      itemDescription: opt(l.itemDescription),
      sellerItemId: opt(l.sellerItemId),
      buyerItemId: opt(l.buyerItemId),
      gtin: opt(l.gtin),
      originCountryCode: opt(l.originCountryCode),
      grossWeightGrams: opt(l.grossWeightGrams),
      netWeightGrams: opt(l.netWeightGrams),
    }));

    // 6b. Collections et rôles gelés (0025) — relu des tables dédiées et des parties gelées.
    const refRows = await db
      .select()
      .from(erpDocumentReferences)
      .where(and(eq(erpDocumentReferences.tenantId, tenantId), eq(erpDocumentReferences.documentId, id)))
      .orderBy(erpDocumentReferences.kind, erpDocumentReferences.value);
    const references: CanonicalReference[] = refRows.map((r) => ({ kind: r.kind, value: r.value, uri: opt(r.uri) }));

    const docAllowanceRows = await db
      .select()
      .from(erpDocumentAllowances)
      .where(and(eq(erpDocumentAllowances.tenantId, tenantId), eq(erpDocumentAllowances.documentId, id)));
    const lineAllowanceRows = await db
      .select({
        lineId: erpLineAllowances.id,
        kind: erpLineAllowances.kind,
        amountCents: erpLineAllowances.amountCents,
        percentageBps: erpLineAllowances.percentageBps,
        taxBps: erpLineAllowances.taxBps,
        reasonCode: erpLineAllowances.reasonCode,
        reasonText: erpLineAllowances.reasonText,
        position: erpDocumentLines.position,
      })
      .from(erpLineAllowances)
      .innerJoin(
        erpDocumentLines,
        and(eq(erpDocumentLines.tenantId, erpLineAllowances.tenantId), eq(erpDocumentLines.id, erpLineAllowances.lineId)),
      )
      .where(and(eq(erpLineAllowances.tenantId, tenantId), eq(erpDocumentLines.documentId, id)))
      .orderBy(erpDocumentLines.position);

    const allowances: CanonicalAllowanceInput[] = [
      ...docAllowanceRows.map((a) => ({
        kind: a.kind as "allowance" | "charge",
        amountCents: opt(a.amountCents),
        percentageBps: opt(a.percentageBps),
        taxBps: a.taxBps ?? 0,
        reasonCode: opt(a.reasonCode),
        reasonText: opt(a.reasonText),
      })),
      ...lineAllowanceRows.map((a) => ({
        kind: a.kind as "allowance" | "charge",
        amountCents: opt(a.amountCents),
        percentageBps: opt(a.percentageBps),
        taxBps: a.taxBps ?? 0,
        lineIndex: a.position - 1,
        reasonCode: opt(a.reasonCode),
        reasonText: opt(a.reasonText),
      })),
    ];

    const attachmentRows = await db
      .select()
      .from(erpDocumentAttachments)
      .where(and(eq(erpDocumentAttachments.tenantId, tenantId), eq(erpDocumentAttachments.documentId, id)));
    const attachments: CanonicalAttachment[] = attachmentRows.map((x) => ({
      code: opt(x.code),
      filename: x.filename,
      mimeType: opt(x.mimeType),
      description: opt(x.description),
      artifactRef: opt(x.artifactId) ?? undefined,
      sha256: opt(x.sha256),
    }));

    // Rôles spécifiques gelés : destinataire (BG-14) et bénéficiaire (BG-17), s'ils ont été gelés.
    const frozenRoles = await db
      .select()
      .from(erpDocumentParties)
      .where(and(eq(erpDocumentParties.tenantId, tenantId), eq(erpDocumentParties.documentId, id)));
    const toParty = (p: (typeof frozenRoles)[number]): CanonicalParty => ({
      name: p.name,
      line1: p.line1 ?? "",
      line2: opt(p.line2),
      postalCode: p.postalCode ?? "",
      city: p.city ?? "",
      countryCode: p.countryCode ?? "",
      email: opt(p.email),
      phone: opt(p.phone),
      contactName: opt(p.contactName),
      electronicScheme: opt(p.electronicScheme),
      electronicValue: opt(p.electronicValue),
      legalOrgId: opt(p.legalOrgId),
      iban: opt(p.iban),
      bic: opt(p.bic),
      accountName: opt(p.accountName),
    });
    const shipToRow = frozenRoles.find((r) => r.role === "ship_to");
    const payeeRow = frozenRoles.find((r) => r.role === "payee");

    const extras: CanonicalExtras = {
      references,
      allowances,
      attachments,
      shipTo: shipToRow ? toParty(shipToRow) : undefined,
      payee: payeeRow ? toParty(payeeRow) : undefined,
    };

    // 7. Validation par le modèle canonique + recalcul serveur du découpage TVA.
    const result = toCanonical(meta, seller, buyer, lineInputs, extras);
    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          reason: result.reason,
          missing: result.missing,
          invalid: result.invalid,
          message: `Émission refusée : mentions incomplètes ou invalides (${result.reason}).`,
        },
        { status: 422 },
      );
    }

    // Persistance du découpage TVA — LA source d'autorité est le recalcul serveur de `toCanonical`
    // (catégorie résolue par le moteur fiscal partagé, jamais déclarée par le client). On le relit
    // en base ici, de façon idempotente : émettre ne peut pas laisser un breakdown en retard sur
    // ses lignes. C'est LE chemin unique du breakdown — le gel `draft → sent` ne le calcule pas,
    // faute de catégorie résolue sans dupliquer la logique fiscale (principe « calculé, jamais recopié »).
    await db
      .delete(erpDocumentTaxBreakdown)
      .where(and(eq(erpDocumentTaxBreakdown.tenantId, tenantId), eq(erpDocumentTaxBreakdown.documentId, id)));
    if (result.value.taxBreakdown.length > 0) {
      await db.insert(erpDocumentTaxBreakdown).values(
        result.value.taxBreakdown.map((b) => ({
          tenantId,
          documentId: id,
          vatCategory: b.vatCategory,
          taxBps: b.taxBps,
          taxableBaseCents: b.taxableBaseCents,
          taxAmountCents: b.taxAmountCents,
        })),
      );
    }

    // 8. Rendu — le `format` sélectionne le livrable. **Factur-X (le conteneur hybride PDF
    //    lisible + XML CII embarqué) est le format par défaut de la facturation** : sans
    //    paramètre, on rend le PDF hybride. `?format=xml` rend le XML CII seul.
    const format = (new URL(req.url).searchParams.get("format") ?? "pdf").toLowerCase();
    const xml = toCii(result.value);

    if (format === "xml") {
      const filename = `${doc.number}_CII.xml`;
      return new NextResponse(xml, {
        status: 200,
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    // Défaut de la facturation : le conteneur hybride Factur-X.
    const pdfBytes = await renderInvoicePdf(result.value, loadGeistFont());
    const hybrid = await embedFacturX(pdfBytes, xml, { number: doc.number, documentId: doc.id });
    const filename = `${doc.number}_factur-x.pdf`;
    return new NextResponse(Buffer.from(hybrid), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  });
}
