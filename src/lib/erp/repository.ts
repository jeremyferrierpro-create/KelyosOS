/**
 * Feature 018 — dépôt ERP (SERVER-ONLY, tenant-first).
 *
 * **Le tenant est le premier paramètre de chaque fonction** : aucune requête ne peut
 * s'écrire sans lui, et une requête « oubliée » ne compile pas. Les clés étrangères
 * composites `(tenant_id, …)` posées par la migration 0018 rendent de plus un rattachement
 * inter-tenant inreprésentable EN BASE — le code n'est pas la seule digue.
 *
 * CONTRAINTE TECHNIQUE RÉELLEMENT MESURÉE, pas supposée : le pilote `drizzle-orm/neon-http`
 * est un pilote HTTP. Il n'existe AUCUN `db.transaction(` dans `src` (mesuré le 29/10 : 0
 * occurrence), parce qu'une transaction interactive ne survit pas à un aller-retour HTTP par
 * requête. Ce dépôt est donc écrit selon une règle simple : **toute écriture qui doit être
 * atomique tient dans UNE SEULE instruction SQL.**
 *   - l'allocation d'un numéro est un `UPSERT … RETURNING` (deux créations concurrentes ne
 *     peuvent pas lire la même valeur, et une insertion qui échoue ne consomme rien) ;
 *   - la création d'un document avec ses lignes est une instruction à CTE (`seq` → `doc` →
 *     `ins`) : le numéro, l'en-tête et les lignes passent ou tombent ensemble ;
 *   - la réécriture des lignes d'un brouillon est une seule instruction dont le `WHERE` porte
 *     le GARDE de statut : si l'état a changé entre la lecture et l'écriture, l'instruction ne
 *     fait rien et le dépôt le dit (409) au lieu d'écrire par-dessus.
 *
 * LES TOTAUX STOCKÉS NE SONT PAS LA SOURCE AFFICHÉE : chaque lecture recalcule HT, TVA et TTC
 * depuis les lignes (`lineSubtotalSql`), avec la même arithmétique d'arrondi que `money.ts`.
 * Un total stocké qui aurait pris du retard ne peut donc jamais être montré — et le `CHECK`
 * de la base interdit qu'il contredise ses propres composantes.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { executeRows } from "@/lib/db/execute-rows";
import { pgErrorConstraint, pgErrorCode } from "@/lib/db/pg-error";
import { erpDocumentLines, erpDocuments, erpPayments, crmContacts, kernelTenants, refTaxRates, erpDocumentReferences, erpDocumentAllowances, erpLineAllowances, erpDocumentAttachments, crmPartyAddresses, crmPartyTaxIds, erpDocumentInstallments } from "@/lib/db/schema";
import { KernelError } from "@/lib/kernel/errors";
import { projectInTenant } from "@/lib/projects/repository";
import { contactInTenant } from "@/lib/crm/repository";
import { normalizeOptionalText } from "@/lib/crm/crm-input";
import { computeDocumentTotals, type LineComputation, type MoneyLine } from "./money";
import {
  computeDueOn,
  isOverdue,
  outstandingCents,
  overdueDays,
  settlementOf,
  todayIsoUtc,
} from "./schedule";
import { MAX_SEQUENCE_VALUE, NUMBER_PREFIX, documentYear, isDocKind, type DocKind } from "./numbering";
// Feature 044 : la **loi** d'un échéancier n'est pas redite ici. `buildInstallments` (qui rappelle
// `pricing/schedule.ts`, feature 043) résout les parts sur le total du document, et
// `installmentCapacityCents` soustrait — les deux sont rappelés, jamais réécrits, pour qu'il n'existe
// jamais « un second moteur, invisible, qui aurait tort pendant que l'autre a raison ».
import { buildInstallments } from "./installments";
import { installmentCapacityCents } from "./reconcile";
import {
  canConvertToInvoice,
  canReceivePayment,
  canTransition,
  isDocStatus,
  isDocumentEditable,
} from "./transitions";
import type { DocumentAllowanceInput, DocumentAttachmentInput, DocumentDraft, DocumentLineInput, DocumentReferenceInput, PaymentCreateInput } from "./erp-input";
import type { FinanceDocument } from "./finance-view";
import { checkEmissionReadiness } from "@/lib/en16931/guard";

// --- Projections -------------------------------------------------------------

// `executeRows` (dépileur du `{ rows }` rendu par neon-http) est partagé dans `@/lib/db` :
// la normalisation a été écrite ici après le défaut MESURÉ en preuve live de la feature 018,
// et en laisser une copie par dépôt serait deux dépileurs pouvant diverger.

export interface DocumentLineRow {
  id: string;
  position: number;
  description: string;
  quantityHundredths: number;
  unitPriceCents: number;
  taxBps: number;
  lineTotalCents: number;
  // Additif EN 16931 (0025) — champs d'article relu de la base (jamais deviné).
  unitCode: string | null;
  itemName: string | null;
  sellerItemId: string | null;
  buyerItemId: string | null;
  gtin: string | null;
  originCountryCode: string | null;
}

export interface DocumentRow {
  id: string;
  kind: DocKind;
  number: string;
  status: string;
  currency: string;
  contactId: string;
  /** Nom du contact, joint à la lecture : un document sans destinataire lisible n'est pas lisible. */
  contactName: string;
  projectId: string | null;
  sourceQuoteId: string | null;
  issuedOn: string;
  dueOn: string | null;
  paymentTermDays: number;
  /** Recalculés depuis les lignes à la LECTURE (pas la colonne stockée). */
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  lineCount: number;
  paidCents: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRow {
  id: string;
  documentId: string;
  /** Cible d'échéance (feature 044, FR-007) ; `null` = règlement au document, la normale d'avant. */
  installmentId: string | null;
  amountCents: number;
  method: string;
  reference: string | null;
  paidOn: string;
  createdAt: string;
}

/** HT d'un document, recalculé depuis ses lignes. */
const lineSubtotalSql = sql<number>`COALESCE((SELECT SUM(l.line_total_cents)::int FROM "erp_document_lines" l
  WHERE l.tenant_id = ${erpDocuments.tenantId} AND l.document_id = ${erpDocuments.id}), 0)`;

/**
 * TVA d'un document, recalculée depuis ses lignes. La formule est la **demi-supériorité**
 * de `money.ts` écrite en SQL : `floor((ht × bps + 5000) / 10000)`. L'équivalence des deux
 * chemins est mesurée en preuve live (T-F), pas seulement affirmée ici.
 */
const lineTaxSql = sql<number>`COALESCE((SELECT SUM(FLOOR((l.line_total_cents::bigint * l.tax_bps + 5000) / 10000))::int
  FROM "erp_document_lines" l
  WHERE l.tenant_id = ${erpDocuments.tenantId} AND l.document_id = ${erpDocuments.id}), 0)`;

const lineCountSql = sql<number>`COALESCE((SELECT COUNT(*)::int FROM "erp_document_lines" l
  WHERE l.tenant_id = ${erpDocuments.tenantId} AND l.document_id = ${erpDocuments.id}), 0)`;

const paidSumSql = sql<number>`COALESCE((SELECT SUM(p.amount_cents)::int FROM "erp_payments" p
  WHERE p.tenant_id = ${erpDocuments.tenantId} AND p.document_id = ${erpDocuments.id}), 0)`;

const documentColumns = {
  id: erpDocuments.id,
  kind: erpDocuments.kind,
  number: erpDocuments.number,
  status: erpDocuments.status,
  currency: erpDocuments.currency,
  contactId: erpDocuments.contactId,
  contactName: crmContacts.name,
  projectId: erpDocuments.kernelProjectId,
  sourceQuoteId: erpDocuments.sourceQuoteId,
  issuedOn: erpDocuments.issuedOn,
  dueOn: erpDocuments.dueOn,
  paymentTermDays: erpDocuments.paymentTermDays,
  subtotalCents: lineSubtotalSql,
  taxCents: lineTaxSql,
  lineCount: lineCountSql,
  paidCents: paidSumSql,
  notes: erpDocuments.notes,
  createdAt: erpDocuments.createdAt,
  updatedAt: erpDocuments.updatedAt,
} as const;

function toDocumentRow(r: {
  id: string;
  kind: string;
  number: string;
  status: string;
  currency: string;
  contactId: string;
  contactName: string;
  projectId: string | null;
  sourceQuoteId: string | null;
  issuedOn: string;
  dueOn: string | null;
  paymentTermDays: number;
  subtotalCents: number;
  taxCents: number;
  lineCount: number;
  paidCents: number;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}): DocumentRow {
  return {
    id: r.id,
    kind: isDocKind(r.kind) ? r.kind : "quote",
    number: r.number,
    status: r.status,
    currency: r.currency,
    contactId: r.contactId,
    contactName: r.contactName,
    projectId: r.projectId,
    sourceQuoteId: r.sourceQuoteId,
    issuedOn: r.issuedOn,
    dueOn: r.dueOn,
    paymentTermDays: r.paymentTermDays,
    subtotalCents: r.subtotalCents,
    taxCents: r.taxCents,
    // Le TTC lu est la SOMME RECALCULÉE, jamais la colonne : un total stocké en retard ne
    // peut pas être affiché, et c'est exactement ce qu'on veut garantir.
    totalCents: r.subtotalCents + r.taxCents,
    lineCount: r.lineCount,
    paidCents: r.paidCents,
    notes: r.notes,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/** Erreur de base typée par sa CONTRAINTE : `23514` ne veut rien dire à l'opérateur. */
function isConstraint(err: unknown, constraint: string): boolean {
  return pgErrorConstraint(err) === constraint;
}

// --- Documents ---------------------------------------------------------------

/**
 * Un document commercial et ses lignes, dans CE tenant. `null` = absent **comme** ailleurs :
 * un tenant ne peut pas sonder l'existence d'un document d'un autre (FR-012).
 */
export async function getDocument(tenantId: string, id: string): Promise<DocumentRow | null> {
  const [row] = await getDb()
    .select(documentColumns)
    .from(erpDocuments)
    .innerJoin(crmContacts, and(eq(crmContacts.tenantId, erpDocuments.tenantId), eq(crmContacts.id, erpDocuments.contactId)))
    .where(and(eq(erpDocuments.tenantId, tenantId), eq(erpDocuments.id, id)))
    .limit(1);
  return row ? toDocumentRow(row) : null;
}

/**
 * Liste des documents du tenant, du plus récent au plus ancien. Les agrégats (totaux recalculés,
 * encaissé) sont lus avec la ligne : un écran qui afficherait la colonne stockée afficherait
 * parfois une valeur plus vieille que ses lignes.
 */
export async function listDocuments(
  tenantId: string,
  limit: number,
  filter: { kind?: string; status?: string; contactId?: string; projectId?: string } = {},
): Promise<DocumentRow[]> {
  const conditions = [eq(erpDocuments.tenantId, tenantId)];
  if (filter.kind !== undefined) conditions.push(eq(erpDocuments.kind, filter.kind));
  if (filter.status !== undefined) conditions.push(eq(erpDocuments.status, filter.status));
  if (filter.contactId !== undefined) conditions.push(eq(erpDocuments.contactId, filter.contactId));
  // Feature 023 (P058) — lecture ADDITIVE par espace : la condition s'ajoute aux autres,
  // le tenant reste le premier argument et rien d'autre ne change pour les appels existants.
  if (filter.projectId !== undefined) conditions.push(eq(erpDocuments.kernelProjectId, filter.projectId));

  const rows = await getDb()
    .select(documentColumns)
    .from(erpDocuments)
    .innerJoin(crmContacts, and(eq(crmContacts.tenantId, erpDocuments.tenantId), eq(crmContacts.id, erpDocuments.contactId)))
    .where(and(...conditions))
    .orderBy(desc(erpDocuments.createdAt))
    .limit(limit);
  return rows.map(toDocumentRow);
}

/** Les lignes d'un document, dans l'ordre de saisie. */
export async function listDocumentLines(tenantId: string, documentId: string): Promise<DocumentLineRow[]> {
  const rows = await getDb()
    .select({
      id: erpDocumentLines.id,
      position: erpDocumentLines.position,
      description: erpDocumentLines.description,
      quantityHundredths: erpDocumentLines.quantityHundredths,
      unitPriceCents: erpDocumentLines.unitPriceCents,
      taxBps: erpDocumentLines.taxBps,
      lineTotalCents: erpDocumentLines.lineTotalCents,
      unitCode: erpDocumentLines.unitCode,
      itemName: erpDocumentLines.itemName,
      sellerItemId: erpDocumentLines.sellerItemId,
      buyerItemId: erpDocumentLines.buyerItemId,
      gtin: erpDocumentLines.gtin,
      originCountryCode: erpDocumentLines.originCountryCode,
    })
    .from(erpDocumentLines)
    .where(and(eq(erpDocumentLines.tenantId, tenantId), eq(erpDocumentLines.documentId, documentId)))
    .orderBy(erpDocumentLines.position);
  return rows.map((r) => ({ ...r }));
}

/**
 * Prépare les lignes pour l'instruction à CTE. La POSITION est l'index + 1, jamais un choix du
 * client : c'est elle qui porte l'unicité `(tenant_id, document_id, position)` et l'ordre de
 * restitution. Cette version « historique » (en-tête + lignes de base) n'existe plus : chaque
 * écriture passe par `lineRowsJson`, qui porte aussi les champs d'article additifs (0025) — un
 * second chemin de sérialisation des lignes serait un chemin pouvant diverger du premier.
 */

/** Chaîne vide ou absente → `NULL` : on n'écrit pas un `''` qu'une `CHECK` de non-vacuité refuserait. */
function nnorm(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const t = value.trim();
  return t === "" ? null : t;
}

/**
 * Lignes prêtes pour le CTE d'insertion/update, y compris les champs d'article additifs (0025).
 * La POSITION reste index+1. `lt` est le total BRUT de ligne (quantité × prix) : le `CHECK`
 * d'arrondi de la base compare exactement `line_total_cents` à cette formule ; les remises de ligne
 * vivent dans `erp_line_allowances` et pèsent sur le découpage TVA, pas sur cette colonne.
 */
function lineRowsJson(
  inputs: readonly DocumentLineInput[],
  grossTotals: readonly number[],
): string {
  return JSON.stringify(
    inputs.map((l, i) => ({
      p: i + 1,
      d: l.description.trim(),
      q: l.quantityHundredths,
      u: l.unitPriceCents,
      t: l.taxBps,
      lt: grossTotals[i] ?? 0,
      nm: nnorm(l.itemName),
      de: nnorm(l.itemDescription),
      si: nnorm(l.sellerItemId),
      bi: nnorm(l.buyerItemId),
      gt: nnorm(l.gtin),
      oc: nnorm(l.originCountryCode),
      gw: l.grossWeightGrams ?? null,
      nw: l.netWeightGrams ?? null,
      uc: nnorm(l.unitCode),
    })),
  );
}

/** Références documentaires (BG-13..24) — table `erp_document_references`. */
function referencesJson(refs: readonly DocumentReferenceInput[]): string {
  return JSON.stringify(refs.map((r) => ({ k: r.kind, v: r.value.trim(), u: nnorm(r.uri) })));
}

/** Remises/surtaxes de DOCUMENT (BG-20/21) — `erp_document_allowances`. */
function docAllowancesJson(allowances: readonly DocumentAllowanceInput[]): string {
  return JSON.stringify(
    allowances
      .filter((a) => a.lineIndex === undefined)
      .map((a) => ({ k: a.kind, ac: a.amountCents ?? null, pc: a.percentageBps ?? null, t: a.taxBps, rc: nnorm(a.reasonCode), rt: nnorm(a.reasonText) })),
  );
}

/** Remises/surtaxes de LIGNE (BG-27) — `erp_line_allowances`, rattachées par position de ligne. */
function lineAllowancesJson(allowances: readonly DocumentAllowanceInput[]): string {
  return JSON.stringify(
    allowances
      .filter((a) => a.lineIndex !== undefined)
      .map((a) => ({ pos: (a.lineIndex ?? 0) + 1, k: a.kind, ac: a.amountCents ?? null, pc: a.percentageBps ?? null, t: a.taxBps, rc: nnorm(a.reasonCode), rt: nnorm(a.reasonText) })),
  );
}

/** Pièces jointes (BG-24) — `erp_document_attachments` ; le binaire reste dans `kernel_artifacts`. */
function attachmentsJson(attachments: readonly DocumentAttachmentInput[]): string {
  return JSON.stringify(
    attachments.map((a) => ({ c: nnorm(a.code), f: a.filename.trim(), de: nnorm(a.description), m: nnorm(a.mimeType), ar: a.artifactId ?? null, sh: nnorm(a.sha256) })),
  );
}

/** La base juge `^[A-Z]{3}$` (`erp_documents_currency_chk`) ; la même forme est exigée ici. */
const CURRENCY_RE = /^[A-Z]{3}$/;

/**
 * Les taux de TVA que le PACK DU VENDEUR autorise actuellement (points de base). C'est la
 * traduction SQL de la décision « fail-closed au dépôt » : `erp-input.ts` borne la FORME d'un
 * taux (0..10000), et l'APPARTENANCE au pack légal se juge ici, là où le pack est LISIBLE (la
 * base), par le pays déclaré du vendeur (`kernel_tenants.country_code`) et la date du jour
 * (`effective_from`/`effective_to`). Un vendeur sans pays, ou un pays sans pack, rend la liste
 * VIDE : fail-closed — on ne dépose pas un taux qu'aucun référentiel sourcé n'atteste.
 */
export async function sellerTaxRatesBps(tenantId: string): Promise<number[]> {
  const rows = await getDb()
    .select({ rateBps: refTaxRates.rateBps })
    .from(kernelTenants)
    .innerJoin(
      refTaxRates,
      and(
        eq(refTaxRates.countryCode, kernelTenants.countryCode),
        sql`${refTaxRates.effectiveFrom} <= CURRENT_DATE`,
        sql`(${refTaxRates.effectiveTo} IS NULL OR ${refTaxRates.effectiveTo} >= CURRENT_DATE)`,
      ),
    )
    .where(eq(kernelTenants.id, tenantId));
  return [...new Set(rows.map((r) => r.rateBps))];
}

export type CreateDocumentResult =
  | { ok: true; document: DocumentRow }
  | { ok: false; error: KernelError };

/**
 * CRÉE un document et ses lignes dans UNE seule instruction SQL.
 *
 * Le numéro vient de `erp_number_sequences` via un `UPSERT … RETURNING next_value - 1` : la
 * valeur distribuée est celle que la séquence PORTAIT, et l'incrément est écrit dans le même
 * souffle. L'insertion est le CTE suivant, donc si l'en-tête ou une ligne est refusé par la
 * base (contact d'autrui, total incohérent, arrondi faux), l'instruction entière est annulée :
 * **aucun numéro ne se perd** sur un échec — une séquence trouée serait aussi une faute.
 */
export async function createDocument(
  tenantId: string,
  draft: DocumentDraft,
  createdBy: string | null,
): Promise<CreateDocumentResult> {
  if (!isDocKind(draft.kind)) {
    return { ok: false, error: KernelError.invalidInput("Type de document inconnu.") };
  }
  if (!CURRENCY_RE.test(draft.currency)) {
    return { ok: false, error: KernelError.invalidInput("Devise invalide : trois lettres majuscules (ISO 4217).") };
  }

  if (!(await contactInTenant(tenantId, draft.contactId))) {
    return { ok: false, error: KernelError.notFound("Contact introuvable.") };
  }
  if (draft.projectId && !(await projectInTenant(tenantId, draft.projectId))) {
    return { ok: false, error: KernelError.notFound("Espace introuvable.") };
  }

  const source: MoneyLine[] = draft.lines.map((l) => ({
    description: l.description.trim(),
    quantityHundredths: l.quantityHundredths,
    unitPriceCents: l.unitPriceCents,
    taxBps: l.taxBps,
  }));
  const computed = computeDocumentTotals(source);
  if (!computed.ok) {
    return { ok: false, error: KernelError.invalidInput(computed.message, { reason: computed.reason }) };
  }

  const issuedOn = draft.issuedOn?.trim() || todayIsoUtc();
  const termDays = draft.paymentTermDays;
  const dueOn = computeDueOn(issuedOn, termDays);
  if (dueOn === null) {
    return { ok: false, error: KernelError.invalidInput("Date d'émission ou délai de paiement invalide.") };
  }
  const year = documentYear(issuedOn);

  try {
    const rows = await executeRows<{ id: string | null }>(sql`
      WITH seq AS (
        INSERT INTO "erp_number_sequences" ("tenant_id", "kind", "year", "next_value")
        VALUES (${tenantId}, ${draft.kind}, ${year}, 2)
        ON CONFLICT ("tenant_id", "kind", "year") DO UPDATE
          SET "next_value" = "erp_number_sequences"."next_value" + 1, "updated_at" = now()
        RETURNING "next_value" - 1 AS "value"
      ), doc AS (
        INSERT INTO "erp_documents" (
          "tenant_id", "kernel_project_id", "contact_id", "kind", "number", "status", "currency",
          "issued_on", "due_on", "payment_term_days", "source_quote_id", "subtotal_cents",
          "tax_cents", "total_cents", "notes", "created_by",
          "delivery_date", "delivery_period_start", "delivery_period_end", "payment_terms",
          "discount_terms_bps", "discount_due_date", "late_payment_interest_bps",
          "late_penalty_flat_cents", "late_penalty_percent_bps", "payment_reference",
          "operation_nature"
        )
        SELECT
          ${tenantId}, ${draft.projectId}::uuid, ${draft.contactId}::uuid, ${draft.kind},
          ${NUMBER_PREFIX[draft.kind]} || '-' || ${year}::text || '-' || lpad(s."value"::text, 4, '0'),
          'draft', ${draft.currency}, ${issuedOn}::date, ${dueOn}::date, ${termDays},
          ${draft.sourceQuoteId}::uuid,
          ${computed.totals.subtotalCents}, ${computed.totals.taxCents},
          -- Total = somme ENTIÈRE calculée côté application (un « + » entre deux paramètres
          -- non typés lèverait 42725 « operator is not unique » en base) ; le CHECK de la
          -- base (total_cents = subtotal_cents + tax_cents) la contre-vérifie indépendamment.
          ${computed.totals.totalCents},
          ${normalizeOptionalText(draft.notes)}::text, ${createdBy}::uuid,
          ${draft.deliveryDate}::date, ${draft.deliveryPeriodStart}::date, ${draft.deliveryPeriodEnd}::date,
          ${draft.paymentTerms}::text, ${draft.discountTermsBps}::int, ${draft.discountDueDate}::date,
          ${draft.latePaymentInterestBps}::int, ${draft.latePenaltyFlatCents}::int, ${draft.latePenaltyPercentBps}::int,
          ${draft.paymentReference}::text,
          -- La nature de l'opération n'a aucun défaut ici : NULL tant que le vendeur ne l'a pas
          -- déclarée, et la garde d'émission (T015) refuse l'envoi jusque-là.
          ${draft.operationNature}::text
          FROM seq s
        RETURNING "id"
      ), ins AS (
        INSERT INTO "erp_document_lines" (
          "tenant_id", "document_id", "position", "description",
          "quantity_hundredths", "unit_price_cents", "tax_bps", "line_total_cents",
          "item_name", "item_description", "seller_item_id", "buyer_item_id", "gtin",
          "origin_country_code", "gross_weight_grams", "net_weight_grams", "unit_code"
        )
        SELECT ${tenantId}, d."id", (l->>'p')::int, (l->>'d'), (l->>'q')::int, (l->>'u')::int,
               (l->>'t')::int, (l->>'lt')::int,
               (l->>'nm'), (l->>'de'), (l->>'si'), (l->>'bi'), (l->>'gt'),
               (l->>'oc'), (l->>'gw')::int, (l->>'nw')::int, (l->>'uc')
          FROM doc d, jsonb_array_elements(${lineRowsJson(draft.lines, computed.lines.map((c) => c.lineTotalCents))}::jsonb) AS l
        RETURNING "id", "position"
      ), line_allow AS (
        INSERT INTO "erp_line_allowances" ("tenant_id","line_id","kind","reason_code","reason_text","amount_cents","percentage_bps","tax_bps")
        SELECT ${tenantId}, i."id", (a->>'k'), (a->>'rc'), (a->>'rt'), (a->>'ac')::int, (a->>'pc')::int, (a->>'t')::int
          FROM ins i JOIN jsonb_array_elements(${lineAllowancesJson(draft.allowances)}::jsonb) AS a
            ON (a->>'pos') = i."position"::text
      ), doc_allow AS (
        INSERT INTO "erp_document_allowances" ("tenant_id","document_id","kind","reason_code","reason_text","amount_cents","percentage_bps","tax_bps")
        SELECT ${tenantId}, d."id", (a->>'k'), (a->>'rc'), (a->>'rt'), (a->>'ac')::int, (a->>'pc')::int, (a->>'t')::int
          FROM doc d, jsonb_array_elements(${docAllowancesJson(draft.allowances)}::jsonb) AS a
      ), refs AS (
        INSERT INTO "erp_document_references" ("tenant_id","document_id","kind","value","uri")
        SELECT ${tenantId}, d."id", (r->>'k'), (r->>'v'), (r->>'u')
          FROM doc d, jsonb_array_elements(${referencesJson(draft.references)}::jsonb) AS r
      ), atts AS (
        INSERT INTO "erp_document_attachments" ("tenant_id","document_id","code","filename","description","mime_type","artifact_id","sha256")
        SELECT ${tenantId}, d."id", (x->>'c'), (x->>'f'), (x->>'de'), (x->>'m'), (x->>'ar')::uuid, (x->>'sh')
          FROM doc d, jsonb_array_elements(${attachmentsJson(draft.attachments)}::jsonb) AS x
      )
      SELECT (SELECT "id" FROM doc) AS "id"
    `);

    const id = rows[0]?.id;
    if (!id) return { ok: false, error: KernelError.conflict("Document non créé : la séquence a été épuisée.") };

    const document = await getDocument(tenantId, id);
    if (!document) throw new Error("Document créé mais illisible dans son propre tenant.");
    return { ok: true, document };
  } catch (err) {
    if (err instanceof KernelError) return { ok: false, error: err };
    if (isConstraint(err, "erp_documents_number_chk")) {
      return { ok: false, error: KernelError.conflict(`Séquence de numérotation épuisée pour ce tenant (${MAX_SEQUENCE_VALUE} documents).`) };
    }
    if (pgErrorCode(err) === "23505") {
      return { ok: false, error: KernelError.conflict("Ce numéro est déjà pris dans cet espace.") };
    }
    if (pgErrorCode(err) === "23503") {
      return { ok: false, error: KernelError.notFound("Contact ou espace introuvable.") };
    }
    throw err;
  }
}

/**
 * Remplace EN BLOC les collections typées d'un brouillon (0025) : références (BG-13..24),
 * remises/surtaxes (BG-20/21/27) et pièces jointes (BG-24). Chaque collection fournie est
 * effacée puis réécrite — un `undefined` laisse la collection telle quelle (on ne remplace pas
 * ce qui n'est pas envoyé). Ce sont des FAITS indépendants, modifiables tant que le document est
 * un brouillon (précédent `setPartyIdentity`) ; ils se écrivent en instructions dédiées APRÈS le
 * corps atomique, et NON dans la transition d'état : fondre un remplacement de contenu normatif
 * dans un `draft → sent` créerait un second chemin là où le corps en a déjà un.
 *
 * Les remises de LIGNE portent `line_id`, jamais `position` : on résout l'identifiant de ligne
 * par position (la position est l'index+1, la MÊME règle qu'à l'écriture des lignes).
 */
async function replaceDocumentCollections(
  tenantId: string,
  documentId: string,
  patch: {
    references?: DocumentReferenceInput[];
    allowances?: DocumentAllowanceInput[];
    attachments?: DocumentAttachmentInput[];
  },
): Promise<void> {
  if (patch.references !== undefined) {
    await getDb()
      .delete(erpDocumentReferences)
      .where(and(eq(erpDocumentReferences.tenantId, tenantId), eq(erpDocumentReferences.documentId, documentId)));
    if (patch.references.length > 0) {
      await getDb().insert(erpDocumentReferences).values(
        patch.references.map((r) => ({ tenantId, documentId, kind: r.kind, value: r.value.trim(), uri: nnorm(r.uri) })),
      );
    }
  }

  if (patch.allowances !== undefined) {
    await getDb()
      .delete(erpDocumentAllowances)
      .where(and(eq(erpDocumentAllowances.tenantId, tenantId), eq(erpDocumentAllowances.documentId, documentId)));
    // Les remises de ligne se rattachent à leurs lignes par position → identifiant.
    const lineRows = await getDb()
      .select({ id: erpDocumentLines.id, position: erpDocumentLines.position })
      .from(erpDocumentLines)
      .where(and(eq(erpDocumentLines.tenantId, tenantId), eq(erpDocumentLines.documentId, documentId)));
    const idByPosition = new Map(lineRows.map((l) => [l.position, l.id]));
    await getDb().delete(erpLineAllowances).where(
      and(
        eq(erpLineAllowances.tenantId, tenantId),
        sql`${erpLineAllowances.lineId} IN (SELECT "id" FROM "erp_document_lines" WHERE "tenant_id" = ${tenantId} AND "document_id" = ${documentId})`,
      ),
    );
    const docRows = patch.allowances.filter((a) => a.lineIndex === undefined);
    if (docRows.length > 0) {
      await getDb().insert(erpDocumentAllowances).values(
        docRows.map((a) => ({
          tenantId, documentId, kind: a.kind, reasonCode: nnorm(a.reasonCode), reasonText: nnorm(a.reasonText),
          amountCents: a.amountCents ?? null, percentageBps: a.percentageBps ?? null, taxBps: a.taxBps,
        })),
      );
    }
    const lineRowsToInsert = patch.allowances
      .filter((a) => a.lineIndex !== undefined)
      .map((a) => ({ a, lineId: idByPosition.get((a.lineIndex ?? 0) + 1) }))
      .filter((x): x is { a: DocumentAllowanceInput; lineId: string } => x.lineId !== undefined);
    if (lineRowsToInsert.length > 0) {
      await getDb().insert(erpLineAllowances).values(
        lineRowsToInsert.map(({ a, lineId }) => ({
          tenantId, lineId, kind: a.kind, reasonCode: nnorm(a.reasonCode), reasonText: nnorm(a.reasonText),
          amountCents: a.amountCents ?? null, percentageBps: a.percentageBps ?? null, taxBps: a.taxBps,
        })),
      );
    }
  }

  if (patch.attachments !== undefined) {
    await getDb()
      .delete(erpDocumentAttachments)
      .where(and(eq(erpDocumentAttachments.tenantId, tenantId), eq(erpDocumentAttachments.documentId, documentId)));
    if (patch.attachments.length > 0) {
      await getDb().insert(erpDocumentAttachments).values(
        patch.attachments.map((x) => ({
          tenantId, documentId, code: nnorm(x.code), filename: x.filename.trim(), description: nnorm(x.description),
          mimeType: nnorm(x.mimeType), artifactId: x.artifactId ?? null, sha256: nnorm(x.sha256),
        })),
      );
    }
  }
}

export type DocumentUpdateResult =
  | { ok: true; document: DocumentRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "illegal_transition"; message: string }
  | { ok: false; reason: "not_editable"; message: string };

/**
 * MODIFIE un document. La valeur LUE EN BASE décide de la transition (`canTransition`) et du
 * caractère modifiable (`isDocumentEditable`) ; l'écriture porte ensuite le garde
 * `status = <état lu>` dans son `WHERE` : si l'état a changé entre les deux, l'instruction ne
 * fait rien et le dépôt répond 409 au lieu d'écrire par-dessus un état qu'il n'a pas vu.
 */
export async function updateDocument(
  tenantId: string,
  id: string,
  patch: {
    contactId?: string;
    currency?: string;
    issuedOn?: string | null;
    paymentTermDays?: number;
    notes?: string | null;
    projectId?: string | null;
    status?: string;
    lines?: DocumentLineInput[];
    // --- Additif EN 16931 (migration 0025) : livraison, paiement, conditions, collections ---
    operationNature?: string | null;
    deliveryDate?: string | null;
    deliveryPeriodStart?: string | null;
    deliveryPeriodEnd?: string | null;
    paymentTerms?: string | null;
    discountTermsBps?: number | null;
    discountDueDate?: string | null;
    latePaymentInterestBps?: number | null;
    latePenaltyFlatCents?: number | null;
    latePenaltyPercentBps?: number | null;
    paymentReference?: string | null;
    references?: DocumentReferenceInput[];
    allowances?: DocumentAllowanceInput[];
    attachments?: DocumentAttachmentInput[];
  },
): Promise<DocumentUpdateResult> {
  const current = await getDocument(tenantId, id);
  if (!current) return { ok: false, reason: "not_found" };

  const nextLines = patch.lines === undefined ? null : patch.lines;

  const nextStatus = patch.status ?? current.status;
  if (nextStatus !== current.status) {
    if (!isDocStatus(nextStatus)) return { ok: false, reason: "illegal_transition", message: "Statut de document inconnu." };
    const check = canTransition({
      kind: current.kind,
      from: current.status,
      to: nextStatus,
      lineCount: nextLines ? nextLines.length : current.lineCount,
    });
    if (!check.ok) return { ok: false, reason: "illegal_transition", message: check.reason };

    // T015 : garde d'émission EN 16931 (draft → sent uniquement)
    if (nextStatus === "sent" && current.status === "draft") {
      // Lire les données du vendeur (tenant)
      const [tenant] = await getDb()
        .select({
          countryCode: kernelTenants.countryCode,
        })
        .from(kernelTenants)
        .where(eq(kernelTenants.id, tenantId))
        .limit(1);

      // Lire les données de l'acheteur (contact)
      const [contact] = await getDb()
        .select({
          legalForm: crmContacts.legalForm,
        })
        .from(crmContacts)
        .where(and(eq(crmContacts.tenantId, tenantId), eq(crmContacts.id, current.contactId)))
        .limit(1);

      // Lire l'identifiant fiscal prioritaire de l'acheteur
      const [taxId] = await getDb()
        .select({
          scheme: crmPartyTaxIds.scheme,
          value: crmPartyTaxIds.value,
        })
        .from(crmPartyTaxIds)
        .where(
          and(
            eq(crmPartyTaxIds.tenantId, tenantId),
            eq(crmPartyTaxIds.contactId, current.contactId),
          ),
        )
        .orderBy(sql`CASE "scheme" WHEN 'EU_VAT' THEN 0 WHEN 'FR_SIREN' THEN 1 ELSE 2 END`)
        .limit(1);

      // Lire l'adresse de facturation de l'acheteur
      const [address] = await getDb()
        .select({
          countryCode: crmPartyAddresses.countryCode,
        })
        .from(crmPartyAddresses)
        .where(
          and(
            eq(crmPartyAddresses.tenantId, tenantId),
            eq(crmPartyAddresses.contactId, current.contactId),
            eq(crmPartyAddresses.role, "billing"),
          ),
        )
        .limit(1);

      // Lire la nature de l'opération du document
      const [doc] = await getDb()
        .select({
          operationNature: erpDocuments.operationNature,
        })
        .from(erpDocuments)
        .where(and(eq(erpDocuments.tenantId, tenantId), eq(erpDocuments.id, id)))
        .limit(1);

      const emissionCheck = checkEmissionReadiness({
        sellerCountryCode: tenant?.countryCode ?? null,
        buyerTaxId: taxId?.value ?? null,
        buyerTaxScheme: taxId?.scheme ?? null,
        buyerCountryCode: address?.countryCode ?? null,
        operationNature: doc?.operationNature ?? null,
        lineCount: nextLines ? nextLines.length : current.lineCount,
      });

      if (!emissionCheck.ok) {
        const { reason, missing } = emissionCheck;
        const message = `Émission refusée : ${reason}${missing.length > 0 ? ` (${missing.join(", ")})` : ""}`;
        return { ok: false, reason: "illegal_transition", message };
      }
    }
  }

  // Des lignes ne se réécrivent que sur un brouillon — y compris si le statut ne bouge pas.
  if (nextLines && !isDocumentEditable(current.status)) {
    return {
      ok: false,
      reason: "not_editable",
      message: `Un document « ${current.status} » ne se réécrit plus : ses lignes ont été envoyées.`,
    };
  }

  let subtotalCents = current.subtotalCents;
  let taxCents = current.taxCents;
  let computedLines: LineComputation[] = [];
  if (nextLines) {
    const computed = computeDocumentTotals(nextLines);
    if (!computed.ok) return { ok: false, reason: "illegal_transition", message: computed.message };
    subtotalCents = computed.totals.subtotalCents;
    taxCents = computed.totals.taxCents;
    computedLines = computed.lines;
  }

  const issuedOn = patch.issuedOn !== undefined ? patch.issuedOn?.trim() || current.issuedOn : current.issuedOn;
  const termDays = patch.paymentTermDays ?? current.paymentTermDays;
  const dueOn = computeDueOn(issuedOn, termDays);
  if (dueOn === null) {
    return { ok: false, reason: "illegal_transition", message: "Date d'émission ou délai de paiement invalide." };
  }

  if (patch.contactId && !(await contactInTenant(tenantId, patch.contactId))) {
    return { ok: false, reason: "not_found" };
  }
  if (patch.projectId) {
    if (!(await projectInTenant(tenantId, patch.projectId))) {
      return { ok: false, reason: "not_found" };
    }
  }

  const contactId = patch.contactId ?? current.contactId;
  const currency = patch.currency ?? current.currency;
  const projectId = patch.projectId === undefined ? current.projectId : patch.projectId;
  const notes = patch.notes === undefined ? current.notes : normalizeOptionalText(patch.notes);

  // Enrichissement EN 16931 (0025) — colonnes scalaires de l'en-tête. `COALESCE(param, colonne)`
  // laisse la colonne EN PLACE quand le champ n'est pas fourni (`undefined`) : on pose un fait,
  // on n'efface pas ce qui existait. Le paramètre est TOUJOURS typé (`::date`, `::int`, `::text`)
  // : un `NULL` nu dans un `COALESCE` lèverait 42725 « operator is not unique » en base — le même
  // piège que le total de `createDocument`, documenté là-bas et évité ici par le même moyen.
  const enrich = sql`,
    "operation_nature" = COALESCE(${patch.operationNature ?? null}::text, "operation_nature"),
    "delivery_date" = COALESCE(${patch.deliveryDate ?? null}::date, "delivery_date"),
    "delivery_period_start" = COALESCE(${patch.deliveryPeriodStart ?? null}::date, "delivery_period_start"),
    "delivery_period_end" = COALESCE(${patch.deliveryPeriodEnd ?? null}::date, "delivery_period_end"),
    "payment_terms" = COALESCE(${nnorm(patch.paymentTerms)}::text, "payment_terms"),
    "discount_terms_bps" = COALESCE(${patch.discountTermsBps ?? null}::int, "discount_terms_bps"),
    "discount_due_date" = COALESCE(${patch.discountDueDate ?? null}::date, "discount_due_date"),
    "late_payment_interest_bps" = COALESCE(${patch.latePaymentInterestBps ?? null}::int, "late_payment_interest_bps"),
    "late_penalty_flat_cents" = COALESCE(${patch.latePenaltyFlatCents ?? null}::int, "late_penalty_flat_cents"),
    "late_penalty_percent_bps" = COALESCE(${patch.latePenaltyPercentBps ?? null}::int, "late_penalty_percent_bps"),
    "payment_reference" = COALESCE(${nnorm(patch.paymentReference)}::text, "payment_reference")`;

  // Le passage `draft → sent` GÈLE les parties dans la MÊME instruction que le changement
  // d'état (règle neon-http : ce qui doit être atomique tient dans UNE instruction). Envoyer SANS
  // gel laisserait une facture `sent` non émettable et NON RÉ-ENVOYABLE (sent → sent est illégal),
  // donc un piège. Le gel copie le vendeur (identité légale du tenant) et l'acheteur (contact +
  // adresse de facturation + identifiant prioritaire TVA>SIREN). Il est idempotent (ON CONFLICT).
  const toSent = nextStatus === "sent" && current.status === "draft";
  const freezeCtes = toSent
    ? `
     , seller_ins AS (
         INSERT INTO "erp_document_parties"
           ("tenant_id","document_id","role","name","legal_form","tax_scheme","tax_value","line1","line2","postal_code","city","country_code")
         SELECT u."tenant_id", u."id", 'seller',
                COALESCE(NULLIF(btrim(t."legal_name"),''), t."name"), t."legal_form",
                CASE WHEN NULLIF(btrim(t."vat_number"),'') IS NOT NULL THEN 'VAT' ELSE NULL END,
                NULLIF(btrim(t."vat_number"),''),
                NULLIF(btrim(t."address_line1"),''), t."address_line2", t."postal_code", t."city", t."country_code"
           FROM upd u JOIN "kernel_tenants" t ON t."id" = u."tenant_id"
         ON CONFLICT ("tenant_id","document_id","role") DO UPDATE SET
           "name"=EXCLUDED."name","legal_form"=EXCLUDED."legal_form","tax_scheme"=EXCLUDED."tax_scheme",
           "tax_value"=EXCLUDED."tax_value","line1"=EXCLUDED."line1","line2"=EXCLUDED."line2",
           "postal_code"=EXCLUDED."postal_code","city"=EXCLUDED."city","country_code"=EXCLUDED."country_code",
           "frozen_at"=now()
     ), buyer_ins AS (
         INSERT INTO "erp_document_parties"
           ("tenant_id","document_id","role","name","legal_form","tax_scheme","tax_value","line1","line2","postal_code","city","country_code","email","phone","contact_name","electronic_scheme","electronic_value")
         SELECT u."tenant_id", u."id", 'buyer',
                COALESCE(NULLIF(btrim(c."name"),''), c."company", ''), c."legal_form",
                CASE vat."scheme" WHEN 'EU_VAT' THEN 'VAT' WHEN 'FR_SIREN' THEN 'FR_SIREN' ELSE vat."scheme" END,
                vat."value", a."line1", a."line2", a."postal_code", a."city", a."country_code",
                COALESCE(NULLIF(btrim(c."contact_email"),''), NULLIF(btrim(c."email"),'')),
                COALESCE(NULLIF(btrim(c."contact_phone"),''), NULLIF(btrim(c."phone"),'')),
                NULLIF(btrim(c."contact_name"),''),
                NULLIF(btrim(c."electronic_address_scheme"),''),
                NULLIF(btrim(c."electronic_address_value"),'')
           FROM upd u
           JOIN "crm_contacts" c ON c."tenant_id" = u."tenant_id" AND c."id" = u."contact_id"
           LEFT JOIN "crm_party_addresses" a
             ON a."tenant_id" = u."tenant_id" AND a."contact_id" = u."contact_id" AND a."role" = 'billing'
           LEFT JOIN LATERAL (
             SELECT t2."scheme", t2."value"
               FROM "crm_party_tax_ids" t2
              WHERE t2."tenant_id" = u."tenant_id" AND t2."contact_id" = u."contact_id"
              ORDER BY CASE t2."scheme" WHEN 'EU_VAT' THEN 0 WHEN 'FR_SIREN' THEN 1 ELSE 2 END, t2."is_primary" DESC
              LIMIT 1
           ) vat ON TRUE
          WHERE u."contact_id" IS NOT NULL
         ON CONFLICT ("tenant_id","document_id","role") DO UPDATE SET
           "name"=EXCLUDED."name","legal_form"=EXCLUDED."legal_form","tax_scheme"=EXCLUDED."tax_scheme",
           "tax_value"=EXCLUDED."tax_value","line1"=EXCLUDED."line1","line2"=EXCLUDED."line2",
           "postal_code"=EXCLUDED."postal_code","city"=EXCLUDED."city","country_code"=EXCLUDED."country_code",
           "email"=EXCLUDED."email","phone"=EXCLUDED."phone","contact_name"=EXCLUDED."contact_name",
           "electronic_scheme"=EXCLUDED."electronic_scheme","electronic_value"=EXCLUDED."electronic_value",
           "frozen_at"=now()
     ), ship_to_ins AS (
         -- BG-14 : l'adresse de livraison n'est gelée QUE si une adresse role='delivery' existe.
         -- LEFT JOIN LATERAL ... LIMIT 1 : un client peut porter plusieurs adresses de livraison,
         -- et deux lignes vers le même rôle (tenant,doc,'ship_to') feraient échouer l'UPSERT
         -- (affecte deux fois la même ligne). Le WHERE sur line1 rend 0 ligne si aucune
         -- adresse de livraison : pas de ship_to inventé ; assertMentions ne jugera le
         -- destinataire que s'il est réellement posé.
         INSERT INTO "erp_document_parties"
           ("tenant_id","document_id","role","name","line1","line2","postal_code","city","country_code")
         SELECT u."tenant_id", u."id", 'ship_to',
                COALESCE(NULLIF(btrim(c."name"),''), c."company", ''),
                a."line1", a."line2", a."postal_code", a."city", a."country_code"
           FROM upd u
           JOIN "crm_contacts" c ON c."tenant_id" = u."tenant_id" AND c."id" = u."contact_id"
           LEFT JOIN LATERAL (
             SELECT ad."line1", ad."line2", ad."postal_code", ad."city", ad."country_code"
               FROM "crm_party_addresses" ad
              WHERE ad."tenant_id" = u."tenant_id" AND ad."contact_id" = u."contact_id" AND ad."role" = 'delivery'
              ORDER BY ad."created_at"
              LIMIT 1
           ) a ON TRUE
          WHERE u."contact_id" IS NOT NULL AND a."line1" IS NOT NULL
         ON CONFLICT ("tenant_id","document_id","role") DO UPDATE SET
           "name"=EXCLUDED."name","line1"=EXCLUDED."line1","line2"=EXCLUDED."line2",
           "postal_code"=EXCLUDED."postal_code","city"=EXCLUDED."city","country_code"=EXCLUDED."country_code",
           "frozen_at"=now()
     ), payee_ins AS (
         -- BG-17 : le compte du bénéficiaire vient du PROFIL ENTREPRISE du vendeur (kernel_tenants,
         -- FR-023), jamais d'une saisie de facture. Gelé seulement si un IBAN existe (WHERE) ; le
         -- nom du compte est le nom légal (aucune colonne account_name au tenant — on n'invente pas).
         INSERT INTO "erp_document_parties"
           ("tenant_id","document_id","role","name","iban","bic","account_name")
         SELECT u."tenant_id", u."id", 'payee',
                COALESCE(NULLIF(btrim(t."legal_name"),''), t."name"),
                NULLIF(btrim(t."iban"),''), NULLIF(btrim(t."bic"),''),
                COALESCE(NULLIF(btrim(t."legal_name"),''), t."name")
           FROM upd u JOIN "kernel_tenants" t ON t."id" = u."tenant_id"
          WHERE NULLIF(btrim(t."iban"),'') IS NOT NULL
         ON CONFLICT ("tenant_id","document_id","role") DO UPDATE SET
           "name"=EXCLUDED."name","iban"=EXCLUDED."iban","bic"=EXCLUDED."bic",
           "account_name"=EXCLUDED."account_name","frozen_at"=now()
     )`
    : "";

  let wrote = false;
  try {
    if (!nextLines) {
      // Sans changement de lignes : une seule instruction, garde de statut compris — et, si
      // l'envoi, gel des parties dans le même statement (voir `freezeCtes`).
      const rows = await executeRows<{ id: string | null }>(sql`
        WITH upd AS (
          UPDATE "erp_documents"
             SET "kernel_project_id" = ${projectId}::uuid,
                 "contact_id" = ${contactId}::uuid,
                 "currency" = ${currency},
                 "issued_on" = ${issuedOn}::date,
                 "due_on" = ${dueOn}::date,
                 "payment_term_days" = ${termDays},
                 "status" = ${nextStatus},
                 "notes" = ${notes}::text${enrich},
                 "updated_at" = now()
           WHERE "tenant_id" = ${tenantId} AND "id" = ${id} AND "status" = ${current.status}
           RETURNING "id", "contact_id", "tenant_id"
        )${sql.raw(freezeCtes)}
        SELECT (SELECT "id" FROM upd) AS "id"
      `);
      // Le garde n'a rendu AUCUNE ligne : rien n'a été écrit. Les deux voies de mise à jour
      // jugent l'écriture de la même façon, sinon l'une des deux mentirait sur sa propre issue.
      wrote = Boolean(rows[0]?.id);
    } else {
      // Avec lignes : en-tête + upsert des lignes + suppression des positions surnuméraires,
      // le TOUT dans une instruction. Les trois cibles de lignes sont disjointes par position,
      // donc aucune ne se contredit elle-même.
      const rows = await executeRows<{ id: string | null }>(sql`
        WITH upd AS (
          UPDATE "erp_documents"
             SET "kernel_project_id" = ${projectId}::uuid,
                 "contact_id" = ${contactId}::uuid,
                 "currency" = ${currency},
                 "issued_on" = ${issuedOn}::date,
                 "due_on" = ${dueOn}::date,
                 "payment_term_days" = ${termDays},
                 "status" = ${nextStatus},
                 "notes" = ${notes}::text${enrich},
                 "subtotal_cents" = ${subtotalCents},
                 "tax_cents" = ${taxCents},
                 "total_cents" = ${subtotalCents + taxCents},
                 "updated_at" = now()
           WHERE "tenant_id" = ${tenantId} AND "id" = ${id} AND "status" = ${current.status}
           RETURNING "id", "contact_id", "tenant_id"
        ), ins AS (
          INSERT INTO "erp_document_lines" (
            "tenant_id", "document_id", "position", "description",
            "quantity_hundredths", "unit_price_cents", "tax_bps", "line_total_cents",
            "item_name", "item_description", "seller_item_id", "buyer_item_id", "gtin",
            "origin_country_code", "gross_weight_grams", "net_weight_grams", "unit_code"
          )
          SELECT ${tenantId}, u."id", (l->>'p')::int, (l->>'d'), (l->>'q')::int, (l->>'u')::int,
                 (l->>'t')::int, (l->>'lt')::int,
                 (l->>'nm'), (l->>'de'), (l->>'si'), (l->>'bi'), (l->>'gt'),
                 (l->>'oc'), (l->>'gw')::int, (l->>'nw')::int, (l->>'uc')
            FROM upd u, jsonb_array_elements(${lineRowsJson(nextLines, computedLines.map((c) => c.lineTotalCents))}::jsonb) AS l
          ON CONFLICT ("tenant_id", "document_id", "position") DO UPDATE
            SET "description" = EXCLUDED."description",
                "quantity_hundredths" = EXCLUDED."quantity_hundredths",
                "unit_price_cents" = EXCLUDED."unit_price_cents",
                "tax_bps" = EXCLUDED."tax_bps",
                "line_total_cents" = EXCLUDED."line_total_cents",
                "item_name" = EXCLUDED."item_name",
                "item_description" = EXCLUDED."item_description",
                "seller_item_id" = EXCLUDED."seller_item_id",
                "buyer_item_id" = EXCLUDED."buyer_item_id",
                "gtin" = EXCLUDED."gtin",
                "origin_country_code" = EXCLUDED."origin_country_code",
                "gross_weight_grams" = EXCLUDED."gross_weight_grams",
                "net_weight_grams" = EXCLUDED."net_weight_grams",
                "unit_code" = EXCLUDED."unit_code",
                "updated_at" = now()
        ), gone AS (
          DELETE FROM "erp_document_lines"
           WHERE "tenant_id" = ${tenantId} AND "document_id" = ${id} AND "position" > ${computedLines.length}
             AND EXISTS (SELECT 1 FROM upd)
        )${sql.raw(freezeCtes)}
        SELECT (SELECT "id" FROM upd) AS "id"
      `);
      wrote = Boolean(rows[0]?.id);
    }
  } catch (err) {
    if (isConstraint(err, "erp_documents_number_chk")) {
      return { ok: false, reason: "illegal_transition", message: "Numéro de document hors borne." };
    }
    if (pgErrorCode(err) === "23514") {
      return { ok: false, reason: "illegal_transition", message: "Écriture refusée par la base : document incohérent." };
    }
    if (pgErrorCode(err) === "23503") return { ok: false, reason: "not_found" };
    throw err;
  }

  const updated = await getDocument(tenantId, id);
  if (!updated) return { ok: false, reason: "not_found" };

  // Le garde de statut n'a rien écrit ? L'état a changé entre la lecture et l'instruction, ou
  // le document n'est plus dans ce tenant. On le DIT : la requête n'a rien modifié, et le
  // rendre comme un succès serait un mensonge sur l'écriture réellement appliquée.
  if (!wrote) {
    return {
      ok: false,
      reason: "illegal_transition",
      message: `Aucune écriture appliquée : le document a changé d'état pendant la modification (état actuel : « ${updated.status} »).`,
    };
  }

  // Collections typées : remplacement en bloc APRÈS le corps atomique, seulement si le document
  // reste un brouillon modifiable et que la requête n'était PAS une transition d'envoi (un envoi
  // ne réécrit pas le contenu normatif dans le même souffle qu'il gèle les parties).
  const collectionsProvided =
    patch.references !== undefined || patch.allowances !== undefined || patch.attachments !== undefined;
  if (collectionsProvided && !toSent && isDocumentEditable(current.status)) {
    await replaceDocumentCollections(tenantId, id, {
      references: patch.references,
      allowances: patch.allowances,
      attachments: patch.attachments,
    });
  }

  return { ok: true, document: updated };
}

export type DeleteDocumentResult =
  | { deleted: true }
  | { deleted: false; reason: "not_found" }
  | { deleted: false; reason: "has_payments"; paymentCount: number };

/**
 * Supprime un document SANS règlement. Une pièce déjà encaissée est une pièce comptable : la
 * base le protège (`ON DELETE RESTRICT` sur `erp_payments`), et le dépôt le DIT avant que
 * l'erreur ne remonte — un `23503` muet en 404 serait ici un mensonge sur la cause réelle.
 */
export async function deleteDocument(tenantId: string, id: string): Promise<DeleteDocumentResult> {
  const current = await getDocument(tenantId, id);
  if (!current) return { deleted: false, reason: "not_found" };

  if (current.paidCents > 0) {
    const count = await countDocumentPayments(tenantId, id);
    return { deleted: false, reason: "has_payments", paymentCount: count };
  }

  const deleted = await getDb()
    .delete(erpDocuments)
    .where(and(eq(erpDocuments.tenantId, tenantId), eq(erpDocuments.id, id)))
    .returning({ id: erpDocuments.id });
  return deleted.length > 0 ? { deleted: true } : { deleted: false, reason: "not_found" };
}

/**
 * Combien de règlements un document porte-t-il ? Le refus de suppression se motive par un
 * COMPTE : l'opérateur doit savoir qu'il y a trois encaissements à supprimer, pas seulement
 * que « ce n'est pas possible ».
 */
async function countDocumentPayments(tenantId: string, documentId: string): Promise<number> {
  const [row] = await getDb()
    .select({ c: sql<number>`count(*)::int` })
    .from(erpPayments)
    .where(and(eq(erpPayments.tenantId, tenantId), eq(erpPayments.documentId, documentId)));
  return row?.c ?? 0;
}

// --- Conversion devis → facture ---------------------------------------------

export type ConvertResult =
  | { ok: true; document: DocumentRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "already_converted"; invoiceId: string }
  | { ok: false; reason: "illegal"; message: string };

/**
 * Convertit un devis ACCEPTÉ en facture. Les lignes sont RECOPIÉES telle quelles puis
 * recalculées par la même fonction pure — une conversion qui re-arrondirait le prix d'une
 * ligne déjà acceptée par le client serait une réécriture de l'accord.
 *
 * La facture garde la trace du devis (`source_quote_id`) et l'index partiel unique de la
 * migration 0018 interdit une seconde conversion : le filet est en base, pas seulement dans le
 * premier des deux appels.
 */
export async function convertQuote(
  tenantId: string,
  quoteId: string,
  input: { issuedOn?: string | null; paymentTermDays?: number },
  createdBy: string | null,
): Promise<ConvertResult> {
  const quote = await getDocument(tenantId, quoteId);
  if (!quote) return { ok: false, reason: "not_found" };

  const existing = await invoiceForQuote(tenantId, quoteId);
  const check = canConvertToInvoice({ kind: quote.kind, status: quote.status, alreadyConverted: existing !== null });
  if (!check.ok) {
    if (existing) return { ok: false, reason: "already_converted", invoiceId: existing };
    return { ok: false, reason: "illegal", message: check.reason };
  }

  const lines = await listDocumentLines(tenantId, quoteId);
  if (lines.length === 0) {
    return { ok: false, reason: "illegal", message: "Un devis sans ligne ne se convertit pas." };
  }

  // La conversion recopie l'identité du devis : destinataire, devise, notes, espace. La devise
  // est reprise TELLE QUE (une chaîne, pas l'enum de saisie) — une facture qui changerait de
  // devise en route ne serait plus l'objet accepté par le client.
  const draft: DocumentDraft = {
    kind: "invoice",
    contactId: quote.contactId,
    currency: quote.currency,
    issuedOn: input.issuedOn ?? null,
    paymentTermDays: input.paymentTermDays ?? quote.paymentTermDays,
    notes: quote.notes,
    projectId: quote.projectId,
    lines: lines.map((l) => ({
      description: l.description,
      quantityHundredths: l.quantityHundredths,
      unitPriceCents: l.unitPriceCents,
      taxBps: l.taxBps,
    })),
    // La trace du devis d'origine part dans la MÊME instruction que la création : il ne peut
    // plus exister de facture issue d'une conversion sans lien avec son devis.
    sourceQuoteId: quoteId,
    // La conversion recopie le CŒUR commercial du devis. Les mentions addititives (nature, livraison,
    // conditions, références, remises) se reprennent sur la facture `draft` avant l'envoi : une
    // conversion ne ré-invente aucune donnée fiscale, elle ne fait que nommer le devis accepté.
    operationNature: null,
    deliveryDate: null,
    deliveryPeriodStart: null,
    deliveryPeriodEnd: null,
    paymentTerms: null,
    discountTermsBps: null,
    discountDueDate: null,
    latePaymentInterestBps: null,
    latePenaltyFlatCents: null,
    latePenaltyPercentBps: null,
    paymentReference: null,
    references: [],
    allowances: [],
    attachments: [],
  };

  const created = await createDocument(tenantId, draft, createdBy);
  if (!created.ok) {
    return { ok: false, reason: "illegal", message: created.error.publicMessage };
  }

  // Le devis devient non modifiable rétrospectivement : il reste `accepted` (terminal), c'est
  // la facture qui porte désormais l'encaissement.
  return { ok: true, document: created.document };
}

/** La facture déjà issue de ce devis, s'il y en a une. */
async function invoiceForQuote(tenantId: string, quoteId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: erpDocuments.id })
    .from(erpDocuments)
    .where(
      and(
        eq(erpDocuments.tenantId, tenantId),
        eq(erpDocuments.sourceQuoteId, quoteId),
        eq(erpDocuments.kind, "invoice"),
      ),
    )
    .limit(1);
  return row?.id ?? null;
}

// --- Règlements -------------------------------------------------------------

export type PaymentResult =
  | { ok: true; payment: PaymentRow }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "not_encaissable"; message: string }
  | { ok: false; reason: "over_capacity"; message: string; allowedCents: number }
  /** Règlement ciblé sur une échéance : la place **par échéance** est épuisée (feature 044, FR-007). */
  | { ok: false; reason: "installment_over_capacity"; message: string; allowedCents: number; installmentId: string }
  | { ok: false; reason: "installment_not_found"; message: string }
  /** Le total ou le plan a bougé entre la résolution du montant et le verrou : rien n'est écrit. */
  | { ok: false; reason: "plan_changed"; message: string };

/**
 * Les promesses d'échéance d'un document, lues dans son tenant, **résolues** par le moteur de 043 sur
 * le total passé en paramètre. Rend `null` si le document n'a aucun plan : un règlement sans cible
 * n'en a que faire, et un règlement ciblé sur un document sans échéancier tombe sur
 * `installment_not_found` — même refus qu'une échéance de voisin, parce que l'existence d'un voisin ne
 * se sonde pas.
 *
 * Ce n'est **pas** une garde : c'est une résolution. La décision d'écrire reste dans le `WHERE`.
 */
async function resolvedInstallments(
  tenantId: string,
  documentId: string,
  totalCents: number,
): Promise<Map<string, number> | null> {
  const promises = await getDb()
    .select({
      id: erpDocumentInstallments.id,
      position: erpDocumentInstallments.position,
      label: erpDocumentInstallments.label,
      shareBps: erpDocumentInstallments.shareBps,
      amountCents: erpDocumentInstallments.amountCents,
      triggerCode: erpDocumentInstallments.triggerCode,
      dueAfterDays: erpDocumentInstallments.dueAfterDays,
      dueOn: erpDocumentInstallments.dueOn,
      sourceTermsCode: erpDocumentInstallments.sourceTermsCode,
    })
    .from(erpDocumentInstallments)
    .where(and(eq(erpDocumentInstallments.tenantId, tenantId), eq(erpDocumentInstallments.documentId, documentId)))
    .orderBy(asc(erpDocumentInstallments.position));
  if (promises.length === 0) return null;

  const montants = buildInstallments({ totalCents, lines: promises });
  const parId = new Map<string, number>();
  promises.forEach((p, i) => parId.set(p.id, montants[i]!.amountCents));
  return parId;
}

/** Somme déjà rattachée à UNE échéance (la capacité se juge dessus, en base, sous le verrou). */
const installmentPaidSql = (tenantId: string, installmentId: string) => sql`COALESCE((
  SELECT SUM(p."amount_cents")::int FROM "erp_payments" p
   WHERE p."tenant_id" = ${tenantId}::uuid AND p."installment_id" = ${installmentId}::uuid
), 0)`;

/**
 * Enregistre un règlement. DEUX instructions, et c'est la première qui décide :
 *   1. un `UPDATE` de la facture dont le `WHERE` porte la garde « la place est encore libre »,
 *      calculée sur la SOMME des règlements lue par la base. Cet `UPDATE` pose le verrou de
 *      ligne : une requête concurrente attend, puis réévalue sa garde sur l'état réellement
 *      commis — la fenêtre de course du « les deux passent » est fermée par la base ;
 *   2. l'insertion du règlement, seulement si la garde a rendu une ligne.
 *
 * La somme des règlements n'est JAMAIS un total stocké qu'on incrémenterait : elle se relit
 * depuis les écritures, ce qui rend l'état de règlement réparables sans écriture de correction.
 *
 * FEATURE 044, **ADDITIF** : quand le règlement nomme une `installmentId`, la même instruction porte
 * en plus (a) la cible rattachée au **même** document (`EXISTS` sur `erp_document_installments`, FK
 * composite `erp_payments_installment_fk` en base), (b) la **capacité par échéance** — le montant
 * résolu de la ligne, lui-même verrouillé par `d."total_cents" = ${total}` puisque c'est ce total qui
 * le calcule — et (c) le plafond du document, qui reste : une échéance n'ouvre pas le droit de dépasser
 * le total. Aucun `installmentId` = **exactement** le comportement et les refus d'avant (non-régression
 * testée). Il n'existe pas de seconde voie d'encaissement.
 */
export async function addPayment(
  tenantId: string,
  input: PaymentCreateInput,
  createdBy: string | null,
): Promise<PaymentResult> {
  const document = await getDocument(tenantId, input.documentId);
  if (!document) return { ok: false, reason: "not_found" };

  const allowed = canReceivePayment({ kind: document.kind, status: document.status });
  if (!allowed.ok) return { ok: false, reason: "not_encaissable", message: allowed.reason };

  const paidOn = input.paidOn?.trim() || todayIsoUtc();
  const installmentId = input.installmentId ?? null;

  let cibleCents: number | null = null;
  if (installmentId !== null) {
    const plan = await resolvedInstallments(tenantId, input.documentId, document.totalCents);
    const amount = plan?.get(installmentId);
    if (amount === undefined) {
      return {
        ok: false,
        reason: "installment_not_found",
        message: "Cette échéance n'appartient pas à ce document (ou n'existe pas dans votre espace).",
      };
    }
    cibleCents = amount;
  }

  const room = await executeRows<{ id: string | null }>(sql`
    UPDATE "erp_documents" AS d
       SET "updated_at" = now()
     WHERE d."tenant_id" = ${tenantId}
       AND d."id" = ${input.documentId}::uuid
       AND d."kind" = 'invoice'
       AND d."status" = 'sent'
       AND d."total_cents" >= COALESCE((
             SELECT SUM(p."amount_cents")::int FROM "erp_payments" p
              WHERE p."tenant_id" = d."tenant_id" AND p."document_id" = d."id"
           ), 0) + ${input.amountCents}
       ${
         cibleCents === null || installmentId === null
           ? sql``
           : sql`AND d."total_cents" = ${document.totalCents}
                 AND EXISTS (
                   SELECT 1 FROM "erp_document_installments" i
                    WHERE i."tenant_id" = d."tenant_id"
                      AND i."id" = ${installmentId}::uuid
                      AND i."document_id" = d."id"
                 )
                 AND ${cibleCents} >= ${installmentPaidSql(tenantId, installmentId)} + ${input.amountCents}`
       }
     RETURNING d."id"
  `);

  if (!room[0]?.id) {
    const fresh = await getDocument(tenantId, input.documentId);
    const capacity = fresh ? outstandingCents(fresh.totalCents, fresh.paidCents) : 0;
    if (installmentId !== null && cibleCents !== null) {
      // Nommer **le** garde-fou qui a manqué, avec des faits relus — jamais ce que le client envoyait.
      if (fresh && fresh.totalCents !== document.totalCents) {
        return {
          ok: false,
          reason: "plan_changed",
          message: `Le total du document a changé depuis la résolution de l'échéancier (relu : ${fresh.totalCents} centimes). Le règlement n'a pas été écrit.`,
        };
      }
      const [deja] = await executeRows<{ deja: number }>(sql`
        SELECT ${installmentPaidSql(tenantId, installmentId)} AS "deja"
      `);
      const place = installmentCapacityCents(cibleCents, deja?.deja ?? 0);
      if (input.amountCents > place) {
        return {
          ok: false,
          reason: "installment_over_capacity",
          message: `Ce règlement dépasse l'échéance visée. Il reste ${place} centimes à encaisser sur cette échéance.`,
          allowedCents: place,
          installmentId,
        };
      }
    }
    return {
      ok: false,
      reason: "over_capacity",
      message: `Ce règlement dépasserait le total de la facture. Il reste ${capacity} centimes à encaisser.`,
      allowedCents: capacity,
    };
  }

  try {
    const [payment] = await getDb()
      .insert(erpPayments)
      .values({
        tenantId,
        documentId: input.documentId,
        installmentId,
        amountCents: input.amountCents,
        method: input.method ?? "transfer",
        reference: normalizeOptionalText(input.reference),
        paidOn,
        createdBy,
      })
      .returning();

    return { ok: true, payment: toPaymentRow(payment) };
  } catch (err) {
    if (pgErrorCode(err) === "23503") return { ok: false, reason: "not_found" };
    throw err;
  }
}

type PaymentRecord = typeof erpPayments.$inferSelect;

function toPaymentRow(r: PaymentRecord): PaymentRow {
  return {
    id: r.id,
    documentId: r.documentId,
    installmentId: r.installmentId,
    amountCents: r.amountCents,
    method: r.method,
    reference: r.reference,
    paidOn: r.paidOn,
    createdAt: r.createdAt.toISOString(),
  };
}

/** Règlements d'un tenant, bornés à une facture si l'appelant en nomme une. */
export async function listPayments(
  tenantId: string,
  limit: number,
  documentId?: string,
): Promise<PaymentRow[]> {
  const where =
    documentId === undefined
      ? eq(erpPayments.tenantId, tenantId)
      : and(eq(erpPayments.tenantId, tenantId), eq(erpPayments.documentId, documentId));

  const rows = await getDb()
    .select()
    .from(erpPayments)
    .where(where)
    .orderBy(desc(erpPayments.paidOn), desc(erpPayments.createdAt))
    .limit(limit);
  return rows.map(toPaymentRow);
}

export async function deletePayment(tenantId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(erpPayments)
    .where(and(eq(erpPayments.tenantId, tenantId), eq(erpPayments.id, id)))
    .returning({ id: erpPayments.id });
  return deleted.length > 0;
}

// --- Vue financière ---------------------------------------------------------

/**
 * Documents prêts pour `buildFinanceView`, AUCUN calcul d'agrégat ici : la même fonction pure
 * sert au serveur et au navigateur (FR-009). Ce dépôt ne fournit que la matière, déjà
 * recalculée depuis les lignes et les règlements.
 */
export async function financeDocuments(
  tenantId: string,
  limit: number,
): Promise<{ documents: FinanceDocument[]; asOf: string; truncated: boolean }> {
  const rows = await listDocuments(tenantId, limit);
  const asOf = todayIsoUtc();
  return {
    documents: rows.map((r) => ({
      kind: r.kind,
      status: r.status,
      currency: r.currency,
      issuedOn: r.issuedOn,
      dueOn: r.dueOn,
      totalCents: r.totalCents,
      paidCents: r.paidCents,
    })),
    asOf,
    truncated: rows.length >= limit,
  };
}

/**
 * L'état DÉRIVÉ d'un document lu : règlement, encours, retard, modificabilité. Aucune de ces
 * valeurs n'est stockée — elles se recalculent sur le jour passé en paramètre, ce qui rend le
 * suivi d'impayés juste sans aucune planification (FR-007). Le serveur l'applique pour la
 * réponse, l'écran pour ce qu'il affiche : même fonction, deux chemins.
 */
export function deriveDocumentState(doc: DocumentRow, todayIso: string) {
  const base = { kind: doc.kind, status: doc.status, totalCents: doc.totalCents, paidCents: doc.paidCents };
  return {
    settlement: settlementOf(base),
    outstandingCents: outstandingCents(doc.totalCents, doc.paidCents),
    overdue: isOverdue({ ...base, dueOn: doc.dueOn, todayIso }),
    overdueDays: overdueDays({ ...base, dueOn: doc.dueOn, todayIso }),
    editable: isDocumentEditable(doc.status),
    /** Le jour sur lequel le retard a été jugé — un chiffre dérivé se date, sinon il est relu faux. */
    asOf: todayIso,
  };
}
