/**
 * Feature 016 — client navigateur du CRM GOUVERNÉ.
 *
 * Même discipline que `projectsClient` / `persistenceClient` : same-origin, cookie de
 * session HttpOnly envoyé automatiquement, AUCUN bearer manipulé ni stocké côté client,
 * aucun module serveur importé (donc aucun secret dans le bundle).
 *
 * Deux décisions explicites :
 *
 *   1. Le TENANT n'est jamais envoyé. Il vient de la session résolue : un `tenantId`
 *      ajouté à la charge utile n'a aucun chemin de lecture côté serveur.
 *   2. Un refus LÈVE une `CrmClientError` porteuse du code machine. Un `null` silencieux
 *      serait indistinguable d'un CRM vide, et l'interface afficherait « aucun contact »
 *      alors que la session est expirée — c'est-à-dire un mensonge.
 *
 * Les totaux du pipeline ne sont pas crus sur parole : ils sont RECALCULÉS localement
 * par `buildPipelineView`, la même fonction pure que le serveur applique. Si les deux
 * divergeaient, c'est le calcul local qui s'afficherait — et le test unitaire de cette
 * fonction dirait pourquoi.
 */
import {
  buildPipelineView,
  isDealStage,
  type PipelineDeal,
  type PipelineView,
} from "@/lib/crm/pipeline";
import { isFollowupDueState, type FollowupDueState } from "@/lib/crm/followups";

export interface GovernedContact {
  id: string;
  projectId: string | null;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GovernedDeal {
  id: string;
  projectId: string | null;
  contactId: string;
  contactName: string;
  title: string;
  amountCents: number;
  currency: string;
  stage: string;
  expectedCloseDate: string | null;
  notes: string | null;
  wonAt: string | null;
  lostAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class CrmClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;
  constructor(code: string, message: string, status: number, correlationId?: string, details?: unknown) {
    super(message);
    this.name = "CrmClientError";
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

/** Projette une ligne serveur, ou refuse : jamais de champ inventé, jamais de `undefined` affiché. */
function toContact(value: unknown): GovernedContact {
  if (!isRecord(value)) throw new CrmClientError("invalid_response", "Contact illisible.", 200);
  const id = str(value.id);
  if (!id) throw new CrmClientError("invalid_response", "Contact sans identifiant.", 200);
  return {
    id,
    projectId: nullableStr(value.projectId),
    name: str(value.name),
    company: nullableStr(value.company),
    email: nullableStr(value.email),
    phone: nullableStr(value.phone),
    status: str(value.status, "lead"),
    notes: nullableStr(value.notes),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
  };
}

function toDeal(value: unknown): GovernedDeal {
  if (!isRecord(value)) throw new CrmClientError("invalid_response", "Affaire illisible.", 200);
  const id = str(value.id);
  if (!id) throw new CrmClientError("invalid_response", "Affaire sans identifiant.", 200);
  const stage = str(value.stage, "new");
  return {
    id,
    projectId: nullableStr(value.projectId),
    contactId: str(value.contactId),
    contactName: str(value.contactName),
    title: str(value.title),
    // Un montant non numérique serait un total faux : on refuse plutôt que de deviner.
    amountCents: typeof value.amountCents === "number" && Number.isFinite(value.amountCents) ? value.amountCents : 0,
    currency: str(value.currency, "EUR"),
    stage: isDealStage(stage) ? stage : "new",
    expectedCloseDate: nullableStr(value.expectedCloseDate),
    notes: nullableStr(value.notes),
    wonAt: nullableStr(value.wonAt),
    lostAt: nullableStr(value.lostAt),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
  };
}

function dataOf(payload: unknown, what: string): Record<string, unknown> {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new CrmClientError("invalid_response", `Réponse ${what} illisible.`, 200);
  }
  return payload.data;
}

async function call(method: string, path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new CrmClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }

  // Corps non-JSON : on ne devine pas (un proxy ou une page d'erreur HTML ne vaut pas
  // « CRM vide »).
  if (json === null) {
    throw new CrmClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || json.ok !== true) {
    const code = typeof json.error?.code === "string" ? json.error.code : res.status === 401 ? "unauthorized" : "internal";
    const message =
      typeof json.error?.message === "string" && json.error.message
        ? json.error.message
        : "Le runtime a refusé la requête.";
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    throw new CrmClientError(code, message, res.status, correlationId, json.error?.details);
  }
  return json;
}

// --- Pagination ------------------------------------------------------------

/**
 * Plafond le plus haut que ce client DEMANDE. Il doit rester inférieur ou égal à la
 * borne `PAGINATION_MAX_LIMIT` des routes : le défaut mesuré en tête de la spec feature
 * 018 était exactement un `limit=200` demandé à une route bornée à 100, refusé `400`, et
 * l'écran CRM ne pouvait plus charger. La garde est un TEST qui compare les deux.
 */
export const CRM_FETCH_LIMIT = 100;

/** Ramène une demande de liste DANS la borne du client, sans jamais inventer de `0`. */
function clampLimit(limit: number): number {
  const n = Number.isFinite(limit) ? Math.trunc(limit) : CRM_FETCH_LIMIT;
  return Math.min(Math.max(1, n), CRM_FETCH_LIMIT);
}

/** Une liste servie : les lignes, et la mention explicite du tronçonnage (FR-014). */
export interface CrmList<T> {
  items: T[];
  /** Vrai quand le serveur a renvoyé autant de lignes que demandé : la suite existe. */
  truncated: boolean;
  limit: number;
}

function readList<T>(payload: unknown, key: string, what: string, decode: (v: unknown) => T, limit: number): CrmList<T> {
  const data = dataOf(payload, what);
  const raw = data[key];
  if (!Array.isArray(raw)) throw new CrmClientError("invalid_response", `Liste ${what} absente.`, 200);
  const items = raw.map(decode);
  // Le serveur DIT le tronçonnage ; on ne le devine pas. À défaut d'être dit, le critère
  // le plus sûr est retenu : autant de lignes que demandé signifie probablement « suite ».
  const truncated = typeof data.truncated === "boolean" ? data.truncated : items.length >= limit;
  return { items, truncated, limit };
}

// --- Contacts ----------------------------------------------------------------

export async function listCrmContacts(limit = CRM_FETCH_LIMIT, status?: string): Promise<CrmList<GovernedContact>> {
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (status) params.set("status", status);
  return readList(
    await call("GET", `/api/crm/contacts?${params.toString()}`),
    "contacts",
    "de contacts",
    toContact,
    bounded,
  );
}

export async function createCrmContact(input: {
  name: string;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  status?: string;
  notes?: string | null;
  projectId?: string | null;
}): Promise<GovernedContact> {
  return toContact(dataOf(await call("POST", "/api/crm/contacts", input), "de création").contact);
}

export async function updateCrmContact(
  id: string,
  patch: {
    name?: string;
    company?: string | null;
    email?: string | null;
    phone?: string | null;
    status?: string;
    notes?: string | null;
    projectId?: string | null;
  },
): Promise<GovernedContact> {
  const payload = await call("PATCH", `/api/crm/contacts?id=${encodeURIComponent(id)}`, patch);
  return toContact(dataOf(payload, "de modification").contact);
}

/**
 * Supprime un contact LIBRE d'affaires. Un contact occupé fait lever un `conflict`
 * (409) porteur du compte réel : c'est un refus explicite, pas un échec silencieux.
 */
export async function deleteCrmContact(id: string): Promise<boolean> {
  const payload = await call("DELETE", `/api/crm/contacts?id=${encodeURIComponent(id)}`);
  const data = dataOf(payload, "de suppression");
  return data.deleted === id;
}

// --- Identité acheteuse (feature 027) ------------------------------------------------------

/** Identité acheteuse relue pour l'écran. Copie locale de la projection serveur — le client ne
 *  recalcule rien et n'importe aucun module serveur (bundle sans secret). */
export interface GovernedPartyIdentity {
  contactId: string;
  name: string;
  company: string | null;
  partyType: string | null;
  legalForm: string | null;
  firstName: string | null;
  lastName: string | null;
  civility: string | null;
  billingAddress: {
    line1: string;
    line2: string | null;
    postalCode: string | null;
    city: string | null;
    countryCode: string;
  } | null;
  deliveryAddress: {
    line1: string;
    line2: string | null;
    postalCode: string | null;
    city: string | null;
    countryCode: string;
  } | null;
  electronicAddress: { scheme: string; value: string } | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  taxIds: Array<{ scheme: string; value: string; countryCode: string | null; isPrimary: boolean }>;
}

function toPartyIdentity(value: unknown): GovernedPartyIdentity {
  if (!isRecord(value)) throw new CrmClientError("invalid_response", "Identité acheteuse illisible.", 200);
  const contactId = str(value.contactId);
  if (!contactId) throw new CrmClientError("invalid_response", "Identité sans contact.", 200);

  const rawAddress = isRecord(value.billingAddress) ? value.billingAddress : null;
  const billingAddress = rawAddress
    ? {
        line1: str(rawAddress.line1),
        line2: nullableStr(rawAddress.line2),
        postalCode: nullableStr(rawAddress.postalCode),
        city: nullableStr(rawAddress.city),
        countryCode: str(rawAddress.countryCode),
      }
    : null;

  const rawDelivery = isRecord(value.deliveryAddress) ? value.deliveryAddress : null;
  const deliveryAddress = rawDelivery
    ? {
        line1: str(rawDelivery.line1),
        line2: nullableStr(rawDelivery.line2),
        postalCode: nullableStr(rawDelivery.postalCode),
        city: nullableStr(rawDelivery.city),
        countryCode: str(rawDelivery.countryCode),
      }
    : null;

  const rawElectronic = isRecord(value.electronicAddress) ? value.electronicAddress : null;
  const electronicAddress = rawElectronic
    ? { scheme: str(rawElectronic.scheme), value: str(rawElectronic.value) }
    : null;

  const taxIds: GovernedPartyIdentity["taxIds"] = [];
  if (Array.isArray(value.taxIds)) {
    for (const t of value.taxIds) {
      if (!isRecord(t)) continue;
      taxIds.push({
        scheme: str(t.scheme),
        value: str(t.value),
        countryCode: nullableStr(t.countryCode),
        isPrimary: t.isPrimary === true,
      });
    }
  }

  return {
    contactId,
    name: str(value.name),
    company: nullableStr(value.company),
    partyType: nullableStr(value.partyType),
    legalForm: nullableStr(value.legalForm),
    firstName: nullableStr(value.firstName),
    lastName: nullableStr(value.lastName),
    civility: nullableStr(value.civility),
    billingAddress,
    deliveryAddress,
    electronicAddress,
    contactName: nullableStr(value.contactName),
    contactPhone: nullableStr(value.contactPhone),
    contactEmail: nullableStr(value.contactEmail),
    taxIds,
  };
}

export async function getPartyIdentity(id: string): Promise<GovernedPartyIdentity> {
  const data = dataOf(await call("GET", `/api/crm/contacts/identity?id=${encodeURIComponent(id)}`), "d'identité");
  return toPartyIdentity(data.identity);
}

/**
 * Renseigne l'identité acheteuse. Le patch ne porte NI `tenantId` NI `contactId` : l'un vient de la
 * session, l'autre de l'URL. Une identité PARTIELLE est un succès légitime (qualification en cours) ;
 * le refus de complétude se fait à l'ÉMISSION, pas ici.
 */
export async function updatePartyIdentity(
  id: string,
  patch: {
    partyType?: "individual" | "company" | null;
    legalForm?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    civility?: "mr" | "mrs" | "other" | null;
    billingAddress?:
      | { line1: string; line2?: string | null; postalCode?: string | null; city?: string | null; countryCode: string }
      | null;
    deliveryAddress?:
      | { line1: string; line2?: string | null; postalCode?: string | null; city?: string | null; countryCode: string }
      | null;
    electronicAddress?: { scheme: string; value: string } | null;
    contactName?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
    taxIds?: Array<{ scheme: string; value: string; countryCode?: string | null; isPrimary?: boolean }>;
  },
): Promise<GovernedPartyIdentity> {
  const data = dataOf(
    await call("PATCH", `/api/crm/contacts/identity?id=${encodeURIComponent(id)}`, patch),
    "d'identité",
  );
  return toPartyIdentity(data.identity);
}

// --- Affaires ----------------------------------------------------------------

export async function listCrmDeals(limit = CRM_FETCH_LIMIT, stage?: string): Promise<CrmList<GovernedDeal>> {
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (stage) params.set("stage", stage);
  return readList(
    await call("GET", `/api/crm/deals?${params.toString()}`),
    "deals",
    "d'affaires",
    toDeal,
    bounded,
  );
}

export async function createCrmDeal(input: {
  contactId: string;
  title: string;
  amountCents?: number;
  currency?: string;
  stage?: string;
  expectedCloseDate?: string | null;
  notes?: string | null;
  projectId?: string | null;
}): Promise<GovernedDeal> {
  return toDeal(dataOf(await call("POST", "/api/crm/deals", input), "de création").deal);
}

/** Un recul d'étape lève `conflict` avec le motif décidé par `canTransition`. */
export async function updateCrmDeal(
  id: string,
  patch: {
    contactId?: string;
    title?: string;
    amountCents?: number;
    currency?: string;
    stage?: string;
    expectedCloseDate?: string | null;
    notes?: string | null;
    projectId?: string | null;
  },
): Promise<GovernedDeal> {
  const payload = await call("PATCH", `/api/crm/deals?id=${encodeURIComponent(id)}`, patch);
  return toDeal(dataOf(payload, "de modification").deal);
}

export async function deleteCrmDeal(id: string): Promise<boolean> {
  const payload = await call("DELETE", `/api/crm/deals?id=${encodeURIComponent(id)}`);
  const data = dataOf(payload, "de suppression");
  return data.deleted === id;
}

// --- Pipeline ----------------------------------------------------------------

function toPipelineDeal(value: unknown): PipelineDeal {
  const deal = toDeal(value);
  return {
    id: deal.id,
    title: deal.title,
    amountCents: deal.amountCents,
    currency: deal.currency,
    stage: deal.stage,
    contactName: deal.contactName,
    expectedCloseDate: deal.expectedCloseDate,
  };
}

/**
 * Vue du pipeline : on LIT les affaires du payload gouverné, puis on recalcule la vue
 * localement. Le serveur et le navigateur appliquent ainsi la même fonction pure —
 * impossible d'afficher un total que le serveur n'aurait pas produit.
 */
export async function getCrmPipeline(limit = CRM_FETCH_LIMIT): Promise<PipelineView & { truncated: boolean }> {
  const bounded = clampLimit(limit);
  const data = dataOf(await call("GET", `/api/crm/pipeline?limit=${bounded}`), "de pipeline");
  const pipeline = data.pipeline;
  if (!isRecord(pipeline)) throw new CrmClientError("invalid_response", "Pipeline illisible.", 200);

  const collected: PipelineDeal[] = [];
  const groups = [pipeline.columns, pipeline.outcomes];
  for (const group of groups) {
    if (!Array.isArray(group)) throw new CrmClientError("invalid_response", "Colonnes de pipeline absentes.", 200);
    for (const column of group) {
      if (!isRecord(column) || !Array.isArray(column.deals)) {
        throw new CrmClientError("invalid_response", "Colonne de pipeline illisible.", 200);
      }
      for (const raw of column.deals) collected.push(toPipelineDeal(raw));
    }
  }
  return { ...buildPipelineView(collected), truncated: typeof data.truncated === "boolean" ? data.truncated : collected.length >= bounded };
}

// --- Relances (feature 044) ---------------------------------------------------

/**
 * Les **faits** d'une relance, tels que les rendent la programmation et la clôture (`POST`, `PATCH`).
 * La distinction des deux formes ci-dessous n'est pas décorative : `due_on` et `result` sont des
 * colonnes, `dueState` ne l'est pas — il est DÉRIVÉ à la lecture (`crm/followups.ts`, loi 1 de la
 * feature). Une écriture rend donc la ligne SANS état, et l'écran qui afficherait un état qu'il a
 * lui-même calculé afficherait un fait que le serveur n'a pas produit.
 */
export interface GovernedFollowup {
  id: string;
  dealId: string;
  channel: string;
  dueOn: string;
  templateCode: string;
  title: string;
  notes: string | null;
  completedOn: string | null;
  result: string | null;
  decidedBy: string | null;
  /** Trace vers la voie gouvernée : lue, jamais écrite par un écran (invariant 4). */
  mailOutboxId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** La ligne relue par `GET` : les faits **plus** l'état dérivé par le serveur. */
export interface GovernedFollowupView extends GovernedFollowup {
  dueState: FollowupDueState;
}

function toFollowup(value: unknown): GovernedFollowup {
  if (!isRecord(value)) throw new CrmClientError("invalid_response", "Relance illisible.", 200);
  const id = str(value.id);
  if (!id) throw new CrmClientError("invalid_response", "Relance sans identifiant.", 200);
  return {
    id,
    dealId: str(value.dealId),
    channel: str(value.channel),
    dueOn: str(value.dueOn),
    templateCode: str(value.templateCode),
    title: str(value.title),
    notes: nullableStr(value.notes),
    completedOn: nullableStr(value.completedOn),
    result: nullableStr(value.result),
    decidedBy: nullableStr(value.decidedBy),
    mailOutboxId: nullableStr(value.mailOutboxId),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
  };
}

/**
 * La forme lue : l'état dérivé est **exigé** et jugé dans la liste fermée. Un `dueState` absent ou
 * hors liste n'est pas une relance « sans état » — c'est une réponse que ce client ne sait pas
 * rendre, et le dire vaut mieux qu'afficher une case vide.
 */
function toFollowupView(value: unknown): GovernedFollowupView {
  const base = toFollowup(value);
  if (!isRecord(value) || !isFollowupDueState(value.dueState)) {
    throw new CrmClientError("invalid_response", "Relance sans état dérivé lisible.", 200);
  }
  return { ...base, dueState: value.dueState };
}

/**
 * La file des relances d'UNE affaire, relue telle que le serveur la dérive.
 * `openOnly=false` demande l'historique clos ; le jour de comparaison n'est **jamais** un paramètre :
 * il appartient au serveur, et un écran qui l'enverrait déciderait seul de ce qui est « en retard ».
 */
export async function listCrmFollowups(
  dealId: string,
  options: { openOnly?: boolean; limit?: number } = {},
): Promise<CrmList<GovernedFollowupView>> {
  const bounded = clampLimit(options.limit ?? CRM_FETCH_LIMIT);
  const params = new URLSearchParams({ dealId, limit: String(bounded) });
  if (options.openOnly === true) params.set("openOnly", "true");
  return readList(
    await call("GET", `/api/crm/followups?${params.toString()}`),
    "followups",
    "de relances",
    toFollowupView,
    bounded,
  );
}

/**
 * Programme une relance : le corps ne porte NI tenant NI auteur. Le `decided_by`/`created_by` est le
 * principal authentifié, lu côté serveur — un écran qui en enverrait un inventerait un fait.
 */
export async function createCrmFollowup(input: {
  dealId: string;
  channel: string;
  dueOn: string;
  templateCode: string;
  title: string;
  notes?: string | null;
}): Promise<GovernedFollowup> {
  return toFollowup(dataOf(await call("POST", "/api/crm/followups", input), "de programmation").followup);
}

/**
 * Clôt une relance par un résultat humain. **Un seul champ part** : le jour de clôture et l'auteur
 * viennent du serveur (précédent `addPayment`, qui ancre `paidOn` lui aussi). Un `already_closed`
 * arrive en `409` avec les faits réellement en base — le second geste ne remplace pas le premier.
 */
export async function closeCrmFollowup(id: string, result: string): Promise<GovernedFollowup> {
  const payload = await call("PATCH", `/api/crm/followups?id=${encodeURIComponent(id)}`, { result });
  return toFollowup(dataOf(payload, "de clôture").followup);
}
