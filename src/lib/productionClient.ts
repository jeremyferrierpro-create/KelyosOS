/**
 * Feature 019 — client navigateur de la production GOUVERNÉE.
 *
 * Même discipline que `erpClient` : same-origin, cookie de session HttpOnly envoyé
 * automatiquement, AUCUN bearer manipulé, aucun module serveur importé (donc aucun secret dans
 * le bundle). Trois règles s'y ajoutent, parce que ce domaine rend des **nombres qu'on relit** :
 *
 *   1. **Un refus lève une `ProductionClientError`** porteuse du code machine, du message
 *      serveur et du `correlationId`. Un `null` silencieux se lirait « aucun livrable » alors
 *      que la session est expirée — présenter un vide comme un succès est un mensonge.
 *   2. **Aucun nombre n'est deviné.** Un pourcentage ou des minutes qui ne sont pas des entiers
 *      sûrs font ROUGIR la lecture (`invalid_response`) : sur un cumul qui sert d'honoraires,
 *      un écran qui refuse vaut mieux qu'un total approximatif. Le client n'arrondit jamais et
 *      ne convertit jamais une durée en flottant.
 *   3. **L'avancement affiché se recalcule localement** par `buildProgress` et le cumul par
 *      `breakDownTime` — les MÊMES fonctions pures que le serveur (FR-007, US6.3) — et l'écart
 *      éventuel est DIT (`progressMatch` / `timeMatch`), pas masqué : un désaccord entre les
 *      deux chemins est un défaut, et un défaut de comptage se montre.
 *
 * La pagination obéit à la borne UNIQUE (`PAGINATION_MAX_LIMIT`) : `PRODUCTION_FETCH_LIMIT` ne
 * peut pas la dépasser, et un test le compare (`productionClient.pagination.test.ts`) — c'est
 * exactement le défaut mesuré qui empêchait l'écran CRM de charger (feature 018, FR-013).
 */
import { PAGINATION_MAX_LIMIT } from "@/lib/kernel/contracts";
import { buildProgress, progressFromCounts, type ProductionProgress, type StateCounts } from "@/lib/production/progress";
import { breakDownTime, minutesLabel, type TimeByDeliverable } from "@/lib/production/time";
import { isDeliverableState, DELIVERABLE_STATE_LABELS, type DeliverableState } from "@/lib/production/states";
import { isIsoDate } from "@/lib/crm/pipeline";

// --- Types rendus ------------------------------------------------------------

/** Livrable tel que la route le rend, état dérivé compris. */
export interface GovernedDeliverable {
  id: string;
  projectId: string;
  title: string;
  state: DeliverableState | string;
  dueOn: string | null;
  artifactId: string | null;
  artifactTitle: string | null;
  artifactType: string | null;
  note: string | null;
  /** Minutes lues par la base sur les entrées de ce livrable — une projection, pas une colonne. */
  minutesTotal: number;
  createdAt: string;
  updatedAt: string;
  /** Dérivé serveur : libellé + retard, datés du jour jugé. */
  derived?: DerivedDeliverableState;
}

export interface DerivedDeliverableState {
  stateLabel: string;
  overdue: boolean;
  asOf: string;
}

export interface GovernedTimeEntry {
  id: string;
  projectId: string;
  deliverableId: string | null;
  minutesInt: number;
  loggedOn: string;
  note: string | null;
  createdAt: string;
}

export interface DeliverableEvent {
  id: string;
  deliverableId: string;
  fromState: string | null;
  toState: string;
  at: string;
}

/**
 * Détail d'un livrable : la pièce, sa trace d'états, et le CONTRÔLE de ce que l'écran affichera.
 * `progressFromDeliverable` n'existe pas ici — un livrable seul n'a pas d'avancement.
 */
export interface DeliverableDetail {
  deliverable: GovernedDeliverable;
  events: DeliverableEvent[];
  state: DerivedDeliverableState;
  limit: number;
  asOf: string;
}

/** Agrégat d'un espace, avec le contrôle local des deux nombres qu'il rend. */
export interface ProjectSummaryResult {
  projectId: string;
  progress: ProductionProgress;
  totalMinutes: number;
  minutesLabel: string;
  overdue: number;
  byDeliverable: Record<string, number>;
  projectOnlyMinutes: number;
  asOf: string;
  limit: number;
  deliverablesTruncated: boolean;
  timeTruncated: boolean;
  /** Faux = le navigateur ne recompte pas le même pourcentage que le serveur. Ça se montre. */
  progressMatch: boolean;
  /** Faux = le cumule recalculé sur la liste servie diverge du total servi. Troncature probable. */
  timeMatch: boolean;
}

export class ProductionClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, correlationId?: string, details?: unknown) {
    super(message);
    this.name = "ProductionClientError";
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

/**
 * Un entier sûr, ou un refus. Une durée approchée n'est pas une durée : c'est la règle FR-003
 * appliquée à la lecture — un `29.999999999999996` affiché comme `30` minutes serait un cumul
 * que plus personne ne peut reconstituer à l'identique.
 */
function intOrThrow(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new ProductionClientError("invalid_response", `Champ « ${field} » illisible (entier attendu).`, 200);
  }
  return value;
}

/** Un booléen qui se dit, ou un refus — `undefined` lu comme `false` masquerait une réponse partielle. */
function boolOrThrow(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw new ProductionClientError("invalid_response", `Champ « ${field} » illisible (booléen attendu).`, 200);
  }
  return value;
}

function dataOf(payload: unknown, what: string): Record<string, unknown> {
  if (!isRecord(payload) || payload.ok !== true || !isRecord(payload.data)) {
    throw new ProductionClientError("invalid_response", `Réponse ${what} illisible.`, 200);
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
    throw new ProductionClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }
  // Corps non JSON : un proxy ou une page d'erreur HTML ne vaut pas « production vide ».
  if (json === null) {
    throw new ProductionClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }

  if (!res.ok || json.ok !== true) {
    const code = typeof json.error?.code === "string" ? json.error.code : res.status === 401 ? "unauthorized" : "internal";
    const message =
      typeof json.error?.message === "string" && json.error.message ? json.error.message : "Le runtime a refusé la requête.";
    const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
    // Le message serveur est conservé TEL QUEL : c'est lui qui nomme l'état réel du livrable et
    // les destinations joignables (US6.2). Le reformuler serait cacher la règle au client.
    throw new ProductionClientError(code, message, res.status, correlationId, json.error?.details);
  }
  return json;
}

// --- Pagination --------------------------------------------------------------

/**
 * Plafond le plus haut que ce client DEMANDE. Il doit rester ≤ `PAGINATION_MAX_LIMIT` des
 * routes : la borne du client au-dessus de celle de la route rend un `400` et l'écran ne
 * charge plus (défaut mesuré sur le CRM, feature 018).
 */
export const PRODUCTION_FETCH_LIMIT = 100;

/** Ramène une demande dans la borne du client, sans jamais inventer de `0`. */
export function clampLimit(limit: number): number {
  const n = Number.isFinite(limit) ? Math.trunc(limit) : PRODUCTION_FETCH_LIMIT;
  return Math.min(Math.max(1, n), PRODUCTION_FETCH_LIMIT);
}

/**
 * GARDE FR-013 : la borne de ce client ne peut pas dépasser celle des routes. Elle est lue
 * ici plutôt que recopiée, pour qu'aucun écran n'ait sa propre frontière de pagination.
 */
export function withinRouteLimit(limit: number): boolean {
  return limit <= PAGINATION_MAX_LIMIT;
}

export interface ProductionList<T> {
  items: T[];
  /** Dit par le serveur : la liste s'arrête là, l'avancement recalculé ici ne couvre que cette portion. */
  truncated: boolean;
  limit: number;
  /** Jour sur lequel le retard a été jugé — sans lui, le chiffre se relirait comme une vérité. */
  asOf: string;
}

function readList<T>(
  payload: unknown,
  key: string,
  what: string,
  decode: (v: unknown) => T,
  limit: number,
): ProductionList<T> {
  const data = dataOf(payload, what);
  const raw = data[key];
  if (!Array.isArray(raw)) throw new ProductionClientError("invalid_response", `Liste ${what} absente.`, 200);
  const items = raw.map(decode);
  const truncated = typeof data.truncated === "boolean" ? data.truncated : items.length >= limit;
  const asOf = str(data.asOf);
  if (asOf && !isIsoDate(asOf)) {
    throw new ProductionClientError("invalid_response", `Jour jugé illisible : « ${asOf} » (AAAA-MM-JJ attendu).`, 200);
  }
  return { items, truncated, limit, asOf };
}

// --- Projections -------------------------------------------------------------

function toDeliverable(value: unknown): GovernedDeliverable {
  if (!isRecord(value)) throw new ProductionClientError("invalid_response", "Livrable illisible.", 200);
  const id = str(value.id);
  if (!id) throw new ProductionClientError("invalid_response", "Livrable sans identifiant.", 200);
  const state = str(value.state, "todo");
  const dueOn = nullableStr(value.dueOn);
  // Une échéance mal formée rendrait le retard faux en silence : elle se refuse à la lecture.
  if (dueOn !== null && !isIsoDate(dueOn)) {
    throw new ProductionClientError("invalid_response", `Échéance de livrable illisible : « ${dueOn} ».`, 200);
  }
  const derived = isRecord(value.derived) ? toDerivedState(value.derived) : undefined;
  return {
    id,
    projectId: str(value.projectId),
    title: str(value.title),
    // Un état hors liste est CONSERVÉ tel quel, et non ramené à `todo` : l'écran doit voir
    // l'anomalie, pas une valeur inventée qui la masquerait (`stateLabel` retombe sur la valeur).
    state,
    dueOn,
    artifactId: nullableStr(value.artifactId),
    artifactTitle: nullableStr(value.artifactTitle),
    artifactType: nullableStr(value.artifactType),
    note: nullableStr(value.note),
    minutesTotal: intOrThrow(value.minutesTotal, "minutesTotal"),
    createdAt: str(value.createdAt),
    updatedAt: str(value.updatedAt),
    ...(derived ? { derived } : {}),
  };
}

function toDerivedState(value: unknown): DerivedDeliverableState {
  if (!isRecord(value)) throw new ProductionClientError("invalid_response", "État dérivé absent.", 200);
  const asOf = str(value.asOf);
  if (!isIsoDate(asOf)) {
    throw new ProductionClientError("invalid_response", `Jour jugé de l'état dérivé illisible : « ${asOf} ».`, 200);
  }
  return {
    stateLabel: str(value.stateLabel),
    overdue: boolOrThrow(value.overdue, "overdue"),
    asOf,
  };
}

function toTimeEntry(value: unknown): GovernedTimeEntry {
  if (!isRecord(value)) throw new ProductionClientError("invalid_response", "Entrée de temps illisible.", 200);
  const id = str(value.id);
  if (!id) throw new ProductionClientError("invalid_response", "Entrée de temps sans identifiant.", 200);
  const loggedOn = str(value.loggedOn);
  if (!isIsoDate(loggedOn)) {
    throw new ProductionClientError("invalid_response", `Date de relevé illisible : « ${loggedOn} ».`, 200);
  }
  return {
    id,
    projectId: str(value.projectId),
    deliverableId: nullableStr(value.deliverableId),
    minutesInt: intOrThrow(value.minutesInt, "minutesInt"),
    loggedOn,
    note: nullableStr(value.note),
    createdAt: str(value.createdAt),
  };
}

function toEvent(value: unknown): DeliverableEvent {
  if (!isRecord(value)) throw new ProductionClientError("invalid_response", "Événement d'état illisible.", 200);
  return {
    id: str(value.id),
    deliverableId: str(value.deliverableId),
    fromState: nullableStr(value.fromState),
    toState: str(value.toState),
    // Un événement sans horodatage n'est pas une trace : la spec exige une histoire horodatée.
    at: str(value.at),
  };
}

/** Comptes par état rendus par la base, lus avec la même exigence d'entier que tout le reste. */
function toCounts(value: unknown): StateCounts {
  if (!isRecord(value)) throw new ProductionClientError("invalid_response", "Comptes par état absents.", 200);
  return {
    todo: intOrThrow(value.todo, "counts.todo"),
    doing: intOrThrow(value.doing, "counts.doing"),
    done: intOrThrow(value.done, "counts.done"),
    blocked: intOrThrow(value.blocked, "counts.blocked"),
  };
}

function toProgress(value: unknown): ProductionProgress {
  if (!isRecord(value)) throw new ProductionClientError("invalid_response", "Avancement absent.", 200);
  const percent = intOrThrow(value.percent, "progress.percent");
  if (percent < 0 || percent > 100) {
    throw new ProductionClientError("invalid_response", `Pourcentage hors de [0..100] : ${percent}.`, 200);
  }
  return {
    total: intOrThrow(value.total, "progress.total"),
    counts: toCounts(value.counts),
    percent,
    hasDeliverables: boolOrThrow(value.hasDeliverables, "progress.hasDeliverables"),
  };
}

// --- Livrables ---------------------------------------------------------------

/**
 * LISTE des livrables d'un espace. Le chemin d'URL porte l'espace : aucun `projectId` n'est
 * transmis dans la requête, et le tenant n'a aucun chemin de lecture (FR-009).
 *
 * Le filtre d'état est confronté à la liste FERMÉE du domaine (`states.ts`, module PUR
 * importable côté navigateur) : une coquille dans un écran produit le même refus et le même
 * libellé qu'une route bornée, au lieu d'un aller-retour de 400 — et surtout pas une liste vide
 * que l'on lirait « aucun livrable dans cet état ».
 */
export async function listDeliverables(
  projectId: string,
  limit = PRODUCTION_FETCH_LIMIT,
  filter: { state?: string } = {},
): Promise<ProductionList<GovernedDeliverable>> {
  if (filter.state !== undefined && !isDeliverableState(filter.state)) {
    throw new ProductionClientError("invalid_input", `État de livrable inconnu : « ${filter.state} ».`, 0);
  }
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (filter.state) params.set("state", filter.state);
  return readList(
    await call("GET", `/api/production/projects/${encodeURIComponent(projectId)}/deliverables?${params.toString()}`),
    "deliverables",
    "de livrables",
    toDeliverable,
    bounded,
  );
}

/** Détail d'un livrable, avec son historique d'états horodaté (US1.3). */
export async function getDeliverableDetail(projectId: string, deliverableId: string): Promise<DeliverableDetail> {
  const params = new URLSearchParams({ deliverableId });
  const data = dataOf(
    await call("GET", `/api/production/projects/${encodeURIComponent(projectId)}/deliverables?${params.toString()}`),
    "de livrable",
  );
  if (!Array.isArray(data.events)) throw new ProductionClientError("invalid_response", "Historique d'états absent.", 200);
  return {
    deliverable: toDeliverable(data.deliverable),
    events: data.events.map(toEvent),
    state: toDerivedState(data.state),
    limit: intOrThrow(data.limit, "limit"),
    asOf: str(data.asOf),
  };
}

/**
 * Crée un livrable. Le contrat d'entrée ne contient NI `tenantId`, NI `projectId`, NI `state`,
 * NI avancement : le type du client ne les accepte pas, donc ils ne peuvent pas sortir d'un écran.
 */
export async function createDeliverable(
  projectId: string,
  input: { title: string; dueOn?: string | null; artifactId?: string | null; note?: string | null },
): Promise<GovernedDeliverable> {
  const data = dataOf(
    await call("POST", `/api/production/projects/${encodeURIComponent(projectId)}/deliverables`, input),
    "de création",
  );
  return toDeliverable(data.deliverable);
}

/**
 * Modifie un livrable, et c'est LA seule voie du changement d'état. Un refus du dépôt (transition
 * interdite, garde qui n'a rien écrit) lève une erreur portant le MOTIF SERVEUR TEL QUEL : c'est
 * lui qui nomme les destinations joignables, donc l'écran n'a rien à réinventer (US6.2).
 */
export async function updateDeliverable(
  projectId: string,
  deliverableId: string,
  patch: { title?: string; dueOn?: string | null; artifactId?: string | null; note?: string | null; state?: string },
): Promise<GovernedDeliverable> {
  const params = new URLSearchParams({ deliverableId });
  const data = dataOf(
    await call(
      "PATCH",
      `/api/production/projects/${encodeURIComponent(projectId)}/deliverables?${params.toString()}`,
      patch,
    ),
    "de modification",
  );
  return toDeliverable(data.deliverable);
}

/**
 * Supprime un livrable. Le refus « ce livrable porte du temps relevé » arrive en `409` avec les
 * CHIFFRES dans le message et dans `details` — l'écran les affiche, il ne les calcule pas.
 */
export async function deleteDeliverable(projectId: string, deliverableId: string): Promise<boolean> {
  const params = new URLSearchParams({ deliverableId });
  const data = dataOf(
    await call(
      "DELETE",
      `/api/production/projects/${encodeURIComponent(projectId)}/deliverables?${params.toString()}`,
    ),
    "de suppression",
  );
  return data.deleted === deliverableId;
}

// --- Temps relevés -----------------------------------------------------------

/**
 * Entrées de temps d'un espace, avec le cumul DES SEULES ENTRÉES SERVIES recalculé localement
 * par `breakDownTime` — la fonction du serveur. Un `reduce` écrit ici serait une seconde
 * arithmétique, libre de diverger à la première minute.
 */
export async function listTimeEntries(
  projectId: string,
  limit = PRODUCTION_FETCH_LIMIT,
  filter: { deliverableId?: string } = {},
): Promise<ProductionList<GovernedTimeEntry> & { shownMinutes: number; shownMinutesLabel: string }> {
  const bounded = clampLimit(limit);
  const params = new URLSearchParams({ limit: String(bounded) });
  if (filter.deliverableId) params.set("deliverableId", filter.deliverableId);
  const list = await readList(
    await call("GET", `/api/production/projects/${encodeURIComponent(projectId)}/time-entries?${params.toString()}`),
    "entries",
    "d'entrées de temps",
    toTimeEntry,
    bounded,
  );
  const shown = breakDownTime(list.items);
  if (!shown.ok) {
    throw new ProductionClientError("invalid_response", `Cumul de temps illisible : ${shown.reason}`, 200);
  }
  return { ...list, shownMinutes: shown.breakdown.totalMinutes, shownMinutesLabel: minutesLabel(shown.breakdown.totalMinutes) };
}

export async function addTimeEntry(
  projectId: string,
  input: { minutesInt: number; loggedOn?: string | null; deliverableId?: string | null; note?: string | null },
): Promise<GovernedTimeEntry> {
  const data = dataOf(
    await call("POST", `/api/production/projects/${encodeURIComponent(projectId)}/time-entries`, input),
    "d'enregistrement de temps",
  );
  return toTimeEntry(data.entry);
}

export async function deleteTimeEntry(projectId: string, entryId: string): Promise<boolean> {
  const params = new URLSearchParams({ entryId });
  const data = dataOf(
    await call("DELETE", `/api/production/projects/${encodeURIComponent(projectId)}/time-entries?${params.toString()}`),
    "de suppression",
  );
  return data.deleted === entryId;
}

// --- Agrégat d'espace --------------------------------------------------------

/**
 * L'agrégat d'un espace (GET seul côté route : un avancement ne se saisit pas, FR-004).
 *
 * Le client CONTRÔLE les deux nombres qu'il affiche : il recompte le pourcentage depuis les
 * comptes rendus par `progressFromCounts` — la même arithmétique que le serveur — et resomme le
 * temps servi par `breakDownTime`. Un faux dans `progressMatch` ou `timeMatch` n'est pas une
 * curiosité : c'est que les deux chemins ne racontent pas la même production, et ça se montre.
 *
 * NOTE HONNÊTE SUR `timeMatch` : `totalMinutes` du serveur porte sur la POPULATION ENTIÈRE, la
 * répartition servie ne porte que sur les entrées lues. Sur une liste tronquée, les deux
 * diffèrent par construction — c'est ce que dit `timeTruncated`, et c'est pourquoi le drapeau
 * traverse ce résultat au lieu d'être résolu ici.
 */
export async function getProjectSummary(projectId: string, limit = PRODUCTION_FETCH_LIMIT): Promise<ProjectSummaryResult> {
  const bounded = clampLimit(limit);
  const data = dataOf(
    await call("GET", `/api/production/projects/${encodeURIComponent(projectId)}/summary?limit=${bounded}`),
    "d'agrégat",
  );
  const progress = toProgress(data.progress);
  const totalMinutes = intOrThrow(data.totalMinutes, "totalMinutes");
  const asOf = str(data.asOf);
  if (!isIsoDate(asOf)) throw new ProductionClientError("invalid_response", `Jour jugé illisible : « ${asOf} ».`, 200);

  const byDeliverable: Record<string, number> = {};
  if (isRecord(data.byDeliverable)) {
    for (const [k, v] of Object.entries(data.byDeliverable)) byDeliverable[k] = intOrThrow(v, `byDeliverable.${k}`);
  }

  // Recompte local par la MÊME fonction pure : les comptes de la population entière donnent
  // exactement le même entier qu'au serveur, à condition que les deux lisent la même base.
  const recomputed = progressFromCounts(progress.counts);
  const servedSum = Object.values(byDeliverable).reduce((sum, v) => sum + v, 0);
  const projectOnly = intOrThrow(data.projectOnlyMinutes, "projectOnlyMinutes");

  return {
    projectId: str(data.projectId, projectId),
    progress,
    totalMinutes,
    minutesLabel: minutesLabel(totalMinutes),
    overdue: intOrThrow(data.overdue, "overdue"),
    byDeliverable,
    projectOnlyMinutes: projectOnly,
    asOf,
    limit: bounded,
    deliverablesTruncated: boolOrThrow(data.deliverablesTruncated, "deliverablesTruncated"),
    timeTruncated: boolOrThrow(data.timeTruncated, "timeTruncated"),
    progressMatch: recomputed.percent === progress.percent && recomputed.total === progress.total,
    timeMatch: servedSum + projectOnly === totalMinutes,
  };
}

/**
 * Avancement recalculé sur la liste que l'écran a déjà sous les yeux : la MÊME fonction pure
 * (`buildProgress`) que celle du serveur, donc les deux chiffres ne peuvent pas être deux
 * arithmétiques différentes (US6.3). À n'utiliser que si `truncated` est faux — sinon ce
 * pourcentage ne couvre qu'une portion, et l'écran doit le dire.
 */
export function progressFromList(deliverables: readonly GovernedDeliverable[]): ProductionProgress {
  return buildProgress(deliverables.map((d) => String(d.state)));
}

/** Cumul recalculé sur les entrées servies, par la fonction pure du domaine. */
export function timeFromList(entries: readonly GovernedTimeEntry[]): TimeByDeliverable | null {
  const result = breakDownTime(entries.map((e) => ({ deliverableId: e.deliverableId, minutesInt: e.minutesInt })));
  return result.ok ? result.breakdown : null;
}

/** Libellé d'état — lu depuis la liste fermée du domaine, jamais redonné par l'écran. */
export function stateLabel(state: string): string {
  return DELIVERABLE_STATE_LABELS[state as DeliverableState] ?? state;
}
