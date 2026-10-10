// @kelyos/contracts/business — FOUNDATION-25 CRM / ERP / PRODUCTION FOUNDATION.
//
// OBJECTIF UNIQUE (§2 mission) : établir le BUSINESS DOMAIN FOUNDATION — le
// modèle métier COMMUN, générique et réutilisable sur lequel les futures couches
// CRM / ERP / Production reposeront SANS créer de runtime ni d'autorité parallèle.
// Ce fichier définit des CONTRATS (interfaces), pas une exécution (§4/§11/§24).
//
//   Organisation / Tenant
//           ↓
//        Party  (PERSON | ORGANIZATION)
//           ↓  + PartyRole[]   (ONE party, MANY roles — jamais d'entités dupliquées)
//   Customer / Supplier / Contact / Partner / Employee
//           ↓
//      BusinessItem  (PRODUCT | SERVICE)
//           ↓
//      CommercialDocument  (QUOTE | ORDER | INVOICE)  -> Party -> Items
//           ↓
//      ProductionOrder -> WorkItem -> ResourceReference
//
// AUTORITÉS RÉUTILISÉES, JAMAIS DUPILIQUÉES (§13/§15) :
//   - Provenance / makeProvenance / validateProvenance / isSerializable /
//     UNKNOWN  (intelligence.ts, F16) — l'UNIQUE provenance ;
//   - hashContent (context.ts, F18) — l'UNIQUE hash canonique ;
//   - tenantId : la CONVENTION existante (champ requis non vide, fail-closed,
//     cf. index.ts TENANT_MISSING). Aucun NOUVEAU mécanisme d'isolation (§12).
// F25 n'introduit AUCUNE seconde Provenance (ni BusinessProvenance/CrmProvenance/
// ErpProvenance/ProductionProvenance), AUCUN second hash, AUCUN second validateur
// global, AUCUN second tenant/Governor/Gateway/EventStore/ToolRegistry/permission
// system, AUCUN runtime CRM/ERP/Production (§11/§13/§15/§20/§21/§24).
//
// FRONTIÈRE (§8/§9/§10/§23) : AUCUN pricing engine, stock engine, comptabilité,
// TVA, facturation réelle, paiement, génération PDF, signature électronique,
// scheduler, MRP, optimisation, machine control, IoT, worker, queue, ordonnanceur,
// exécution parallèle, automation engine, agent métier, workflow engine. Les
// `builders` assemblent des ENVELOPPES de contrat déterministes ; ils n'exécutent
// rien (§24). CRM / ERP / PRODUCTION sont des DOMAINES, pas des RUNTIMES (§11).
//
// Une donnée non mesurée reste UNKNOWN (§13) : source/createdAt/author/confidence
// jamais inventés ; un rôle/type/statut/version inconnu est REFUSÉ (fail-closed).

import type { Provenance } from "./intelligence.js";
import { UNKNOWN, isSerializable, makeProvenance, validateProvenance } from "./intelligence.js";
import { hashContent } from "./context.js";

/** Version stamp of the Business specialization layer (…f16.1 intelligence,
 *  f25.1 business). Proofs record WHICH layer decided. */
export const BUSINESS_VALIDATOR_VERSION = "f25.1" as const;

/** Inert self-label of the local deterministic BUSINESS CONTRACT layer. It is a
 *  NAME, never a provider/model and never an invocation (§23). */
export const BUSINESS_ENGINE_ID = "kelyos-contract-business" as const;

/** Explicit, single business schema version (§21). An unknown version is
 *  refused; no implicit compatibility. */
export const BUSINESS_SCHEMA_VERSION = "1" as const;
export const SUPPORTED_BUSINESS_SCHEMA_VERSIONS: readonly string[] = ["1"];

/* ----------------------------- discriminants ---------------------------- */

/** §5 — a Party is one of two structural kinds. ONE Party authority, never a
 *  separate Person/Company authority (§22 Party ≠ User ≠ Tenant). */
export const PARTY_TYPES = ["PERSON", "ORGANIZATION"] as const;
export type BusinessPartyType = (typeof PARTY_TYPES)[number];

/** §6 — the business roles a single Party may play. Roles are ASSOCIATIONS on a
 *  Party (Party + PartyRole[]), never four independent entity authorities. */
export const PARTY_ROLES = ["CUSTOMER", "SUPPLIER", "CONTACT", "PARTNER", "EMPLOYEE"] as const;
export type BusinessPartyRoleType = (typeof PARTY_ROLES)[number];

/** §8 — Product and SERVICE share ONE BusinessItem authority (no catalogue
 *  engine). */
export const BUSINESS_ITEM_TYPES = ["PRODUCT", "SERVICE"] as const;
export type BusinessItemType = (typeof BUSINESS_ITEM_TYPES)[number];

/** §9 — commercial document kinds, as CONTRACTUAL TYPES only (no accounting,
 *  no VAT, no invoicing, no PDF, no e-signature). */
export const COMMERCIAL_DOCUMENT_TYPES = ["QUOTE", "ORDER", "INVOICE"] as const;
export type CommercialDocumentType = (typeof COMMERCIAL_DOCUMENT_TYPES)[number];

/** §17 — business statuses are CONTRACTUAL discriminants only. This is NOT a
 *  general state machine and NO transition is implemented in F25. */
export const BUSINESS_STATUSES = ["DRAFT", "ACTIVE", "CANCELLED", "COMPLETED"] as const;
export type BusinessStatus = (typeof BUSINESS_STATUSES)[number];

/* ----------------------------- error codes ------------------------------ */

/** Structured, machine-readable codes (§14). Tests match on codes, never on
 *  message text. Offending VALUES are never re-interpolated into messages. */
export const BUSINESS_ERROR_CODES = [
  "BUSINESS_NOT_OBJECT",
  "BUSINESS_REQUEST_INVALID",
  "BUSINESS_ID_INVALID",
  "BUSINESS_TENANT_MISSING",
  "BUSINESS_TENANT_INVALID",
  "BUSINESS_CROSS_TENANT",
  "BUSINESS_VERSION_MISSING",
  "BUSINESS_SCHEMA_VERSION_UNSUPPORTED",
  "BUSINESS_STATUS_INVALID",
  "BUSINESS_PARTY_TYPE_INVALID",
  "BUSINESS_ROLE_TYPE_INVALID",
  "BUSINESS_ITEM_TYPE_INVALID",
  "BUSINESS_DOCUMENT_TYPE_INVALID",
  "BUSINESS_LABEL_INVALID",
  "BUSINESS_METADATA_INVALID",
  "BUSINESS_PROVENANCE_INVALID",
  "BUSINESS_HASH_INVALID",
  "BUSINESS_HASH_MISMATCH",
  "BUSINESS_NOT_SERIALIZABLE",
  "BUSINESS_QUANTITY_INVALID",
  "BUSINESS_UNIT_INVALID",
  "BUSINESS_LINES_INVALID",
  "BUSINESS_LINE_INVALID",
  "BUSINESS_SEQUENCE_INVALID",
  "BUSINESS_RESOURCES_INVALID",
  "BUSINESS_RESOURCE_INVALID",
  "BUSINESS_SOURCE_PARTY_ID_MISSING",
  "BUSINESS_SOURCE_ITEM_ID_MISSING",
  "BUSINESS_SOURCE_ORDER_ID_MISSING",
  "BUSINESS_SOURCE_PARTY_INVALID",
  "BUSINESS_SOURCE_ITEM_INVALID",
  "BUSINESS_SOURCE_ORDER_INVALID",
  "BUSINESS_SOURCE_DOCUMENT_ID_INVALID",
] as const;
export type BusinessErrorCode = (typeof BUSINESS_ERROR_CODES)[number];
export type BusinessIssueCode = BusinessErrorCode;

/** Issue: { code, path, message } — the SINGLE structured format, identical to
 *  the F16..F24 convention (§14). */
export interface BusinessIssue {
  code: BusinessIssueCode;
  path: string;
  message: string;
}

export interface BusinessValidationResult {
  ok: boolean;
  errors: readonly string[];
  issues: readonly BusinessIssue[];
  validatorVersion: string;
}

export type BusinessBuildResult<T> =
  | { ok: true; value: T; issues: readonly [] }
  | { ok: false; value: null; issues: readonly BusinessIssue[] };

/* ------------------------------ contracts ------------------------------- */

/** Optional metadata bag (JSON primitives only; key order irrelevant). */
export type BusinessMetadata = Record<string, string | number | boolean | null>;

/** §5 — a generic business PARTY (PERSON or ORGANIZATION). ONE party authority. */
export interface BusinessParty {
  /** Content-derived identity `party_<hash[0..16]>` (never Date/random). */
  partyId: string;
  /** Required, non-empty, fail-closed (§12). Reuses the existing tenantId field
   *  convention; no new isolation mechanism. */
  tenantId: string;
  partyType: BusinessPartyType;
  /** A non-empty display label, or UNKNOWN. Never invented. */
  displayName: string;
  status: BusinessStatus;
  version: string;
  provenance: Provenance;
  metadata: BusinessMetadata;
  /** hashContent over the canonical business core — the ONE F18 hash reused. */
  contentHash: string;
}

/** §6 — the ASSOCIATION of a business role onto an existing Party. It carries
 *  its source partyId (never a duplicate customer/supplier/contact entity). */
export interface BusinessPartyRole {
  roleId: string;
  tenantId: string;
  /** Read FROM the validated source BusinessParty (never the request) (§16). */
  sourcePartyId: string;
  roleType: BusinessPartyRoleType;
  version: string;
  provenance: Provenance;
  metadata: BusinessMetadata;
  contentHash: string;
}

/** §8 — a PRODUCT or SERVICE line concept. No pricing/stock/accounting. */
export interface BusinessItem {
  itemId: string;
  tenantId: string;
  itemType: BusinessItemType;
  label: string;
  /** Free descriptive reference/label (UNKNOWN allowed), never an invented SKU. */
  reference: string;
  /** Free measurement unit label (UNKNOWN allowed), never an enforced catalogue. */
  unit: string;
  description: string;
  status: BusinessStatus;
  version: string;
  provenance: Provenance;
  metadata: BusinessMetadata;
  contentHash: string;
}

/** §9/§16 — a commercial document line referencing an item (traceable). */
export interface CommercialDocumentLine {
  lineId: string;
  /** Read FROM a validated source BusinessItem (never a free token) (§16). */
  itemId: string;
  quantity: number;
  unit: string;
}

/** §9 — a commercial document (QUOTE / ORDER / INVOICE) as a CONTRACTUAL type.
 *  Traceability: CommercialDocument -> Party -> Items. sourceDocumentId is an
 *  EXPLICIT relation token (QUOTE -> ORDER -> INVOICE), NOT an automatic workflow. */
export interface CommercialDocument {
  documentId: string;
  tenantId: string;
  documentType: CommercialDocumentType;
  /** Read FROM the validated counterparty BusinessParty (§16). */
  counterpartyId: string;
  lines: readonly CommercialDocumentLine[];
  /** Explicit opaque relation to a prior document (e.g. a QUOTE an ORDER derives
   *  from), or null. Never a workflow transition (§9/§17). */
  sourceDocumentId: string | null;
  status: BusinessStatus;
  version: string;
  provenance: Provenance;
  metadata: BusinessMetadata;
  contentHash: string;
}

/** §10 — a production order primitive. It represents WHAT to produce + quantity +
 *  unit + status + referenced resources; it performs NO scheduling/execution. */
export interface ProductionOrder {
  orderId: string;
  tenantId: string;
  /** Read FROM the validated source BusinessItem (§10/§16). */
  itemId: string;
  quantity: number;
  unit: string;
  /** Optional explicit link to the originating commercial document (opaque). */
  sourceDocumentId: string | null;
  status: BusinessStatus;
  version: string;
  provenance: Provenance;
  metadata: BusinessMetadata;
  contentHash: string;
}

/** §10 — an abstract reference to a resource (MACHINE/LABOR/MATERIAL/…). It
 *  NAMES a target by opaque id; it resolves NO db row, NO machine, NO worker. */
export interface BusinessResourceReference {
  referenceId: string;
  tenantId: string;
  /** Free descriptive kind label (UNKNOWN allowed); never an enumerated engine. */
  kind: string;
  /** Opaque target identifier; never resolved here (§10). */
  targetId: string;
}

/** §10 — a unit of work inside a ProductionOrder. */
export interface WorkItem {
  workItemId: string;
  tenantId: string;
  /** Read FROM the validated source ProductionOrder (§10/§16). */
  productionOrderId: string;
  label: string;
  /** Caller-provided ordering index, non-negative integer. NEVER a scheduler. */
  sequence: number;
  status: BusinessStatus;
  resourceReferences: readonly BusinessResourceReference[];
  version: string;
  provenance: Provenance;
  metadata: BusinessMetadata;
  contentHash: string;
}

/* --------------------------- build requests ----------------------------- */

export interface BusinessPartyRequest {
  tenantId?: string;
  partyType?: BusinessPartyType;
  displayName?: string;
  status?: BusinessStatus;
  version?: string;
  provenance?: Partial<Provenance>;
  metadata?: BusinessMetadata;
}

export interface BusinessPartyRoleRequest {
  roleType?: BusinessPartyRoleType;
  tenantId?: string;
  version?: string;
  provenance?: Partial<Provenance>;
  metadata?: BusinessMetadata;
}

export interface BusinessItemRequest {
  tenantId?: string;
  itemType?: BusinessItemType;
  label?: string;
  reference?: string;
  unit?: string;
  description?: string;
  status?: BusinessStatus;
  version?: string;
  provenance?: Partial<Provenance>;
  metadata?: BusinessMetadata;
}

/** A document line input pairs a VALIDATED BusinessItem with a quantity; the
 *  builder reads itemId + unit + tenantId FROM the validated item (§16). */
export interface CommercialDocumentLineRequest {
  item: unknown;
  quantity?: number;
  unit?: string;
}

export interface CommercialDocumentRequest {
  documentType?: CommercialDocumentType;
  lines?: readonly CommercialDocumentLineRequest[];
  sourceDocumentId?: string | null;
  status?: BusinessStatus;
  version?: string;
  provenance?: Partial<Provenance>;
  metadata?: BusinessMetadata;
}

export interface ProductionOrderRequest {
  quantity?: number;
  unit?: string;
  sourceDocumentId?: string | null;
  status?: BusinessStatus;
  version?: string;
  provenance?: Partial<Provenance>;
  metadata?: BusinessMetadata;
}

export interface WorkItemRequest {
  label?: string;
  sequence?: number;
  status?: BusinessStatus;
  resourceReferences?: readonly { kind?: string; targetId?: string }[];
  version?: string;
  provenance?: Partial<Provenance>;
  metadata?: BusinessMetadata;
}

/* ---------------------------- small helpers ----------------------------- */

function isStr(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function isIdToken(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0 && !/\s/.test(v);
}

/** tenant: a non-empty opaque token. Absence / whitespace fails closed (§12). */
function isTenantToken(v: unknown): boolean {
  return isIdToken(v);
}

function isLabelOrUnknown(v: unknown): boolean {
  // a non-empty display/label string; the UNKNOWN sentinel is an allowed label
  return typeof v === "string" && v.length > 0;
}

function isQuantity(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function isSequence(v: unknown): boolean {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function metadataProblem(m: unknown): string | null {
  if (m === undefined) return null;
  if (!m || typeof m !== "object" || Array.isArray(m)) return "metadata must be a plain object";
  for (const [k, val] of Object.entries(m as Record<string, unknown>)) {
    if (val === null) continue;
    if (typeof val === "string" || typeof val === "boolean") continue;
    if (typeof val === "number" && Number.isFinite(val)) continue;
    return `metadata.${k} must be a finite number, string, boolean or null`;
  }
  return null;
}

/** Inherit + conserve provenance lineage, stamping the business layer. The clock
 *  is NEVER read: createdAt is whatever the source/request carried (else UNKNOWN).
 *  provider/model/source are NEVER invented (makeProvenance leaves UNKNOWN). */
function lineageProvenance(upstream: Provenance | undefined, override: Partial<Provenance> | undefined): Provenance {
  return makeProvenance({
    ...(upstream ?? {}),
    ...(override ?? {}),
    validatorVersion: override?.validatorVersion ?? BUSINESS_VALIDATOR_VERSION,
  });
}

/** Canonical core: null-normalised, key-sorted by hashContent. Provenance is
 *  EXCLUDED (mirrors the F22/F23/F24 convention). */
function hashableCore(core: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(core)) out[k] = v === undefined ? null : v;
  return out;
}

function build(issues: readonly BusinessIssue[]): BusinessValidationResult {
  return Object.freeze({
    ok: issues.length === 0,
    errors: issues.map((i) => `${i.code} (${i.path}): ${i.message}`),
    issues: Object.freeze(issues.map((i) => Object.freeze({ ...i }))) as readonly BusinessIssue[],
    validatorVersion: BUSINESS_VALIDATOR_VERSION,
  });
}

function failOne(code: BusinessIssueCode, path: string, message: string): BusinessValidationResult {
  return build([{ code, path, message }]);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

function pushMetadata(issues: BusinessIssue[], m: unknown): void {
  const mp = metadataProblem(m);
  if (mp) issues.push({ code: "BUSINESS_METADATA_INVALID", path: "metadata", message: mp });
}

function pushProvenance(issues: BusinessIssue[], p: unknown): void {
  if (!p) {
    issues.push({ code: "BUSINESS_PROVENANCE_INVALID", path: "provenance", message: "provenance is REQUIRED (F16 single authority)" });
    return;
  }
  const pv = validateProvenance(p);
  if (!pv.ok) issues.push({ code: "BUSINESS_PROVENANCE_INVALID", path: "provenance", message: `provenance rejected by the F16 authority: ${String(pv.errors[0])}` });
}

function pushHash(issues: BusinessIssue[], hash: unknown, core: () => Record<string, unknown>): void {
  if (!isStr(hash) || !/^[0-9a-f]{64}$/.test(hash)) {
    issues.push({ code: "BUSINESS_HASH_INVALID", path: "contentHash", message: "contentHash must be a 64-char lowercase sha256 hex" });
    return;
  }
  try {
    if (hashContent(core()) !== hash) issues.push({ code: "BUSINESS_HASH_MISMATCH", path: "contentHash", message: "contentHash does not bind the canonical business content" });
  } catch {
    issues.push({ code: "BUSINESS_NOT_SERIALIZABLE", path: "$", message: "business contract contains a value that cannot be canonicalized deterministically" });
  }
}

function pushWholeSerializable(issues: BusinessIssue[], v: unknown): void {
  if (!isSerializable(v)) issues.push({ code: "BUSINESS_NOT_SERIALIZABLE", path: "$", message: "the business contract contains a value that cannot survive JSON persistence (undefined/function/symbol/bigint or a cycle)" });
}

function pushTenant(issues: BusinessIssue[], tenantId: unknown): void {
  if (tenantId === undefined || tenantId === null || tenantId === "") {
    issues.push({ code: "BUSINESS_TENANT_MISSING", path: "tenantId", message: "tenantId is REQUIRED and non-empty (reuses the existing tenant convention, fail-closed, §12)" });
  } else if (!isTenantToken(tenantId)) {
    issues.push({ code: "BUSINESS_TENANT_INVALID", path: "tenantId", message: "tenantId must be a non-empty whitespace-free token" });
  }
}

function pushVersion(issues: BusinessIssue[], version: unknown): void {
  if (version === undefined || version === null || version === "") {
    issues.push({ code: "BUSINESS_VERSION_MISSING", path: "version", message: "version is REQUIRED (§21)" });
  } else if (!SUPPORTED_BUSINESS_SCHEMA_VERSIONS.includes(version as string)) {
    issues.push({ code: "BUSINESS_SCHEMA_VERSION_UNSUPPORTED", path: "version", message: `unknown business schema version (supported: ${SUPPORTED_BUSINESS_SCHEMA_VERSIONS.join(",")})` });
  }
}

function pushStatus(issues: BusinessIssue[], status: unknown): void {
  if (!status || !BUSINESS_STATUSES.includes(status as BusinessStatus)) {
    issues.push({ code: "BUSINESS_STATUS_INVALID", path: "status", message: `status must be one of ${BUSINESS_STATUSES.join(",")}` });
  }
}

/* ------------------------------- builders ------------------------------- */

/**
 * Assemble a deterministic, immutable BusinessParty envelope (§5). It performs NO
 * db access, NO IO — it normalizes + hashes + freezes. Absent fields stay UNKNOWN;
 * an unknown type/status/version/tenant fails closed.
 */
export function buildBusinessParty(request: BusinessPartyRequest = {}): BusinessBuildResult<BusinessParty> {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return { ok: false, value: null, issues: [{ code: "BUSINESS_REQUEST_INVALID", path: "request", message: "business party request must be an object" }] };
  }
  const issues: BusinessIssue[] = [];

  pushTenant(issues, request.tenantId);

  const partyType = request.partyType as BusinessPartyType;
  if (!partyType || !PARTY_TYPES.includes(partyType)) {
    issues.push({ code: "BUSINESS_PARTY_TYPE_INVALID", path: "partyType", message: `partyType must be one of ${PARTY_TYPES.join(",")}` });
  }

  const displayName = isLabelOrUnknown(request.displayName) ? (request.displayName as string) : UNKNOWN;

  const status = (request.status ?? "DRAFT") as BusinessStatus;
  pushStatus(issues, status);

  const version = request.version ?? BUSINESS_SCHEMA_VERSION;
  pushVersion(issues, version);

  const metadata = request.metadata ?? {};
  pushMetadata(issues, metadata);

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(undefined, request.provenance);
  const contentHash = hashContent({ tenantId: request.tenantId, partyType, displayName, status, version, metadata });
  const party: BusinessParty = {
    partyId: `party_${contentHash.slice(0, 16)}`,
    tenantId: request.tenantId as string,
    partyType,
    displayName,
    status,
    version,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as BusinessMetadata,
    contentHash,
  };

  const check = validateBusinessParty(party);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(party), issues: [] };
}

/**
 * Associate a business role onto a VALIDATED Party (§6). Reads sourcePartyId +
 * tenantId FROM the validated Party (never the request). An overriding tenantId
 * that differs from the party's tenant fails closed (cross-tenant, §12).
 */
export function buildBusinessPartyRole(party: unknown, request: BusinessPartyRoleRequest = {}): BusinessBuildResult<BusinessPartyRole> {
  const gate = validateBusinessParty(party);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "BUSINESS_SOURCE_PARTY_INVALID" as const, path: String(i.path), message: `source BusinessParty rejected by validateBusinessParty: ${String(i.code)}` })) };
  }
  const source = party as BusinessParty;
  const issues: BusinessIssue[] = [];

  const roleType = request.roleType as BusinessPartyRoleType;
  if (!roleType || !PARTY_ROLES.includes(roleType)) {
    issues.push({ code: "BUSINESS_ROLE_TYPE_INVALID", path: "roleType", message: `roleType must be one of ${PARTY_ROLES.join(",")}` });
  }

  const tenantId = request.tenantId === undefined ? source.tenantId : request.tenantId;
  pushTenant(issues, tenantId);
  if (isTenantToken(tenantId) && tenantId !== source.tenantId) {
    issues.push({ code: "BUSINESS_CROSS_TENANT", path: "tenantId", message: "a role cannot bind a party across tenants (§12)" });
  }

  const version = request.version ?? source.version;
  pushVersion(issues, version);

  const metadata = request.metadata ?? {};
  pushMetadata(issues, metadata);

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(source.provenance, request.provenance);
  const contentHash = hashContent({ tenantId, sourcePartyId: source.partyId, roleType, version, metadata });
  const role: BusinessPartyRole = {
    roleId: `role_${contentHash.slice(0, 16)}`,
    tenantId: tenantId as string,
    sourcePartyId: source.partyId,
    roleType,
    version,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as BusinessMetadata,
    contentHash,
  };

  const check = validateBusinessPartyRole(role);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(role), issues: [] };
}

/** Assemble a deterministic BusinessItem (PRODUCT | SERVICE) envelope (§8). No
 *  pricing/stock/accounting is performed or modeled. */
export function buildBusinessItem(request: BusinessItemRequest = {}): BusinessBuildResult<BusinessItem> {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    return { ok: false, value: null, issues: [{ code: "BUSINESS_REQUEST_INVALID", path: "request", message: "business item request must be an object" }] };
  }
  const issues: BusinessIssue[] = [];

  pushTenant(issues, request.tenantId);

  const itemType = request.itemType as BusinessItemType;
  if (!itemType || !BUSINESS_ITEM_TYPES.includes(itemType)) {
    issues.push({ code: "BUSINESS_ITEM_TYPE_INVALID", path: "itemType", message: `itemType must be one of ${BUSINESS_ITEM_TYPES.join(",")}` });
  }

  if (!isLabelOrUnknown(request.label)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "label", message: "label is required (a non-empty string; UNKNOWN is allowed)" });
  const label = isLabelOrUnknown(request.label) ? (request.label as string) : UNKNOWN;
  const reference = isStr(request.reference) ? (request.reference as string) : UNKNOWN;
  const unit = isStr(request.unit) ? (request.unit as string) : UNKNOWN;
  const description = isStr(request.description) ? (request.description as string) : UNKNOWN;

  const status = (request.status ?? "DRAFT") as BusinessStatus;
  pushStatus(issues, status);

  const version = request.version ?? BUSINESS_SCHEMA_VERSION;
  pushVersion(issues, version);

  const metadata = request.metadata ?? {};
  pushMetadata(issues, metadata);

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(undefined, request.provenance);
  const contentHash = hashContent({ tenantId: request.tenantId, itemType, label, reference, unit, description, status, version, metadata });
  const item: BusinessItem = {
    itemId: `item_${contentHash.slice(0, 16)}`,
    tenantId: request.tenantId as string,
    itemType,
    label,
    reference,
    unit,
    description,
    status,
    version,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as BusinessMetadata,
    contentHash,
  };

  const check = validateBusinessItem(item);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(item), issues: [] };
}

/**
 * Assemble a deterministic CommercialDocument (§9). Traceability is bound FROM
 * validated sources: the counterpartyId + tenant come from a validated Party;
 * each line's itemId/unit are read from a VALIDATED BusinessItem, and any item
 * whose tenant differs from the counterparty's fails closed (cross-tenant §12).
 * sourceDocumentId is an EXPLICIT relation (QUOTE->ORDER->INVOICE), not a workflow.
 */
export function buildCommercialDocument(counterparty: unknown, lineInputs: readonly CommercialDocumentLineRequest[] = [], request: CommercialDocumentRequest = {}): BusinessBuildResult<CommercialDocument> {
  const gate = validateBusinessParty(counterparty);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "BUSINESS_SOURCE_PARTY_INVALID" as const, path: String(i.path), message: `source counterparty BusinessParty rejected by validateBusinessParty: ${String(i.code)}` })) };
  }
  const party = counterparty as BusinessParty;
  const tenantId = party.tenantId;
  const issues: BusinessIssue[] = [];

  const documentType = request.documentType as CommercialDocumentType;
  if (!documentType || !COMMERCIAL_DOCUMENT_TYPES.includes(documentType)) {
    issues.push({ code: "BUSINESS_DOCUMENT_TYPE_INVALID", path: "documentType", message: `documentType must be one of ${COMMERCIAL_DOCUMENT_TYPES.join(",")}` });
  }

  if (!Array.isArray(lineInputs)) {
    issues.push({ code: "BUSINESS_LINES_INVALID", path: "lines", message: "lines must be an array" });
  }
  const lines: CommercialDocumentLine[] = [];
  if (Array.isArray(lineInputs)) {
    for (let i = 0; i < lineInputs.length; i += 1) {
      const p = `lines(${i})`;
      const raw = lineInputs[i] as CommercialDocumentLineRequest;
      const itemGate = validateBusinessItem(raw?.item);
      if (!itemGate.ok) {
        issues.push({ code: "BUSINESS_LINE_INVALID", path: `${p}.item`, message: `line item rejected by validateBusinessItem: ${String(itemGate.issues[0]?.code ?? "invalid")}` });
        continue;
      }
      const item = raw.item as BusinessItem;
      if (item.tenantId !== tenantId) {
        issues.push({ code: "BUSINESS_CROSS_TENANT", path: `${p}.item`, message: "a document cannot mix items across tenants (§12)" });
        continue;
      }
      const quantity = raw.quantity === undefined ? 1 : raw.quantity;
      if (!isQuantity(quantity)) {
        issues.push({ code: "BUSINESS_QUANTITY_INVALID", path: `${p}.quantity`, message: "quantity must be a positive finite number" });
        continue;
      }
      const unit = isStr(raw.unit) ? (raw.unit as string) : item.unit;
      const lineCore = hashContent({ documentTenant: tenantId, itemId: item.itemId, quantity, unit });
      lines.push({ lineId: `line_${lineCore.slice(0, 12)}`, itemId: item.itemId, quantity, unit });
    }
  }

  const sourceDocumentId = request.sourceDocumentId === undefined ? null : request.sourceDocumentId;
  if (!(sourceDocumentId === null || isIdToken(sourceDocumentId))) {
    issues.push({ code: "BUSINESS_SOURCE_DOCUMENT_ID_INVALID", path: "sourceDocumentId", message: "sourceDocumentId must be a non-empty opaque token or null (§9)" });
  }

  const status = (request.status ?? "DRAFT") as BusinessStatus;
  pushStatus(issues, status);

  const version = request.version ?? party.version;
  pushVersion(issues, version);

  const metadata = request.metadata ?? {};
  pushMetadata(issues, metadata);

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(party.provenance, request.provenance);
  const cleanLines = lines.map((l) => ({ lineId: l.lineId, itemId: l.itemId, quantity: l.quantity, unit: l.unit }));
  const contentHash = hashContent({ tenantId, documentType, counterpartyId: party.partyId, lines: cleanLines, sourceDocumentId, status, version, metadata });
  const doc: CommercialDocument = {
    documentId: `cdoc_${contentHash.slice(0, 16)}`,
    tenantId,
    documentType,
    counterpartyId: party.partyId,
    lines: deepFreeze(cleanLines) as readonly CommercialDocumentLine[],
    sourceDocumentId,
    status,
    version,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as BusinessMetadata,
    contentHash,
  };

  const check = validateCommercialDocument(doc);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(doc), issues: [] };
}

/**
 * Assemble a deterministic ProductionOrder FROM a VALIDATED BusinessItem (§10).
 * itemId + tenant are read from the validated item (cross-tenant impossible by
 * construction). quantity/unit describe WHAT to produce; NO scheduling/execution.
 */
export function buildProductionOrder(item: unknown, request: ProductionOrderRequest = {}): BusinessBuildResult<ProductionOrder> {
  const gate = validateBusinessItem(item);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "BUSINESS_SOURCE_ITEM_INVALID" as const, path: String(i.path), message: `source BusinessItem rejected by validateBusinessItem: ${String(i.code)}` })) };
  }
  const source = item as BusinessItem;
  const issues: BusinessIssue[] = [];

  const quantity = request.quantity === undefined ? 1 : request.quantity;
  if (!isQuantity(quantity)) issues.push({ code: "BUSINESS_QUANTITY_INVALID", path: "quantity", message: "production quantity must be a positive finite number" });

  const unit = isStr(request.unit) ? (request.unit as string) : source.unit;

  const sourceDocumentId = request.sourceDocumentId === undefined ? null : request.sourceDocumentId;
  if (!(sourceDocumentId === null || isIdToken(sourceDocumentId))) {
    issues.push({ code: "BUSINESS_SOURCE_DOCUMENT_ID_INVALID", path: "sourceDocumentId", message: "sourceDocumentId must be a non-empty opaque token or null (§10)" });
  }

  const status = (request.status ?? "DRAFT") as BusinessStatus;
  pushStatus(issues, status);

  const version = request.version ?? source.version;
  pushVersion(issues, version);

  const metadata = request.metadata ?? {};
  pushMetadata(issues, metadata);

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(source.provenance, request.provenance);
  const contentHash = hashContent({ tenantId: source.tenantId, itemId: source.itemId, quantity, unit, sourceDocumentId, status, version, metadata });
  const order: ProductionOrder = {
    orderId: `prodorder_${contentHash.slice(0, 16)}`,
    tenantId: source.tenantId,
    itemId: source.itemId,
    quantity,
    unit,
    sourceDocumentId,
    status,
    version,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as BusinessMetadata,
    contentHash,
  };

  const check = validateProductionOrder(order);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(order), issues: [] };
}

/**
 * Assemble a deterministic WorkItem FROM a VALIDATED ProductionOrder (§10).
 * productionOrderId + tenant are read from the validated order. resourceReferences
 * NAME targets by opaque id; NO machine/worker/scheduler is contacted. `sequence`
 * is a caller-provided index, never a scheduling decision.
 */
export function buildWorkItem(order: unknown, request: WorkItemRequest = {}): BusinessBuildResult<WorkItem> {
  const gate = validateProductionOrder(order);
  if (!gate.ok) {
    return { ok: false, value: null, issues: gate.issues.map((i) => ({ code: "BUSINESS_SOURCE_ORDER_INVALID" as const, path: String(i.path), message: `source ProductionOrder rejected by validateProductionOrder: ${String(i.code)}` })) };
  }
  const source = order as ProductionOrder;
  const tenantId = source.tenantId;
  const issues: BusinessIssue[] = [];

  if (!isLabelOrUnknown(request.label)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "label", message: "work item label is required (a non-empty string; UNKNOWN is allowed)" });
  const label = isLabelOrUnknown(request.label) ? (request.label as string) : UNKNOWN;

  const sequence = request.sequence === undefined ? 0 : request.sequence;
  if (!isSequence(sequence)) issues.push({ code: "BUSINESS_SEQUENCE_INVALID", path: "sequence", message: "sequence must be a non-negative integer" });

  const status = (request.status ?? "DRAFT") as BusinessStatus;
  pushStatus(issues, status);

  const refsIn = request.resourceReferences ?? [];
  if (!Array.isArray(refsIn)) {
    issues.push({ code: "BUSINESS_RESOURCES_INVALID", path: "resourceReferences", message: "resourceReferences must be an array" });
  }
  const resourceReferences: BusinessResourceReference[] = [];
  if (Array.isArray(refsIn)) {
    for (let i = 0; i < refsIn.length; i += 1) {
      const r = refsIn[i] as { kind?: string; targetId?: string };
      if (!isIdToken(r?.targetId)) {
        issues.push({ code: "BUSINESS_RESOURCE_INVALID", path: `resourceReferences(${i}).targetId`, message: "resource targetId must be a non-empty opaque token (never resolved here, §10)" });
        continue;
      }
      const kind = isStr(r?.kind) ? (r.kind as string) : UNKNOWN;
      const refCore = hashContent({ tenantId, productionOrderId: source.orderId, kind, targetId: r.targetId });
      resourceReferences.push({ referenceId: `resref_${refCore.slice(0, 12)}`, tenantId, kind, targetId: r.targetId as string });
    }
  }

  const version = request.version ?? source.version;
  pushVersion(issues, version);

  const metadata = request.metadata ?? {};
  pushMetadata(issues, metadata);

  if (issues.length > 0) return { ok: false, value: null, issues };

  const provenance = lineageProvenance(source.provenance, request.provenance);
  const cleanRefs = resourceReferences.map((r) => ({ referenceId: r.referenceId, tenantId: r.tenantId, kind: r.kind, targetId: r.targetId }));
  const contentHash = hashContent({ tenantId, productionOrderId: source.orderId, label, sequence, status, resourceReferences: cleanRefs, version, metadata });
  const work: WorkItem = {
    workItemId: `workitem_${contentHash.slice(0, 16)}`,
    tenantId,
    productionOrderId: source.orderId,
    label,
    sequence,
    status,
    resourceReferences: deepFreeze(cleanRefs) as readonly BusinessResourceReference[],
    version,
    provenance: deepFreeze(provenance),
    metadata: deepFreeze({ ...metadata }) as BusinessMetadata,
    contentHash,
  };

  const check = validateWorkItem(work);
  if (!check.ok) return { ok: false, value: null, issues: check.issues };
  return { ok: true, value: deepFreeze(work), issues: [] };
}

/* ------------------------------ validation ------------------------------ */

/** Fail-closed validation of a BusinessParty contract (§5/§14). */
export function validateBusinessParty(input: unknown): BusinessValidationResult {
  const issues: BusinessIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failOne("BUSINESS_NOT_OBJECT", "$", "a business party must be a non-null, non-array object");
  }
  const v = input as Partial<BusinessParty>;
  if (!isIdToken(v.partyId)) issues.push({ code: "BUSINESS_ID_INVALID", path: "partyId", message: "partyId must be a non-empty token" });
  pushTenant(issues, v.tenantId);
  if (!v.partyType || !PARTY_TYPES.includes(v.partyType)) issues.push({ code: "BUSINESS_PARTY_TYPE_INVALID", path: "partyType", message: `partyType must be one of ${PARTY_TYPES.join(",")}` });
  if (!isLabelOrUnknown(v.displayName)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "displayName", message: "displayName must be a non-empty string (UNKNOWN allowed)" });
  pushStatus(issues, v.status);
  pushVersion(issues, v.version);
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ tenantId: v.tenantId, partyType: v.partyType, displayName: v.displayName, status: v.status, version: v.version, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a BusinessPartyRole association (§6/§14). */
export function validateBusinessPartyRole(input: unknown): BusinessValidationResult {
  const issues: BusinessIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failOne("BUSINESS_NOT_OBJECT", "$", "a business party role must be a non-null, non-array object");
  }
  const v = input as Partial<BusinessPartyRole>;
  if (!isIdToken(v.roleId)) issues.push({ code: "BUSINESS_ID_INVALID", path: "roleId", message: "roleId must be a non-empty token" });
  pushTenant(issues, v.tenantId);
  if (!isIdToken(v.sourcePartyId)) issues.push({ code: "BUSINESS_SOURCE_PARTY_ID_MISSING", path: "sourcePartyId", message: "sourcePartyId is required (a role must trace to a Party, §16)" });
  if (!v.roleType || !PARTY_ROLES.includes(v.roleType)) issues.push({ code: "BUSINESS_ROLE_TYPE_INVALID", path: "roleType", message: `roleType must be one of ${PARTY_ROLES.join(",")}` });
  pushVersion(issues, v.version);
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ tenantId: v.tenantId, sourcePartyId: v.sourcePartyId, roleType: v.roleType, version: v.version, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a BusinessItem contract (§8/§14). */
export function validateBusinessItem(input: unknown): BusinessValidationResult {
  const issues: BusinessIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failOne("BUSINESS_NOT_OBJECT", "$", "a business item must be a non-null, non-array object");
  }
  const v = input as Partial<BusinessItem>;
  if (!isIdToken(v.itemId)) issues.push({ code: "BUSINESS_ID_INVALID", path: "itemId", message: "itemId must be a non-empty token" });
  pushTenant(issues, v.tenantId);
  if (!v.itemType || !BUSINESS_ITEM_TYPES.includes(v.itemType)) issues.push({ code: "BUSINESS_ITEM_TYPE_INVALID", path: "itemType", message: `itemType must be one of ${BUSINESS_ITEM_TYPES.join(",")}` });
  if (!isLabelOrUnknown(v.label)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "label", message: "label must be a non-empty string (UNKNOWN allowed)" });
  if (!isLabelOrUnknown(v.reference)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "reference", message: "reference must be a non-empty string (UNKNOWN allowed)" });
  if (!isLabelOrUnknown(v.unit)) issues.push({ code: "BUSINESS_UNIT_INVALID", path: "unit", message: "unit must be a non-empty string (UNKNOWN allowed)" });
  if (!isLabelOrUnknown(v.description)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "description", message: "description must be a non-empty string (UNKNOWN allowed)" });
  pushStatus(issues, v.status);
  pushVersion(issues, v.version);
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ tenantId: v.tenantId, itemType: v.itemType, label: v.label, reference: v.reference, unit: v.unit, description: v.description, status: v.status, version: v.version, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a CommercialDocument contract (§9/§14). */
export function validateCommercialDocument(input: unknown): BusinessValidationResult {
  const issues: BusinessIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failOne("BUSINESS_NOT_OBJECT", "$", "a commercial document must be a non-null, non-array object");
  }
  const v = input as Partial<CommercialDocument>;
  if (!isIdToken(v.documentId)) issues.push({ code: "BUSINESS_ID_INVALID", path: "documentId", message: "documentId must be a non-empty token" });
  pushTenant(issues, v.tenantId);
  if (!v.documentType || !COMMERCIAL_DOCUMENT_TYPES.includes(v.documentType)) issues.push({ code: "BUSINESS_DOCUMENT_TYPE_INVALID", path: "documentType", message: `documentType must be one of ${COMMERCIAL_DOCUMENT_TYPES.join(",")}` });
  if (!isIdToken(v.counterpartyId)) issues.push({ code: "BUSINESS_SOURCE_PARTY_ID_MISSING", path: "counterpartyId", message: "counterpartyId is required (a document must trace to a Party, §16)" });
  if (v.lines !== undefined && v.lines !== null) {
    if (!Array.isArray(v.lines)) issues.push({ code: "BUSINESS_LINES_INVALID", path: "lines", message: "lines must be an array" });
    else {
      for (let i = 0; i < v.lines.length; i += 1) {
        const l = v.lines[i] as Partial<CommercialDocumentLine> | undefined;
        const p = `lines(${i})`;
        if (!l || typeof l !== "object" || Array.isArray(l)) { issues.push({ code: "BUSINESS_LINE_INVALID", path: p, message: "each line must be an object" }); continue; }
        if (!isIdToken(l.lineId)) issues.push({ code: "BUSINESS_LINE_INVALID", path: `${p}.lineId`, message: "lineId must be a non-empty token" });
        if (!isIdToken(l.itemId)) issues.push({ code: "BUSINESS_SOURCE_ITEM_ID_MISSING", path: `${p}.itemId`, message: "a line must reference a non-empty itemId (§16)" });
        if (!isQuantity(l.quantity)) issues.push({ code: "BUSINESS_QUANTITY_INVALID", path: `${p}.quantity`, message: "quantity must be a positive finite number" });
        if (!isLabelOrUnknown(l.unit)) issues.push({ code: "BUSINESS_UNIT_INVALID", path: `${p}.unit`, message: "unit must be a non-empty string (UNKNOWN allowed)" });
      }
    }
  }
  if (!(v.sourceDocumentId === null || v.sourceDocumentId === undefined || isIdToken(v.sourceDocumentId))) {
    issues.push({ code: "BUSINESS_SOURCE_DOCUMENT_ID_INVALID", path: "sourceDocumentId", message: "sourceDocumentId must be a non-empty opaque token or null" });
  }
  pushStatus(issues, v.status);
  pushVersion(issues, v.version);
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({
      tenantId: v.tenantId,
      documentType: v.documentType,
      counterpartyId: v.counterpartyId,
      lines: (v.lines ?? []).map((l) => ({ lineId: l.lineId, itemId: l.itemId, quantity: l.quantity ?? null, unit: l.unit })),
      sourceDocumentId: v.sourceDocumentId ?? null,
      status: v.status,
      version: v.version,
      metadata: v.metadata,
    }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a ProductionOrder contract (§10/§14). */
export function validateProductionOrder(input: unknown): BusinessValidationResult {
  const issues: BusinessIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failOne("BUSINESS_NOT_OBJECT", "$", "a production order must be a non-null, non-array object");
  }
  const v = input as Partial<ProductionOrder>;
  if (!isIdToken(v.orderId)) issues.push({ code: "BUSINESS_ID_INVALID", path: "orderId", message: "orderId must be a non-empty token" });
  pushTenant(issues, v.tenantId);
  if (!isIdToken(v.itemId)) issues.push({ code: "BUSINESS_SOURCE_ITEM_ID_MISSING", path: "itemId", message: "itemId is required (a production order must trace to a BusinessItem, §10/§16)" });
  if (!isQuantity(v.quantity)) issues.push({ code: "BUSINESS_QUANTITY_INVALID", path: "quantity", message: "quantity must be a positive finite number" });
  if (!isLabelOrUnknown(v.unit)) issues.push({ code: "BUSINESS_UNIT_INVALID", path: "unit", message: "unit must be a non-empty string (UNKNOWN allowed)" });
  if (!(v.sourceDocumentId === null || v.sourceDocumentId === undefined || isIdToken(v.sourceDocumentId))) {
    issues.push({ code: "BUSINESS_SOURCE_DOCUMENT_ID_INVALID", path: "sourceDocumentId", message: "sourceDocumentId must be a non-empty opaque token or null" });
  }
  pushStatus(issues, v.status);
  pushVersion(issues, v.version);
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({ tenantId: v.tenantId, itemId: v.itemId, quantity: v.quantity ?? null, unit: v.unit, sourceDocumentId: v.sourceDocumentId ?? null, status: v.status, version: v.version, metadata: v.metadata }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}

/** Fail-closed validation of a WorkItem contract (§10/§14). */
export function validateWorkItem(input: unknown): BusinessValidationResult {
  const issues: BusinessIssue[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return failOne("BUSINESS_NOT_OBJECT", "$", "a work item must be a non-null, non-array object");
  }
  const v = input as Partial<WorkItem>;
  if (!isIdToken(v.workItemId)) issues.push({ code: "BUSINESS_ID_INVALID", path: "workItemId", message: "workItemId must be a non-empty token" });
  pushTenant(issues, v.tenantId);
  if (!isIdToken(v.productionOrderId)) issues.push({ code: "BUSINESS_SOURCE_ORDER_ID_MISSING", path: "productionOrderId", message: "productionOrderId is required (a work item must trace to a ProductionOrder, §10/§16)" });
  if (!isLabelOrUnknown(v.label)) issues.push({ code: "BUSINESS_LABEL_INVALID", path: "label", message: "label must be a non-empty string (UNKNOWN allowed)" });
  if (!isSequence(v.sequence)) issues.push({ code: "BUSINESS_SEQUENCE_INVALID", path: "sequence", message: "sequence must be a non-negative integer" });
  pushStatus(issues, v.status);
  if (v.resourceReferences !== undefined && v.resourceReferences !== null) {
    if (!Array.isArray(v.resourceReferences)) issues.push({ code: "BUSINESS_RESOURCES_INVALID", path: "resourceReferences", message: "resourceReferences must be an array" });
    else {
      for (let i = 0; i < v.resourceReferences.length; i += 1) {
        const r = v.resourceReferences[i] as Partial<BusinessResourceReference> | undefined;
        const p = `resourceReferences(${i})`;
        if (!r || typeof r !== "object" || Array.isArray(r)) { issues.push({ code: "BUSINESS_RESOURCE_INVALID", path: p, message: "each resource reference must be an object" }); continue; }
        if (!isIdToken(r.referenceId)) issues.push({ code: "BUSINESS_RESOURCE_INVALID", path: `${p}.referenceId`, message: "referenceId must be a non-empty token" });
        if (!isTenantToken(r.tenantId)) issues.push({ code: "BUSINESS_TENANT_INVALID", path: `${p}.tenantId`, message: "resource reference tenantId must be a non-empty token" });
        else if (isTenantToken(v.tenantId) && r.tenantId !== v.tenantId) issues.push({ code: "BUSINESS_CROSS_TENANT", path: `${p}.tenantId`, message: "a resource reference cannot cross tenants (§12)" });
        if (!isLabelOrUnknown(r.kind)) issues.push({ code: "BUSINESS_RESOURCE_INVALID", path: `${p}.kind`, message: "kind must be a non-empty string (UNKNOWN allowed)" });
        if (!isIdToken(r.targetId)) issues.push({ code: "BUSINESS_RESOURCE_INVALID", path: `${p}.targetId`, message: "targetId must be a non-empty opaque token (never resolved here)" });
      }
    }
  }
  pushVersion(issues, v.version);
  pushMetadata(issues, v.metadata);
  pushProvenance(issues, v.provenance);
  pushHash(issues, v.contentHash, () =>
    hashableCore({
      tenantId: v.tenantId,
      productionOrderId: v.productionOrderId,
      label: v.label,
      sequence: v.sequence ?? null,
      status: v.status,
      resourceReferences: (v.resourceReferences ?? []).map((r) => ({ referenceId: r.referenceId, tenantId: r.tenantId, kind: r.kind, targetId: r.targetId })),
      version: v.version,
      metadata: v.metadata,
    }),
  );
  pushWholeSerializable(issues, input);
  return build(issues);
}
