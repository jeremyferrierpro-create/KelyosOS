/**
 * Feature 022 / P057 — client navigateur de la boîte d'envoi gouvernée (étage 4 du patron, PUR).
 *
 * Même discipline que `notificationClient` et `erpClient` : same-origin, cookie de session HttpOnly
 * envoyé automatiquement, **aucun bearer manipulé**, aucun module serveur importé — donc aucune
 * matière secrète dans le bundle. Quatre règles s'y ajoutent, propres à un envoi :
 *
 *   1. **L'écran n'a pas le droit de dire « envoyé ».** Le mot n'existe pas ici : le vocabulaire
 *      projeté (`label`) vient de `MAIL_STATE_LABELS`, la table du serveur — pas d'une liste
 *      réécrite côté navigateur, qui dériverait au premier état ajouté en base. Il n'existe que
 *      quatre états persistés plus un verdict de péremption, et aucun ne signifie « parti ».
 *   2. **Un refus lève une `MailClientError`** porteuse du code machine, du message serveur TEL QUEL
 *      et du `correlationId`. Un refus (`no_recipient`, `approval_expired`, `provider_unavailable`)
 *      reformulé à l'écran perdrait précisément l'information qui permet d'agir (FR-015).
 *   3. **Rien n'est deviné.** `state`, `storedState`, `errorCode` et les identifiants sont contrôlés
 *      contre les listes fermées du CODE, celles-là mêmes que la base tient par `CHECK` et que
 *      `scripts/apply-0021.mjs` relit en base. Un état que l'écran ne sait pas nommer est une
 *      anomalie : il la dit, au lieu d'inventer un libellé.
 *   4. **L'état affiché est recalculé par la fonction du SERVEUR** (`deriveState`, importée, pas
 *      doublée) et l'écart avec l'état rendu est dit (`stateMatch`). Un désaccord entre les deux
 *      chemins est un défaut de dérivation, et un défaut de dérivation se montre.
 *
 * La projection est **champ par champ** : une colonne ajoutée côté serveur n'atteint pas le DOM
 * sans passer ici. C'est la mécanique réelle de FR-015, pas une intention de commentaire.
 *
 * `now` est INJECTÉ partout (défaut : l'horloge du navigateur). Deux conséquences assumées : les
 * tests sont déterministes, et une horloge de navigateur décalée autour de la borne de péremption se
 * déclare (`stateMatch === false`) au lieu de mentir en silence. Le serveur reste le juge : une
 * `dispatchable` à `true` n'autorise rien, elle propose un bouton que le serveur peut refuser.
 */
import { PAGINATION_MAX_LIMIT } from "@/lib/kernel/contracts";
import {
  MAX_LIST,
  SMTP_NOT_CONFIGURED,
  isMailAction,
  MAIL_STATE_LABELS,
  type MailAction,
  type MailState,
  isMailState,
} from "@/lib/mail/limits";
import { canDispatch, deriveState, type DerivedState } from "@/lib/mail/outbox";

// --- URLs : une seule fabrique ----------------------------------------------

/** Le chemin de la ressource, écrit UNE fois. Aucun autre endroit du bord ne le concatène. */
const COLLECTION_PATH = "/api/mail";

/**
 * Plafond le plus haut que ce client DEMANDE. Il ne peut dépasser NI la borne de la liste du dépôt
 * (`MAX_LIST`, celle que la base accepte) NI celle des routes (`PAGINATION_MAX_LIMIT`) : le défaut
 * mesuré en 018, où l'écran demandait plus que la route n'acceptait, rendait la vue vide.
 */
export const MAIL_FETCH_LIMIT = Math.min(50, MAX_LIST, PAGINATION_MAX_LIMIT);

/** La borne de ce client doit rester sous celle des routes, sinon l'écran ne charge plus (018). */
export function withinRouteLimit(limit: number): boolean {
  return limit >= 1 && limit <= Math.min(MAX_LIST, PAGINATION_MAX_LIMIT);
}

/** Ramène une demande dans la borne du client, sans jamais inventer de `0`. */
export function clampLimit(limit: number): number {
  const n = Number.isFinite(limit) ? Math.trunc(limit) : MAIL_FETCH_LIMIT;
  return Math.min(Math.max(1, n), MAIL_FETCH_LIMIT);
}

/** `GET /api/mail?limit=N`. */
export function listUrl(limit: number = MAIL_FETCH_LIMIT): string {
  return `${COLLECTION_PATH}?limit=${clampLimit(limit)}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Le seul contrôle d'identifiant du bord : fait AVANT d'entrer dans une URL ou un corps. */
export function isMessageId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * `PATCH /api/mail/[id]`. L'identifiant est **validé avant** d'entrer dans l'URL : un `id`
 * contenant `/` ou `?` changerait de ressource, et `encodeURIComponent` seul ne rendrait pas la
 * chose visible — le refus typé, si.
 */
export function itemUrl(id: string): string {
  if (!isMessageId(id)) {
    throw new MailClientError("invalid_input", `Identifiant de message illisible : « ${String(id)} ».`, 0);
  }
  return `${COLLECTION_PATH}/${encodeURIComponent(id)}`;
}

/** `POST /api/mail/[id]/dispatch` — même contrôle, même fabrique. */
export function dispatchUrl(id: string): string {
  return `${itemUrl(id)}/dispatch`;
}

// --- Types rendus ------------------------------------------------------------

/**
 * Le verdict de transport, tel que l'écran le dit. Il ne porte AUCUNE valeur de configuration : le
 * dépôt ne rend que `status` et les clés manquantes, parce que savoir « aucun fournisseur » suffit
 * à expliquer un `BLOCKED` — et qu'une configuration n'a rien à faire dans un navigateur.
 */
export type GovernedTransport =
  | { status: "blocked"; missing: string[] }
  | { status: "configured" };

/** Une demande d'envoi telle que l'écran la montre : que des champs nommés, relus de la réponse. */
export interface GovernedMail {
  id: string;
  /** `null` = le devis a été supprimé (`SET NULL (document_id)`) : le message n'en devient pas faux. */
  documentId: string | null;
  toEmail: string;
  toName: string | null;
  subject: string;
  body: string;
  /** La colonne telle quelle. La comparer à `state` est le contrôle de dérivation. */
  storedState: MailState;
  /** L'état RENDU par le serveur (péremption comprise) — c'est LUI qui s'affiche. */
  state: DerivedState;
  /** Le libellé, importé de la table du serveur. « Envoyé » n'y figure pas, et ne peut pas y figurer. */
  label: string;
  errorCode: string | null;
  providerMessageId: string | null;
  attempts: number;
  expiresAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /**
   * Faux = l'état servi n'est pas ce que `deriveState` du serveur déduit de `storedState` et de
   * `expiresAt`. Ce n'est pas une tolérance : c'est un désaccord entre deux chemins, et il se dit.
   */
  stateMatch: boolean;
  /**
   * Le produit dit-il LUI-MÊME qu'aucun fournisseur n'est configuré ? Un `blocked` sans
   * `smtp_not_configured` serait un blocage dont l'écran ne connaît pas la cause.
   */
  smtpBlocked: boolean;
  /** Proposition d'affichage, PAS une autorisation : le serveur juge (`canDispatch`, sa règle). */
  dispatchable: boolean;
}

export interface GovernedMailQueue {
  messages: GovernedMail[];
  count: number;
  /** Vrai = la borne a été atteinte : la file est peut-être plus longue, et ça se dit. */
  truncated: boolean;
  transport: GovernedTransport;
  /** Faux = le compte annoncé ne correspond pas au nombre de lignes projetées. */
  countMatch: boolean;
  limit: number;
}

export interface GovernedCompose {
  message: GovernedMail;
  /** Faux = une demande VIVANTE existait déjà pour ce devis et ce destinataire (FR-013). */
  created: boolean;
}

export interface GovernedDecision {
  message: GovernedMail;
  action: MailAction;
}

export interface GovernedDispatch {
  message: GovernedMail;
  /** Le seul verdict possible aujourd'hui : aucun fournisseur. Le type le dit. */
  outcome: "blocked";
  errorCode: string;
  missing: string[];
}

export class MailClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, correlationId?: string, details?: unknown) {
    super(message);
    this.name = "MailClientError";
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
    throw new MailClientError("invalid_response", `Champ « ${field} » illisible (entier attendu).`, 200);
  }
  return value;
}

function boolOrThrow(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new MailClientError("invalid_response", `Champ « ${field} » illisible (booléen attendu).`, 200);
  }
  return value;
}

/** Un horodatage servi doit se relire : une date illisible daterait faux en silence. */
function stampOrThrow(value: unknown, field: string): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new MailClientError("invalid_response", `Horodatage « ${field} » illisible.`, 200);
  }
  return value;
}

function stampOrNil(value: unknown, field: string): string | null {
  if (value === null || value === undefined) return null;
  return stampOrThrow(value, field);
}

/** Un champ texte que l'écran affichera : vide, il n'y aurait rien à montrer — donc rien de valide. */
function textOrThrow(value: unknown, field: string): string {
  const text = str(value);
  if (text.length === 0) {
    throw new MailClientError("invalid_response", `Champ « ${field} » vide.`, 200);
  }
  return text;
}

function dataOf(payload: unknown, what: string): Record<string, unknown> {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new MailClientError("invalid_response", `Réponse ${what} illisible.`, 200);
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
    throw new MailClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }
  // Corps non JSON : un proxy ou une page d'erreur HTML ne vaut pas « file vide ».
  if (json === null) {
    throw new MailClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || json.ok !== true) {
    const code = typeof json.error?.code === "string" ? json.error.code : res.status === 401 ? "unauthorized" : "internal";
    const message =
      typeof json.error?.message === "string" && json.error.message ? json.error.message : "Le runtime a refusé la requête.";
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    // Le message serveur est conservé TEL QUEL : c'est lui qui nomme le contact à compléter ou l'état
    // réel de la demande (FR-015). `details.code` porte le code du DOMAINE quand l'enveloppe, elle,
    // porte la nature noyau (`conflict`, `not_found`, `unavailable`) — les deux sont gardés.
    throw new MailClientError(code, message, res.status, correlationId, json.error?.details);
  }
  return json;
}

// --- Projections -------------------------------------------------------------

/**
 * Le motif d'échec, lu contre la liste fermée. Un `errorCode` que l'écran ne sait pas nommer serait
 * un blocage sans cause affichable : il se refuse plutôt que de s'afficher « Erreur ».
 */
function errorCodeOrNil(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value === SMTP_NOT_CONFIGURED) return value;
  throw new MailClientError("invalid_response", `Motif d'échec inconnu du code : « ${str(value)} ».`, 200);
}

function toTransport(value: unknown): GovernedTransport {
  if (!isRecord(value)) {
    throw new MailClientError("invalid_response", "Verdict de transport absent.", 200);
  }
  if (value.status === "configured") return { status: "configured" };
  if (value.status !== "blocked") {
    throw new MailClientError("invalid_response", `Verdict de transport inconnu du code : « ${str(value.status)} ».`, 200);
  }
  if (!Array.isArray(value.missing)) {
    throw new MailClientError("invalid_response", "Transport bloqué sans liste de clés manquantes.", 200);
  }
  const missing = value.missing.map((key) => {
    const name = str(key);
    if (!name) throw new MailClientError("invalid_response", "Clé de configuration manquante sans nom.", 200);
    return name;
  });
  // Un `blocked` sans clé manquante serait un blocage sans cause : l'écran ne pourrait rien dire.
  if (missing.length === 0) {
    throw new MailClientError("invalid_response", "Transport bloqué sans aucune clé manquante.", 200);
  }
  return { status: "blocked", missing };
}

/**
 * Projette une ligne. `now` est injecté pour que la comparaison avec `deriveState` soit déterministe
 * en test — et, en production, pour que l'horloge du navigateur employée soit celle qu'on a nommée.
 */
export function toGovernedMail(value: unknown, now: Date = new Date()): GovernedMail {
  if (!isRecord(value)) throw new MailClientError("invalid_response", "Message illisible.", 200);

  if (!isMessageId(value.id)) {
    throw new MailClientError("invalid_response", `Message sans identifiant lisible : « ${str(value.id)} ».`, 200);
  }
  const id = value.id;

  // Le vocabulaire est contrôlé contre les listes du CODE, celles-là mêmes que la base tient par
  // CHECK. Un état inconnu n'est pas une variante à tolérer : l'écran ne saurait pas le nommer.
  if (!isMailState(value.storedState)) {
    throw new MailClientError("invalid_response", `État stocké inconnu du code : « ${str(value.storedState)} ».`, 200);
  }
  const storedState = value.storedState;
  const shown = value.state;
  const served = shown === "expired" ? "expired" : isMailState(shown) ? shown : null;
  if (served === null) {
    throw new MailClientError("invalid_response", `État rendu inconnu du code : « ${str(shown)} ».`, 200);
  }

  const expiresAt = stampOrThrow(value.expiresAt, "expiresAt");
  const createdAt = stampOrThrow(value.createdAt, "createdAt");
  const updatedAt = stampOrThrow(value.updatedAt, "updatedAt");
  const attempts = intOrThrow(value.attempts, "attempts");
  if (attempts < 0) {
    throw new MailClientError("invalid_response", "Nombre de tentatives négatif.", 200);
  }
  const errorCode = errorCodeOrNil(value.errorCode);

  // Le calcul est la FONCTION DU SERVEUR, importée telle quelle : deux implémentations du même
  // cycle pourraient se contredire ; une seule ne le peut pas.
  const stateMatch = deriveState({ state: storedState, expiresAt: new Date(expiresAt), now }) === served;
  const dispatchVerdict = canDispatch({ state: storedState, expiresAt: new Date(expiresAt), now });

  return {
    id,
    documentId: nullableStr(value.documentId),
    toEmail: textOrThrow(value.toEmail, "toEmail"),
    toName: nullableStr(value.toName),
    subject: textOrThrow(value.subject, "subject"),
    body: textOrThrow(value.body, "body"),
    storedState,
    state: served,
    label: MAIL_STATE_LABELS[served],
    errorCode,
    providerMessageId: nullableStr(value.providerMessageId),
    attempts,
    expiresAt,
    decidedAt: stampOrNil(value.decidedAt, "decidedAt"),
    decidedBy: nullableStr(value.decidedBy),
    createdAt,
    updatedAt,
    stateMatch,
    smtpBlocked: storedState === "blocked" && errorCode === SMTP_NOT_CONFIGURED,
    dispatchable: dispatchVerdict.ok,
  };
}

function toQueue(payload: unknown, limit: number, now: Date): GovernedMailQueue {
  const data = dataOf(payload, "de file d'envoi");
  const raw = data.messages;
  if (!Array.isArray(raw)) throw new MailClientError("invalid_response", "Liste de messages absente.", 200);
  const messages = raw.map((item) => toGovernedMail(item, now));
  const count = intOrThrow(data.count, "count");
  const truncated = boolOrThrow(data.truncated, "truncated");
  return {
    messages,
    count,
    truncated,
    transport: toTransport(data.transport),
    countMatch: count === messages.length,
    // La borne est RELUE de la réponse : l'écran l'affiche telle que le serveur l'a appliquée, il ne
    // la réinvente pas à partir de ce qu'il a demandé.
    limit: data.limit === undefined ? limit : intOrThrow(data.limit, "limit"),
  };
}

// --- API ---------------------------------------------------------------------

/**
 * `GET` : la file du tenant. Aucun paramètre d'identité — la session les porte, et un `tenantId`
 * envoyé d'ici n'aurait aucun chemin vers une requête (le contrat d'entrée le strippe).
 */
export async function fetchMailQueue(
  limit: number = MAIL_FETCH_LIMIT,
  now: Date = new Date(),
): Promise<GovernedMailQueue> {
  return toQueue(await call("GET", listUrl(limit)), clampLimit(limit), now);
}

/**
 * `POST` : composer une demande depuis un DEVIS. Ni destinataire, ni objet, ni corps ne sont
 * proposables : ils viennent du devis et du contact, côté serveur. `windowMs` est transmis TEL QUEL
 * (y compris hors bornes) : le juge est `resolveDecisionWindowMs`, et le client qui pré-réduirait sa
 * demande volerait à l'opérateur le `400` qui dit la borne.
 */
export async function composeFromDocument(
  documentId: string,
  windowMs?: number,
  now: Date = new Date(),
): Promise<GovernedCompose> {
  if (!isMessageId(documentId)) {
    // Un devis se désigne par un UUID. Refusé AVANT l'appel : une requête partie avec « rien » ne
    // dirait pas mieux, et un `documentId` vide serait un devis choisi au hasard côté serveur.
    throw new MailClientError("invalid_input", `Identifiant de devis illisible : « ${String(documentId)} ».`, 0);
  }
  const body = windowMs === undefined ? { documentId } : { documentId, windowMs };
  const data = dataOf(await call("POST", COLLECTION_PATH, body), "de composition");
  if (!isRecord(data.message)) {
    throw new MailClientError("invalid_response", "Message rendu par la composition absent.", 200);
  }
  return {
    message: toGovernedMail(data.message, now),
    // `created: false` n'est pas une erreur : une demande vivante existait déjà pour ce devis et ce
    // destinataire. Le dire évite de faire croire à une seconde demande qui n'existe pas.
    created: boolOrThrow(data.created, "created"),
  };
}

/**
 * `PATCH` : les deux décisions humaines. L'action est contrôlée contre `MAIL_ACTIONS` AVANT l'appel :
 * un troisième verbe n'existe pas, et l'envoyer pour lire le refus serait un aller-retour pour rien.
 */
export async function decideMail(id: string, action: MailAction, now: Date = new Date()): Promise<GovernedDecision> {
  if (!isMailAction(action)) {
    throw new MailClientError("invalid_input", `Décision inconnue du code : « ${String(action)} ».`, 0);
  }
  const data = dataOf(await call("PATCH", itemUrl(id), { action }), "de décision");
  if (!isRecord(data.message)) {
    throw new MailClientError("invalid_response", "Message rendu par la décision absent.", 200);
  }
  // L'action est relue de la réponse : l'écran affiche ce que le serveur dit avoir appliqué.
  if (!isMailAction(data.action) || data.action !== action) {
    throw new MailClientError("invalid_response", "Décision appliquée différente de celle demandée.", 200);
  }
  return { message: toGovernedMail(data.message, now), action: data.action };
}

/**
 * `POST …/dispatch` : demande l'expédition. Le seul verdict possible aujourd'hui est `blocked` —
 * l'absence de fournisseur est PERSISTÉE côté serveur, pas simulée ici. Un succès d'envoi n'est pas
 * représentable dans ce type, et c'est voulu : le jour où un transport existera, ce sera un autre
 * verdict, écrit explicitement.
 */
export async function dispatchMail(id: string, now: Date = new Date()): Promise<GovernedDispatch> {
  const data = dataOf(await call("POST", dispatchUrl(id)), "d'expédition");
  if (!isRecord(data.message)) {
    throw new MailClientError("invalid_response", "Message rendu par l'expédition absent.", 200);
  }
  if (data.outcome !== "blocked") {
    throw new MailClientError("invalid_response", `Verdict d'expédition inconnu du code : « ${str(data.outcome)} ».`, 200);
  }
  const errorCode = errorCodeOrNil(data.errorCode);
  if (errorCode === null) {
    throw new MailClientError("invalid_response", "Expédition bloquée sans motif.", 200);
  }
  if (!Array.isArray(data.missing)) {
    throw new MailClientError("invalid_response", "Expédition bloquée sans clé manquante.", 200);
  }
  return {
    message: toGovernedMail(data.message, now),
    outcome: "blocked",
    errorCode,
    missing: data.missing.map((key) => str(key)),
  };
}
