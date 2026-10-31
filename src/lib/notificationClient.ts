/**
 * Feature 021 / P056 — client navigateur du réveil borné (étage 4 du patron, PUR).
 *
 * Même discipline que `erpClient` et `productionClient` : same-origin, cookie de session HttpOnly
 * envoyé automatiquement, **aucun bearer manipulé**, aucun module serveur importé — donc aucune
 * matière secrète dans le bundle. Trois règles s'y ajoutent, propres à un centre de notifications :
 *
 *   1. **Un refus lève une `NotificationClientError`** porteuse du code machine, du message serveur
 *      TEL QUEL et du `correlationId`. Rendre `[]` sur un `401` se lirait « rien à signaler » alors
 *      que la session est morte — et « rien à signaler » est précisément le message que ce feature
 *      promet de ne mentir qu'en connaissance de cause (FR-016).
 *   2. **Le vocabulaire se vérifie à la lecture, il ne se devine pas.** `kind`, `severity`,
 *      `entityKind` et `state` sont contrôlés contre les MÊMES listes fermées que le serveur
 *      (`limits.ts`, `state.ts`) — les mêmes que la base tient par CHECK, relues par
 *      `scripts/apply-0020.mjs`. Un `kind` que l'écran ne sait pas traduire est une anomalie : il
 *      la dit, au lieu d'inventer un libellé.
 *   3. **L'état affiché se recalcule ici** par `stateOf()` — la fonction pure du serveur, pas une
 *      doublure — et l'écart avec l'état rendu est **dit** (`stateMatch`, `unreadMatch`). Un désaccord
 *      entre les deux chemins est un défaut de comptage, et un défaut de comptage se montre.
 *
 * La projection est **champ par champ** : une colonne ajoutée côté serveur n'atteint pas le DOM sans
 * passage ici. C'est la mécanique réelle de FR-015 (aucun contenu sensible à l'écran), pas une
 * intention écrite en commentaire.
 *
 * Pagination : `NOTIFICATION_FETCH_LIMIT` ne peut pas dépasser `PAGINATION_MAX_LIMIT` des routes —
 * le défaut mesuré qui empêchait l'écran CRM de charger (feature 018, FR-013).
 */
import { PAGINATION_MAX_LIMIT } from "@/lib/kernel/contracts";
import { isIsoDate } from "@/lib/crm/pipeline";
import {
  isNotificationEntityKind,
  isNotificationKind,
  isNotificationSeverity,
  isNotificationSource,
  type NotificationEntityKind,
  type NotificationKind,
  type NotificationSeverity,
  type NotificationSource,
} from "@/lib/notifications/limits";
import { isStillPending, NOTIFICATION_STATES, stateOf, type NotificationState } from "@/lib/notifications/state";
import type { NotificationGesture } from "@/lib/notifications/notifications-input";

// --- URLs : une seule fabrique ----------------------------------------------

/** Le chemin de la ressource, écrit UNE fois. Aucun autre endroit du bord ne le concatène. */
const COLLECTION_PATH = "/api/notifications";

/** Plafond le plus haut que ce client DEMANDE — la route accepte jusqu'à `PAGINATION_MAX_LIMIT`. */
export const NOTIFICATION_FETCH_LIMIT = 50;

/** La borne de ce client doit rester sous celle des routes, sinon l'écran ne charge plus (018). */
export function withinRouteLimit(limit: number): boolean {
  return limit <= PAGINATION_MAX_LIMIT;
}

/** Ramène une demande dans la borne du client, sans jamais inventer de `0`. */
export function clampLimit(limit: number): number {
  const n = Number.isFinite(limit) ? Math.trunc(limit) : NOTIFICATION_FETCH_LIMIT;
  return Math.min(Math.max(1, n), NOTIFICATION_FETCH_LIMIT);
}

/** `GET /api/notifications?limit=N`. */
export function listUrl(limit: number = NOTIFICATION_FETCH_LIMIT): string {
  return `${COLLECTION_PATH}?limit=${clampLimit(limit)}`;
}

/** `POST /api/notifications` — le scan ne prend aucun paramètre d'URL : son horizon est au corps. */
export function scanUrl(): string {
  return COLLECTION_PATH;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `PATCH /api/notifications/[id]`. L'identifiant est **validé avant** d'entrer dans l'URL : un
 * `id` contenant `/` ou `?` changerait de ressource, et `encodeURIComponent` seul ne rendrait pas
 * la chose visible — le refus typé, si.
 */
export function itemUrl(id: string): string {
  if (!UUID_RE.test(id)) throw new NotificationClientError("invalid_input", `Identifiant de notification illisible : « ${id} ».`, 0);
  return `${COLLECTION_PATH}/${encodeURIComponent(id)}`;
}

// --- Types rendus ------------------------------------------------------------

/** Une alerte telle que l'écran la montre : que des champs nommés, relus de la réponse. */
export interface GovernedNotification {
  id: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  entityKind: NotificationEntityKind;
  entityId: string;
  projectId: string | null;
  title: string;
  body: string | null;
  /** Le jour où le retard a été jugé — sans lui, un « 12 jours » se relirait comme une vérité. */
  asOf: string;
  createdAt: string;
  readAt: string | null;
  dismissedAt: string | null;
  /** L'état RENDU par le serveur. */
  state: NotificationState;
  /** Faux = les horodatages servis ne racontent pas le même cycle que l'état servi. Ça se montre. */
  stateMatch: boolean;
}

/** Le relevé d'un scan, rendu avec SES champs de transparence — jamais réduit à un compteur. */
export interface GovernedScanResult {
  asOf: string;
  horizonDays: number;
  counters: {
    read: number;
    created: number;
    refreshed: number;
    alreadyPresent: number;
    revoked: number;
    undatable: number;
  };
  skippedSources: Array<{ source: NotificationSource; reason: string }>;
  truncatedSources: NotificationSource[];
  revocationSkipped: string | null;
  signals: number;
  /**
   * Faux = `created + refreshed + alreadyPresent ≠ signals`. Le scan n'aurait pas rendu compte de
   * tous les signaux qu'il dit avoir dérivés : un trou dans le relevé, et il se dit.
   */
  countersCoherent: boolean;
}

export interface GovernedListResult {
  notifications: GovernedNotification[];
  count: number;
  truncated: boolean;
  /** Compté par le serveur. */
  unread: number;
  /** Recompté ICI avec `isStillPending`, la fonction du serveur — pas une règle recodée. */
  pending: number;
  /** Faux = le serveur et le navigateur ne comptent pas les mêmes alertes à traiter. */
  unreadMatch: boolean;
  /** Faux = le compte annoncé ne correspond pas au nombre de lignes projetées. */
  countMatch: boolean;
  limit: number;
  asOf: string;
  defaultHorizonDays: number;
}

export class NotificationClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, correlationId?: string, details?: unknown) {
    super(message);
    this.name = "NotificationClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
    this.details = details;
  }
}

// --- Lecture défensive -------------------------------------------------------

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

/** Un entier sûr, ou un refus. Un compteur approché n'est plus un compteur. */
function intOrThrow(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new NotificationClientError("invalid_response", `Champ « ${field} » illisible (entier attendu).`, 200);
  }
  return value;
}

function boolOrThrow(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new NotificationClientError("invalid_response", `Champ « ${field} » illisible (booléen attendu).`, 200);
  }
  return value;
}

/** Un horodatage servi doit se relire : une date illisible trierait ou daterait faux en silence. */
function stampOrNil(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new NotificationClientError("invalid_response", `Horodatage « ${field} » illisible.`, 200);
  }
  return value;
}

function dataOf(payload: unknown, what: string): Record<string, unknown> {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new NotificationClientError("invalid_response", `Réponse ${what} illisible.`, 200);
  }
  return payload.data;
}

async function call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new NotificationClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }
  // Corps non JSON : un proxy ou une page d'erreur HTML ne vaut pas « aucune alerte ».
  if (json === null) {
    throw new NotificationClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || json.ok !== true) {
    const code = typeof json.error?.code === "string" ? json.error.code : res.status === 401 ? "unauthorized" : "internal";
    const message =
      typeof json.error?.message === "string" && json.error.message ? json.error.message : "Le runtime a refusé la requête.";
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    // Le message serveur est conservé TEL QUEL : c'est lui qui nomme l'état réel de l'alerte et,
    // pour une transition interdite, la contrainte que la base applique (FR-008, FR-016).
    throw new NotificationClientError(code, message, res.status, correlationId, json.error?.details);
  }
  return json;
}

// --- Projections -------------------------------------------------------------

function toNotification(value: unknown): GovernedNotification {
  if (!isRecord(value)) throw new NotificationClientError("invalid_response", "Notification illisible.", 200);
  const id = str(value.id);
  if (!id) throw new NotificationClientError("invalid_response", "Notification sans identifiant.", 200);

  // Les trois vocabulaires fermés sont contrôlés contre les LISTES DU CODE, celles-là mêmes que la
  // base tient par CHECK. Un `kind` inconnu n'est pas une variante à tolérer : c'est une alerte que
  // l'écran ne saurait ni nommer ni traduire — et lui inventer un libellé serait du contenu inventé.
  if (!isNotificationKind(value.kind)) {
    throw new NotificationClientError("invalid_response", `Nature d'alerte inconnue du code : « ${str(value.kind)} ».`, 200);
  }
  if (!isNotificationSeverity(value.severity)) {
    throw new NotificationClientError("invalid_response", `Degré d'urgence inconnu du code : « ${str(value.severity)} ».`, 200);
  }
  if (!isNotificationEntityKind(value.entityKind)) {
    throw new NotificationClientError("invalid_response", `Nature d'objet inconnue du code : « ${str(value.entityKind)} ».`, 200);
  }
  if (!NOTIFICATION_STATES.includes(stateAs(value.state))) {
    throw new NotificationClientError("invalid_response", `Cycle d'alerte inconnu du code : « ${str(value.state)} ».`, 200);
  }
  const asOf = str(value.asOf);
  if (!isIsoDate(asOf)) {
    throw new NotificationClientError("invalid_response", `Jour jugé illisible : « ${asOf} » (AAAA-MM-JJ attendu).`, 200);
  }

  const readAt = stampOrNil(value.readAt, "readAt");
  const dismissedAt = stampOrNil(value.dismissedAt, "dismissedAt");
  const revokedAt = stampOrNil(value.revokedAt, "revokedAt");
  // `created_at` est NOT NULL en base : une ligne sans date de naissance ne peut pas être triée
  // ni datée à l'écran — elle se refuse plutôt que de partir en tête avec une chaîne vide.
  const createdAt = stampOrNil(value.createdAt, "createdAt");
  if (createdAt === null) throw new NotificationClientError("invalid_response", "Notification sans date de création.", 200);
  const state = value.state as NotificationState;

  return {
    id,
    kind: value.kind,
    severity: value.severity,
    entityKind: value.entityKind,
    entityId: str(value.entityId),
    projectId: nullableStr(value.projectId),
    title: str(value.title),
    body: nullableStr(value.body),
    asOf,
    createdAt,
    readAt,
    dismissedAt,
    state,
    // Le calcul est la FONCTION DU SERVEUR, importée telle quelle : deux implémentations du même
    // cycle pourraient se contredire ; une seule ne le peut pas.
    // `revokedAt` est LU pour ce contrôle mais N'EST PAS PROJETÉ : la liste du dépôt filtre les
    // alertes éteintes (`isNull(kernelNotifications.revokedAt)`), donc un `revokedAt` posé ici
    // serait déjà une anomalie de route — et c'est exactement ce que `stateMatch` attrape : une ligne
    // éteinte que le serveur rendrait encore « à traiter » dérive `revoked` et marque l'écart.
    stateMatch: stateOf({ readAt, dismissedAt, revokedAt }) === state,
  };
}

/** Petite aide de typage : `NOTIFICATION_STATES.includes` attend une des valeurs de la liste. */
function stateAs(value: unknown): NotificationState {
  return value as NotificationState;
}

function toCounters(value: unknown): GovernedScanResult["counters"] {
  if (!isRecord(value)) throw new NotificationClientError("invalid_response", "Compteurs du scan absents.", 200);
  return {
    read: intOrThrow(value.read, "counters.read"),
    created: intOrThrow(value.created, "counters.created"),
    refreshed: intOrThrow(value.refreshed, "counters.refreshed"),
    alreadyPresent: intOrThrow(value.alreadyPresent, "counters.alreadyPresent"),
    revoked: intOrThrow(value.revoked, "counters.revoked"),
    undatable: intOrThrow(value.undatable, "counters.undatable"),
  };
}

/** Une source de scan est lue contre la liste fermée : un nom inconnu rendu ici serait un mensonge. */
function toSourceList(value: unknown, field: string): NotificationSource[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new NotificationClientError("invalid_response", `Champ « ${field} » illisible (liste attendue).`, 200);
  return value.map((item) => {
    if (!isNotificationSource(item)) {
      throw new NotificationClientError("invalid_response", `Source de scan inconnue du code : « ${str(item)} ».`, 200);
    }
    return item;
  });
}

function toSkipped(value: unknown): GovernedScanResult["skippedSources"] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new NotificationClientError("invalid_response", "Sources non lues illisibles.", 200);
  return value.map((item) => {
    if (!isRecord(item) || !isNotificationSource(item.source)) {
      throw new NotificationClientError("invalid_response", "Source non lue sans nom connu du code.", 200);
    }
    // Le MOTIF est la moitié de l'information : une source dite non lue sans raison ne dit rien.
    const reason = str(item.reason);
    if (!reason) throw new NotificationClientError("invalid_response", `Source non lue sans motif : « ${item.source} ».`, 200);
    return { source: item.source, reason };
  });
}

function toScanResult(payload: unknown): GovernedScanResult {
  const data = dataOf(payload, "de scan");
  const asOf = str(data.asOf);
  if (!isIsoDate(asOf)) throw new NotificationClientError("invalid_response", `Jour jugé du scan illisible : « ${asOf} ».`, 200);
  const horizonDays = intOrThrow(data.horizonDays, "horizonDays");
  const counters = toCounters(data.counters);
  const signals = intOrThrow(data.signals, "signals");
  const truncatedSources = toSourceList(data.truncatedSources, "truncatedSources");
  if (typeof data.revocationSkipped !== "string" && data.revocationSkipped !== null && data.revocationSkipped !== undefined) {
    throw new NotificationClientError("invalid_response", "Champ « revocationSkipped » illisible.", 200);
  }
  return {
    asOf,
    horizonDays,
    counters,
    skippedSources: toSkipped(data.skippedSources),
    truncatedSources,
    revocationSkipped: typeof data.revocationSkipped === "string" ? data.revocationSkipped : null,
    signals,
    countersCoherent: counters.created + counters.refreshed + counters.alreadyPresent === signals,
  };
}

function toListResult(payload: unknown): GovernedListResult {
  const data = dataOf(payload, "de notifications");
  const raw = data.notifications;
  if (!Array.isArray(raw)) throw new NotificationClientError("invalid_response", "Liste de notifications absente.", 200);
  const notifications = raw.map(toNotification);
  const count = intOrThrow(data.count, "count");
  const unread = intOrThrow(data.unread, "unread");
  const limit = intOrThrow(data.limit, "limit");
  const truncated = boolOrThrow(data.truncated, "truncated");
  const asOf = str(data.asOf);
  if (!isIsoDate(asOf)) throw new NotificationClientError("invalid_response", `Jour jugé de la liste illisible : « ${asOf} ».`, 200);
  const defaultHorizonDays = intOrThrow(data.defaultHorizonDays, "defaultHorizonDays");
  // Recompté avec la règle du serveur : si l'écran doit compter, il compte avec LA fonction, pas
  // avec une interprétation de la liste.
  const pending = notifications.filter((n) => isStillPending(n.state)).length;
  return {
    notifications,
    count,
    truncated,
    unread,
    pending,
    unreadMatch: unread === pending,
    countMatch: count === notifications.length,
    limit,
    asOf,
    defaultHorizonDays,
  };
}

// --- API ---------------------------------------------------------------------

/** `GET` : la liste persistée du principal. Aucun paramètre d'identité — la session les porte. */
export async function fetchNotifications(limit: number = NOTIFICATION_FETCH_LIMIT): Promise<GovernedListResult> {
  return toListResult(await call("GET", listUrl(limit)));
}

/**
 * `POST` : un scan. `horizonDays` est transmis TEL QUEL (y compris une valeur hors borne) : le juge
 * est `resolveHorizonDays`, côté serveur. Le client qui pré-réduirait sa propre demande mentirait
 * sur ce qui a été regardé et volerait à l'opérateur le `400` qui dit la borne.
 */
export async function runScan(horizonDays?: number | string): Promise<GovernedScanResult> {
  const body = horizonDays === undefined ? {} : { horizonDays };
  return toScanResult(await call("POST", scanUrl(), body));
}

/** Les deux gestes humains, sous un seul chemin — le verbe `DELETE` n'existe pas sur la ressource. */
export async function gesture(id: string, action: NotificationGesture): Promise<GovernedNotification> {
  const data = dataOf(await call("PATCH", itemUrl(id), { action }), "de geste");
  if (!isRecord(data.notification)) throw new NotificationClientError("invalid_response", "Notification rendue par le geste absente.", 200);
  return toNotification(data.notification);
}

export const markRead = (id: string) => gesture(id, "read");
export const dismiss = (id: string) => gesture(id, "dismiss");
