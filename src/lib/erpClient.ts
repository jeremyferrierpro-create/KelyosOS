/**
 * Feature 018 — client navigateur de l'ERP GOUVERNÉ.
 *
 * Même discipline que `crmClient` : same-origin, cookie de session HttpOnly envoyé
 * automatiquement, AUCUN bearer manipulé, aucun module serveur importé (donc aucun secret
 * dans le bundle). Quatre règles s'y ajoutent, parce que le domaine est comptable :
 *
 *   1. **Un refus lève une `ErpClientError`** porteuse du code machine, du message serveur et
 *      du `correlationId`. Un `null` silencieux se lirait « aucun document » alors que la
 *      session est expirée — presenter un vide comme un succès est un mensonge, pas un détail.
 *   2. **Aucun nombre n'est deviné.** Une monnaie qui n'est pas un entier sûr fait ROUGIR la
 *      projection (`invalid_response`) : sur une facture, mieux vaut un écran qui refuse
 *      qu'un total approximatif. Le client n'arrondit jamais, ne convertit jamais, ne somme
 *      jamais à travers les devises.
 *   3. **Les totaux du document se recalculent localement** par `computeDocumentTotals` — la MÊME
 *      fonction pure que le serveur (FR-009/US6.3) — et l'écart éventuel est DIT (`totalsMatch`),
 *      pas masqué : un désaccord entre les deux chemins est un défaut à montrer.
 *   4. **L'échéancier ne suit pas la loi 3, et c'est écrit.** Une échéance n'est pas un total de
 *      lignes : sa somme est déjà jugée **dans le chemin de lecture du serveur** (`readSchedule`
 *      rappelle `buildInstallments`, donc `assertScheduleLines`, et refuse un plan dont la somme n'est
 *      plus le total). La redire ici serait « un calcul client de plus », ce que le plan § 2.4 de la
 *      feature 044 refuse expressément — et le jour qui dérive l'état n'existe que côté serveur. Les
 *      sommes d'échéancier sont donc **lues**, avec le `asOf` qui les date.
 *
 * La pagination obéit à la borne UNIQUE (`PAGINATION_MAX_LIMIT`) : `ERP_FETCH_LIMIT` ne peut
 * pas la dépasser, et un test le compare (`erpClient.pagination.test.ts`) — c'est exactement
 * le défaut qui empêchait l'écran CRM de charger.
 */
import { computeDocumentTotals, type DocumentTotals, type MoneyLine } from "@/lib/erp/money";
import { buildFinanceView, type FinanceDocument, type FinanceView } from "@/lib/erp/finance-view";
import { isDocKind, type DocKind } from "@/lib/erp/numbering";
import { SETTLEMENTS, type Settlement } from "@/lib/erp/schedule";
import { isInstallmentState, type InstallmentState } from "@/lib/erp/reconcile";

export interface DocumentDerivedState {
  settlement: Settlement;
  outstandingCents: number;
  overdue: boolean;
  overdueDays: number;
  editable: boolean;
  /** Jour sur lequel le retard a été jugé — sans lui, le chiffre se relirait faux. */
  asOf: string;
}

export interface GovernedDocument {
  id: string;
  kind: DocKind;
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
  totalCents: number;
  lineCount: number;
  paidCents: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GovernedLine {
  id: string;
  position: number;
  description: string;
  quantityHundredths: number;
  unitPriceCents: number;
  taxBps: number;
  lineTotalCents: number;
  // Additif EN 16931 (0025) — champs d'article relu de la base, `null` quand absent (jamais deviné).
  unitCode: string | null;
  itemName: string | null;
  sellerItemId: string | null;
  buyerItemId: string | null;
  gtin: string | null;
  originCountryCode: string | null;
}

/**
 * Saisie d'une ligne côté écran, enrichie EN 16931 (unité + désignation/ids d'article). Aucun total
 * de ligne n'y entre : il est recalculé serveur. Les champs additifs sont facultatifs.
 */
export interface DocumentLineDraftInput {
  description: string;
  quantityHundredths: number;
  unitPriceCents: number;
  taxBps: number;
  unitCode?: string | null;
  itemName?: string | null;
  sellerItemId?: string | null;
  buyerItemId?: string | null;
  gtin?: string | null;
  originCountryCode?: string | null;
}

/** Référence document (BG-13..24) : type + valeur (+ URI facultative). */
export interface DocumentReferenceDraftInput {
  kind: string;
  value: string;
  uri?: string | null;
}

/**
 * Champs d'enrichissement du document (nature, livraison, conditions, pénalités, références) —
 * communs à la création et à la modification. Aucun n'est un total : ce sont des faits déclarés,
 * jugés à l'émission.
 */
export interface DocumentEnrichmentInput {
  /** Liste fermée du `CHECK` de la base ; sans valeur posée, l'envoi est refusé (garde T015). */
  operationNature?: "goods" | "services" | "mixed" | null;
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
  references?: DocumentReferenceDraftInput[];
}

export interface GovernedPayment {
  id: string;
  documentId: string;
  amountCents: number;
  method: string;
  reference: string | null;
  paidOn: string;
  createdAt: string;
}

/** Détail d'un document : la pièce, ses lignes, son état dérivé, et le CONTRÔLE des totaux. */
export interface DocumentDetail {
  document: GovernedDocument;
  lines: GovernedLine[];
  state: DocumentDerivedState;
  /** Totaux RECALCULÉS localement depuis les lignes, par la fonction pure du domaine. */
  totals: DocumentTotals;
  /** Faux = le serveur et le navigateur ne racontent pas la même facture. Ça se montre. */
  totalsMatch: boolean;
}

export class ErpClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, correlationId?: string, details?: unknown) {
    super(message);
    this.name = "ErpClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
    this.details = details;
  }
}

interface Envelope {
  ok?: unknown;
  data?: unknown;
  error?: { code?: unknown; message?: unknown; details?: unknown };
  correlationId?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const nullableStr = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Un entier sûr, ou un refus : une monnaie approchée n'est pas une monnaie. */
function intOrThrow(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new ErpClientError("invalid_response", `Champ « ${field} » illisible (entier attendu).`, 200);
  }
  return value;
}

function dataOf(payload: unknown, what: string): Record<string, unknown> {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new ErpClientError("invalid_response", `Réponse ${what} illisible.`, 200);
  }
  return payload.data;
}

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ErpClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }
  // Corps non JSON : un proxy ou une page d'erreur HTML ne vaut pas « facturation vide ».
  if (json === null) {
    throw new ErpClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || json.ok !== true) {
    const code = typeof json.error?.code === "string" ? json.error.code : res.status === 401 ? "unauthorized" : "internal";
    const message =
      typeof json.error?.message === "string" && json.error.message ? json.error.message : "Le runtime a refusé la requête.";
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    // Le message serveur est conservé TEL QUEL : c'est lui qui nomme l'état réel du document,
    // et l'écran doit le montrer sans le reformuler (US6.2).
    throw new ErpClientError(code, message, res.status, correlationId, json.error?.details);
  }
  return json;
}

// --- Pagination --------------------------------------------------------------

/**
 * Plafond le plus haut que ce client DEMANDE. Il doit rester ≤ `PAGINATION_MAX_LIMIT` des
 * routes : la borne du client au-dessus de celle de la route rend un `400` et l'écran ne
 * charge plus (défaut mesuré sur le CRM, feature 018).
 */
export const ERP_FETCH_LIMIT = 100;

/** Ramène une demande dans la borne du client, sans jamais inventer de `0`. */
function clampLimit(limit: number): number {
  const n = Number.isFinite(limit) ? Math.trunc(limit) : ERP_FETCH_LIMIT;
  return Math.min(Math.max(1, n), ERP_FETCH_LIMIT);
}

export interface ErpList<T> {
  items: T[];
  /** Dit par le serveur : la liste s'arrête là, les totaux ne couvrent que cette portion. */
  truncated: boolean;
  limit: number;
}

function readList<T>(
  payload: unknown,
  key: string,
  what: string,
  decode: (v: unknown) => T,
  limit: number,
): ErpList<T> {
  const data = dataOf(payload, what);
  const raw = data[key];
  if (!Array.isArray(raw)) throw new ErpClientError("invalid_response", `Liste ${what} absente.`, 200);
  const items = raw.map(decode);
  const truncated = typeof data.truncated === "boolean" ? data.truncated : items.length >= limit;
  return { items, truncated, limit };
}

// --- Projections -------------------------------------------------------------

function toDocument(value: unknown): GovernedDocument {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Document illisible.", 200);
  const id = str(value.id);
  if (!id) throw new ErpClientError("invalid_response", "Document sans identifiant.", 200);
  const kind = str(value.kind, "quote");
  return {
    id,
    kind: isDocKind(kind) ? kind : "quote",
    number: str(value.number),
    status: str(value.status, "draft"),
    currency: str(value.currency, "EUR"),
    contactId: str(value.contactId),
    contactName: str(value.contactName),
    projectId: nullableStr(value.projectId),
    sourceQuoteId: nullableStr(value.sourceQuoteId),
    issuedOn: str(value.issuedOn),
    dueOn: nullableStr(value.dueOn),
    paymentTermDays: intOrThrow(value.paymentTermDays, "paymentTermDays"),
    subtotalCents: intOrThrow(value.subtotalCents, "subtotalCents"),
    taxCents: intOrThrow(value.taxCents, "taxCents"),
    totalCents: intOrThrow(value.totalCents, "totalCents"),
    lineCount: intOrThrow(value.lineCount, "lineCount"),
    paidCents: intOrThrow(value.paidCents, "paidCents"),
    notes: nullableStr(value.notes),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
  };
}

function toLine(value: unknown): GovernedLine {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Ligne de document illisible.", 200);
  return {
    id: str(value.id),
    position: intOrThrow(value.position, "position"),
    description: str(value.description),
    quantityHundredths: intOrThrow(value.quantityHundredths, "quantityHundredths"),
    unitPriceCents: intOrThrow(value.unitPriceCents, "unitPriceCents"),
    taxBps: intOrThrow(value.taxBps, "taxBps"),
    lineTotalCents: intOrThrow(value.lineTotalCents, "lineTotalCents"),
    unitCode: nullableStr(value.unitCode),
    itemName: nullableStr(value.itemName),
    sellerItemId: nullableStr(value.sellerItemId),
    buyerItemId: nullableStr(value.buyerItemId),
    gtin: nullableStr(value.gtin),
    originCountryCode: nullableStr(value.originCountryCode),
  };
}

function toPayment(value: unknown): GovernedPayment {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Règlement illisible.", 200);
  const id = str(value.id);
  if (!id) throw new ErpClientError("invalid_response", "Règlement sans identifiant.", 200);
  return {
    id,
    documentId: str(value.documentId),
    amountCents: intOrThrow(value.amountCents, "amountCents"),
    method: str(value.method, "other"),
    reference: nullableStr(value.reference),
    paidOn: str(value.paidOn),
    createdAt: str(value.createdAt),
  };
}

function toState(value: unknown): DocumentDerivedState {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "État dérivé absent.", 200);
  return {
    settlement: str(value.settlement, "none") as Settlement,
    outstandingCents: intOrThrow(value.outstandingCents, "outstandingCents"),
    overdue: value.overdue === true,
    overdueDays: intOrThrow(value.overdueDays, "overdueDays"),
    editable: value.editable === true,
    asOf: str(value.asOf),
  };
}

// --- Documents ---------------------------------------------------------------

export async function listDocuments(
  limit = ERP_FETCH_LIMIT,
  filter: { kind?: string; status?: string; contactId?: string; projectId?: string } = {},
): Promise<ErpList<GovernedDocument>> {
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.status) params.set("status", filter.status);
  if (filter.contactId) params.set("contactId", filter.contactId);
  // Feature 023 (P058) — les documents d'un espace se demandent au SERVEUR : un tri local
  // d'une liste tronquée produirait un total faux présenté comme exhaustif (D3).
  if (filter.projectId) params.set("projectId", filter.projectId);
  return readList(
    await call("GET", `/api/erp/documents?${params.toString()}`),
    "documents",
    "de documents",
    toDocument,
    bounded,
  );
}

/**
 * Détail d'un document. Les totaux sont RECALCULÉS ici depuis les lignes, et confrontés à
 * ce que le serveur a rendu : un écran qui afficherait le total rendu sans le contrôler
 * afficherait un nombre que personne n'a vérifié.
 */
export async function getDocumentDetail(id: string): Promise<DocumentDetail> {
  const data = dataOf(await call("GET", `/api/erp/documents?id=${encodeURIComponent(id)}`), "de document");
  const document = toDocument(data.document);
  if (!Array.isArray(data.lines)) throw new ErpClientError("invalid_response", "Lignes du document absentes.", 200);
  const lines = data.lines.map(toLine);

  const source: MoneyLine[] = lines.map((l) => ({
    description: l.description,
    quantityHundredths: l.quantityHundredths,
    unitPriceCents: l.unitPriceCents,
    taxBps: l.taxBps,
  }));
  const computed = computeDocumentTotals(source);
  if (!computed.ok) {
    // Le serveur a rendu des lignes dont il n'a pas pu produire ces totaux : c'est un défaut,
    // et il se dit comme tel plutôt que d'afficher un nombre inventé.
    throw new ErpClientError("invalid_response", `Lignes incohérentes : ${computed.message}`, 200);
  }
  const totals = computed.totals;
  return {
    document,
    lines,
    state: toState(data.state),
    totals,
    totalsMatch:
      totals.subtotalCents === document.subtotalCents &&
      totals.taxCents === document.taxCents &&
      totals.totalCents === document.totalCents,
  };
}

/**
 * Crée un document. Le contrat d'entrée ne contient NI `tenantId`, NI `number`, NI totaux, NI
 * `status` : les transmettre n'aurait aucun chemin de lecture — et le type s'en assure.
 */
export async function createDocument(input: {
  kind: DocKind;
  contactId: string;
  currency?: string;
  issuedOn?: string | null;
  paymentTermDays?: number;
  notes?: string | null;
  projectId?: string | null;
  lines?: DocumentLineDraftInput[];
} & DocumentEnrichmentInput): Promise<GovernedDocument> {
  const data = dataOf(await call("POST", "/api/erp/documents", input), "de création");
  return toDocument(data.document);
}

export async function updateDocument(
  id: string,
  patch: {
    contactId?: string;
    currency?: string;
    issuedOn?: string | null;
    paymentTermDays?: number;
    notes?: string | null;
    projectId?: string | null;
    status?: string;
    lines?: DocumentLineDraftInput[];
  } & DocumentEnrichmentInput,
): Promise<GovernedDocument> {
  const data = dataOf(await call("PATCH", `/api/erp/documents?id=${encodeURIComponent(id)}`, patch), "de modification");
  return toDocument(data.document);
}

export async function deleteDocument(id: string): Promise<boolean> {
  const data = dataOf(await call("DELETE", `/api/erp/documents?id=${encodeURIComponent(id)}`), "de suppression");
  return data.deleted === id;
}

/** Conversion devis → facture. Le 409 `already_converted` lève une erreur portant l'identifiant. */
export async function convertQuote(input: {
  quoteId: string;
  issuedOn?: string | null;
  paymentTermDays?: number;
}): Promise<GovernedDocument> {
  const data = dataOf(await call("POST", "/api/erp/documents/convert", input), "de conversion");
  return toDocument(data.document);
}

// --- Règlements --------------------------------------------------------------

export async function listPayments(limit = ERP_FETCH_LIMIT, documentId?: string): Promise<ErpList<GovernedPayment>> {
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (documentId) params.set("documentId", documentId);
  return readList(
    await call("GET", `/api/erp/payments?${params.toString()}`),
    "payments",
    "de règlements",
    toPayment,
    bounded,
  );
}

export async function addPayment(input: {
  documentId: string;
  amountCents: number;
  method?: string;
  reference?: string | null;
  paidOn?: string | null;
}): Promise<GovernedPayment> {
  const data = dataOf(await call("POST", "/api/erp/payments", input), "d'encaissement");
  return toPayment(data.payment);
}

export async function deletePayment(id: string): Promise<boolean> {
  const data = dataOf(await call("DELETE", `/api/erp/payments?id=${encodeURIComponent(id)}`), "de suppression");
  return data.deleted === id;
}

// --- Vue financière ----------------------------------------------------------

export interface FinanceResult extends FinanceView {
  limit: number;
  truncated: boolean;
  period: { from: string | null; to: string | null };
  /** Documents écartés par la période, parmi ceux lus : le filtre se rend visible. */
  filteredOut: number;
}

/** Un panier par devise : chaque nombre est un entier sûr, ou la lecture refuse. */
function toBucket(value: unknown): FinanceView["currencies"][number] {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Agrégat par devise illisible.", 200);
  return {
    currency: str(value.currency, "EUR"),
    invoicedCents: intOrThrow(value.invoicedCents, "invoicedCents"),
    invoicedCount: intOrThrow(value.invoicedCount, "invoicedCount"),
    collectedCents: intOrThrow(value.collectedCents, "collectedCents"),
    outstandingCents: intOrThrow(value.outstandingCents, "outstandingCents"),
    overdueCents: intOrThrow(value.overdueCents, "overdueCents"),
    overdueCount: intOrThrow(value.overdueCount, "overdueCount"),
    quotesCents: intOrThrow(value.quotesCents, "quotesCents"),
    quotesCount: intOrThrow(value.quotesCount, "quotesCount"),
  };
}

/** Lecture de l'agrégat du serveur (borné, tronçonnage dit). */
export async function getFinance(
  limit = ERP_FETCH_LIMIT,
  period: { from?: string; to?: string } = {},
): Promise<FinanceResult> {
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (period.from) params.set("from", period.from);
  if (period.to) params.set("to", period.to);
  const data = dataOf(await call("GET", `/api/erp/finance?${params.toString()}`), "financière");

  const currencies = data.currencies;
  if (!Array.isArray(currencies)) throw new ErpClientError("invalid_response", "Agrégat par devise absent.", 200);
  const rawPeriod = isRecord(data.period) ? data.period : {};
  return {
    asOf: str(data.asOf),
    currencies: currencies.map(toBucket),
    coveredDocuments: intOrThrow(data.coveredDocuments, "coveredDocuments"),
    limit: bounded,
    truncated: data.truncated === true,
    period: { from: nullableStr(rawPeriod.from), to: nullableStr(rawPeriod.to) },
    filteredOut: intOrThrow(data.filteredOut, "filteredOut"),
  };
}

/**
 * Même agrégat, calculé sur la liste que l'écran a déjà sous les yeux : la MÊME fonction pure
 * (`buildFinanceView`), donc le chiffre local et le chiffre du serveur ne peuvent pas être
 * deux arithmétiques différentes. `asOf` est passé, jamais lu de l'horloge ici.
 */
export function financeViewFromDocuments(documents: readonly GovernedDocument[], asOf: string): FinanceView {
  const matter: FinanceDocument[] = documents.map((d) => ({
    kind: d.kind,
    status: d.status,
    currency: d.currency,
    issuedOn: d.issuedOn,
    dueOn: d.dueOn,
    totalCents: d.totalCents,
    paidCents: d.paidCents,
  }));
  return buildFinanceView(matter, asOf);
}

// --- Échéancier (feature 044) ---------------------------------------------------

/**
 * Le document, **tel que la lecture de l'échéancier le rend** (`installments-store.ts`,
 * `DocumentSchedule.document`). Ces deux-là sont les sommes du serveur : `totalCents` est celui sur
 * lequel les parts ont été résolues, `paidCents` celui que les règlements rattachés font. L'écran ne
 * les recompose pas (plan § 2.4 : « pas un calcul client de plus »).
 */
export interface ScheduleDocumentView {
  id: string;
  number: string;
  kind: string;
  status: string;
  currency: string;
  totalCents: number;
  paidCents: number;
}

/**
 * Une ligne de l'échéancier. Deux formes coexistent et la distinction est le sujet de la case :
 *  - `shareBps` **ou** `promisedAmountCents` : la **promesse** écrite en base, l'une des deux, l'autre
 *    à `null` (XOR de `0032`) ;
 *  - `amountCents` : le montant **résolu** par le moteur de `043` sur le total lu ;
 *  - `state` : l'état **dérivé** par `erp/reconcile.ts`, exigé ici dans la liste fermée du module pur.
 * Une ligne montante sans état lisible n'est pas « une échéance sans état », c'est une réponse que ce
 * client ne sait pas rendre (même loi que `toFollowupView`, T030).
 */
export interface GovernedInstallmentLine {
  id: string;
  label: string;
  position: number;
  triggerCode: string;
  dueAfterDays: number | null;
  dueOn: string | null;
  shareBps: number | null;
  promisedAmountCents: number | null;
  amountCents: number;
  paidCents: number;
  state: InstallmentState;
  capacityCents: number;
  daysLate: number;
}

/** L'agrégat du plan (`ReconciledDocument`), rendu **lu** : rien ici ne se re-somme côté navigateur. */
export interface GovernedScheduleAggregate {
  paidCents: number;
  /** Règlements qui ne pointent aucune échéance : ils restent au document, et ça se dit (FR-008 de 044). */
  unassignedCents: number;
  outstandingCents: number;
  settlement: Settlement;
  /** Trop-perçu : une **anomalie dite**, ligne par ligne, pas un solde négatif presented comme un crédit. */
  overPaid: Array<{ id: string; overCents: number }>;
  overdueCount: number;
  overdueCents: number;
}

export interface GovernedSchedule {
  document: ScheduleDocumentView;
  lines: GovernedInstallmentLine[];
  /** `null` quand **aucun** plan n'est posé : le store le rend ainsi, et l'écran le dit ainsi. */
  aggregate: GovernedScheduleAggregate | null;
  /** Jour sur lequel tout l'état a été dérivé — un chiffre dérivé se date ou se relit faux. */
  asOf: string;
  anchorNote: string;
}

function toScheduleDocument(value: unknown): ScheduleDocumentView {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Échéancier sans document.", 200);
  const id = str(value.id);
  if (!id) throw new ErpClientError("invalid_response", "Échéancier sans identifiant de document.", 200);
  return {
    id,
    number: str(value.number),
    kind: str(value.kind),
    status: str(value.status),
    currency: str(value.currency, "EUR"),
    totalCents: intOrThrow(value.totalCents, "document.totalCents"),
    paidCents: intOrThrow(value.paidCents, "document.paidCents"),
  };
}

/** Les deux clés nulables d'une ligne : `null` se rend, un flottant se refuse. */
function nullableInt(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  return intOrThrow(value, field);
}

function toInstallmentLine(value: unknown): GovernedInstallmentLine {
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Échéance illisible.", 200);
  const id = str(value.id);
  if (!id) throw new ErpClientError("invalid_response", "Échéance sans identifiant.", 200);
  if (!isInstallmentState(value.state)) {
    throw new ErpClientError("invalid_response", `Échéance sans état dérivé lisible : ${String(value.state)}.`, 200);
  }
  return {
    id,
    label: str(value.label),
    position: intOrThrow(value.position, "position"),
    triggerCode: str(value.triggerCode),
    dueAfterDays: nullableInt(value.dueAfterDays, "dueAfterDays"),
    dueOn: nullableStr(value.dueOn),
    shareBps: nullableInt(value.shareBps, "shareBps"),
    promisedAmountCents: nullableInt(value.promisedAmountCents, "promisedAmountCents"),
    amountCents: intOrThrow(value.amountCents, "amountCents"),
    paidCents: intOrThrow(value.paidCents, "paidCents"),
    state: value.state,
    capacityCents: intOrThrow(value.capacityCents, "capacityCents"),
    daysLate: intOrThrow(value.daysLate, "daysLate"),
  };
}

/**
 * Le règlement du document est une valeur de la liste fermée de `erp/schedule.ts` : hors liste, la
 * réponse n'est pas lue — un libellé inventé sur une facture est un engagement. La recherche se fait
 * sur `SETTLEMENTS` et **rend la valeur étroite**, pour que l'objet lu porte le type du domaine.
 */
function asSettlement(value: unknown): Settlement {
  const trouve = SETTLEMENTS.find((s) => s === value);
  if (!trouve) {
    throw new ErpClientError("invalid_response", `État de règlement illisible : ${String(value)}.`, 200);
  }
  return trouve;
}

function toScheduleAggregate(value: unknown): GovernedScheduleAggregate | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) throw new ErpClientError("invalid_response", "Agrégat d'échéancier illisible.", 200);
  const overPaidRaw = Array.isArray(value.overPaidLines) ? value.overPaidLines : [];
  return {
    paidCents: intOrThrow(value.paidCents, "schedule.paidCents"),
    unassignedCents: intOrThrow(value.unassignedCents, "schedule.unassignedCents"),
    outstandingCents: intOrThrow(value.outstandingCents, "schedule.outstandingCents"),
    settlement: asSettlement(value.settlement),
    overPaid: overPaidRaw.map((l) => {
      if (!isRecord(l)) throw new ErpClientError("invalid_response", "Trop-perçu illisible.", 200);
      return { id: str(l.id), overCents: intOrThrow(l.overCents, "overPaid.overCents") };
    }),
    overdueCount: intOrThrow(value.overdueCount, "schedule.overdueCount"),
    overdueCents: intOrThrow(value.overdueCents, "schedule.overdueCents"),
  };
}

/**
 * L'échéancier d'UN document, avec son état dérivé. La demande ne porte **ni** tenant **ni** jour du
 * jour : `documentId` seulement. L'état se juge sur l'horloge du serveur et le `asOf` rendu le dit —
 * un écran qui enverrait sa propre date se donnerait une seconde vérité (invariant 3).
 *
 * Ligne illisible = **tout** le refus tombe (loi 1 de ce fichier) : une échéance sur trois dans un
 * plan affiché serait un plan faux presented comme un plan complet.
 */
export async function getDocumentSchedule(documentId: string): Promise<GovernedSchedule> {
  const data = dataOf(
    await call("GET", `/api/erp/installments?documentId=${encodeURIComponent(documentId)}`),
    "d'échéancier",
  );
  const lines = Array.isArray(data.lines) ? data.lines.map(toInstallmentLine) : null;
  if (!lines) throw new ErpClientError("invalid_response", "Liste d'échéances absente.", 200);
  const asOf = str(data.asOf);
  if (!asOf) {
    throw new ErpClientError("invalid_response", "Échéancier sans jour de dérivation.", 200);
  }
  return {
    document: toScheduleDocument(data.document),
    lines,
    aggregate: toScheduleAggregate(data.schedule),
    asOf,
    anchorNote: str(data.anchorNote),
  };
}
