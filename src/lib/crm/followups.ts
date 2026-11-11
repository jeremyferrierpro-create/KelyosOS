/**
 * Feature 044 — relances commerciales (module PUR, sans I/O ni base).
 *
 * Le dépôt sait déjà dire **où** en est une affaire (`pipeline.ts`, feature 016 étendue par 044).
 * Il ne sait pas dire **ce qu'un humain a fait** pour la faire avancer. Ce module nomme cet acte —
 * canal, jour attendu, modèle de message, clôture — et rien d'autre.
 *
 * Trois lois commandent son écriture :
 *
 *  1. **l'état se dérive, il ne se stocke pas.** « À faire », « aujourd'hui », « en retard » sont
 *     lus depuis `due_on` et la date du jour **injectée**, exactement comme `erp/schedule.ts` (feature
 *     018) dérive le règlement et le retard. Le stockage produirait une écriture qui ment le
 *     lendemain — et aucun cron ne viendra la corriger, parce qu'aucun cron n'existe ici.
 *  2. **une relance est un acte, pas une exécution.** Rien dans ce module n'envoie, ne programme un
 *     réveil ou ne décide à la place du tenant : `plannedNextRelance` **propose** un palier et une
 *     date, la cadence lui est **apportée** par la politique (`crm/relance-policy.ts`). Une valeur de
 *     cadence cachée ici serait une valeur inventée.
 *  3. **les listes sont fermées et bornées**, dans le même mouvement qu'en base (`0032` : `CHECK`
 *     sur `channel`, `template_code`, `result`, appairage de la clôture). Le module refuse **avant**
 *     l'appel réseau et nomme la colonne en cause ; la contrainte reste l'autorité, l'écran ne fait
 *     que griser.
 *
 * Les montants ne passent jamais ici : une relance parle d'un devis, elle n'en calcule pas le total.
 */

import { addDaysIso, daysBetween } from "@/lib/erp/schedule";
import { isDealStage, isIsoDate, nextRelanceStage, type DealStage, type RelanceStage } from "./pipeline";

// --- Vocabulaires fermés ------------------------------------------------------

export const FOLLOWUP_CHANNELS = ["mail", "tel"] as const;
export type FollowupChannel = (typeof FOLLOWUP_CHANNELS)[number];

export const FOLLOWUP_RESULTS = [
  "answered",
  "no_answer",
  "refused",
  "rescheduled",
  "unreachable",
] as const;
export type FollowupResult = (typeof FOLLOWUP_RESULTS)[number];

export const RELANCE_TEMPLATES = ["relance_devis", "relance_attente", "relance_finale"] as const;
export type RelanceTemplate = (typeof RELANCE_TEMPLATES)[number];

export const FOLLOWUP_CHANNEL_LABELS: Record<FollowupChannel, string> = {
  mail: "E-mail",
  tel: "Appel",
};

export const FOLLOWUP_RESULT_LABELS: Record<FollowupResult, string> = {
  answered: "Réponse reçue",
  no_answer: "Sans réponse",
  refused: "Refus exprimé",
  rescheduled: "Report convenu",
  unreachable: "Injoignable",
};

export const RELANCE_TEMPLATE_LABELS: Record<RelanceTemplate, string> = {
  relance_devis: "Relance de devis",
  relance_attente: "Relance d'attente",
  relance_finale: "Relance finale",
};

/** Le palier de veille appelle son modèle : trois paliers, trois modèles, aucun quatrième. */
export const RELANCE_TEMPLATE_BY_STAGE: Record<RelanceStage, RelanceTemplate> = {
  relance_1: "relance_devis",
  relance_2: "relance_attente",
  relance_3: "relance_finale",
};

export function isFollowupChannel(value: unknown): value is FollowupChannel {
  return typeof value === "string" && (FOLLOWUP_CHANNELS as readonly string[]).includes(value);
}

export function isFollowupResult(value: unknown): value is FollowupResult {
  return typeof value === "string" && (FOLLOWUP_RESULTS as readonly string[]).includes(value);
}

export function isRelanceTemplate(value: unknown): value is RelanceTemplate {
  return typeof value === "string" && (RELANCE_TEMPLATES as readonly string[]).includes(value);
}

export function followupChannelLabel(channel: string): string {
  return isFollowupChannel(channel) ? FOLLOWUP_CHANNEL_LABELS[channel] : channel;
}

export function followupResultLabel(result: string): string {
  return isFollowupResult(result) ? FOLLOWUP_RESULT_LABELS[result] : result;
}

export function relanceTemplateLabel(template: string): string {
  return isRelanceTemplate(template) ? RELANCE_TEMPLATE_LABELS[template] : template;
}

// --- Bornes tenues par `0032` -------------------------------------------------

export const FOLLOWUP_TITLE_MAX = 200;
export const FOLLOWUP_NOTES_MAX = 2000;

/** Une cadence de veille se borne à un an : au-delà, ce n'est plus une relance, c'est un archive. */
export const RELANCE_CADENCE_MIN_DAYS = 1;
export const RELANCE_CADENCE_MAX_DAYS = 365;

// --- Les refus, nommés ---------------------------------------------------------

export type FollowupRefusalCode =
  | "FOLLOWUP_CHANNEL_UNKNOWN"
  | "FOLLOWUP_RESULT_UNKNOWN"
  | "FOLLOWUP_TEMPLATE_UNKNOWN"
  | "FOLLOWUP_TITLE_LENGTH"
  | "FOLLOWUP_NOTES_LENGTH"
  | "FOLLOWUP_DUE_DATE_INVALID"
  | "FOLLOWUP_CLOSURE_PAIRING"
  | "FOLLOWUP_CLOSURE_BEFORE_DUE"
  | "FOLLOWUP_NOT_DUE_YET"
  | "FOLLOWUP_PLAN_INCOMPLETE";

/**
 * Un refus porte un **code**, la colonne en cause et ce qui a été reçu — même forme que
 * `PricingError` (feature 043) : l'écran et la route affichent le code et le motif, jamais un
 * « erreur inconnue » ; et la chaîne `CODE — message` est testable telle quelle.
 */
export class FollowupError extends Error {
  readonly code: FollowupRefusalCode;
  readonly details: Record<string, string | number | null>;

  constructor(code: FollowupRefusalCode, message: string, details: Record<string, string | number | null> = {}) {
    super(`${code} — ${message}`);
    this.name = "FollowupError";
    this.code = code;
    this.details = details;
  }
}

// --- Validation d'entrée -------------------------------------------------------

export interface NormalizedFollowup {
  channel: FollowupChannel;
  dueOn: string;
  templateCode: RelanceTemplate;
  title: string;
  notes: string | null;
  result: FollowupResult | null;
  completedOn: string | null;
  decidedBy: string | null;
}

function texteLibre(
  value: unknown,
  champ: string,
  code: FollowupRefusalCode,
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new FollowupError(code, `${champ} est une chaîne ou rien`, { champ, recu: typeof value });
  }
  const plie = value.replace(/\s+/g, " ").trim();
  return plie.length === 0 ? null : plie;
}

/**
 * La **forme** d'une relance, jugée avant tout appel réseau. Rien n'est écrit ici : ce que renvoie
 * cette fonction est une structure que le store écrira telle quelle, colonne par colonne.
 */
export function assertFollowupInput(raw: Record<string, unknown>): NormalizedFollowup {
  const channel = raw.channel;
  if (!isFollowupChannel(channel)) {
    throw new FollowupError(
      "FOLLOWUP_CHANNEL_UNKNOWN",
      `canal de relance hors liste : ${FOLLOWUP_CHANNELS.join(", ")}`,
      { champ: "channel", recu: String(channel ?? ""), contrainte: "crm_followups_channel_chk" },
    );
  }

  const templateCode = raw.templateCode;
  if (!isRelanceTemplate(templateCode)) {
    throw new FollowupError(
      "FOLLOWUP_TEMPLATE_UNKNOWN",
      `modèle de relance hors liste : ${RELANCE_TEMPLATES.join(", ")}`,
      { champ: "template_code", recu: String(templateCode ?? ""), contrainte: "crm_followups_template_chk" },
    );
  }

  const dueOn = raw.dueOn;
  if (typeof dueOn !== "string" || !isIsoDate(dueOn)) {
    throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "le jour attendu d'une relance est un `AAAA-MM-JJ` réel", {
      champ: "due_on",
      recu: String(dueOn ?? ""),
    });
  }

  const title = texteLibre(raw.title, "title", "FOLLOWUP_TITLE_LENGTH");
  if (title === null || title.length > FOLLOWUP_TITLE_MAX) {
    throw new FollowupError(
      "FOLLOWUP_TITLE_LENGTH",
      `l'intitulé d'une relance fait de 1 à ${FOLLOWUP_TITLE_MAX} caractères`,
      { champ: "title", recu: title ?? "", longueur: title?.length ?? 0, contrainte: "crm_followups_title_chk" },
    );
  }

  const notes = texteLibre(raw.notes, "notes", "FOLLOWUP_NOTES_LENGTH");
  if (notes !== null && notes.length > FOLLOWUP_NOTES_MAX) {
    throw new FollowupError(
      "FOLLOWUP_NOTES_LENGTH",
      `les notes d'une relance font au plus ${FOLLOWUP_NOTES_MAX} caractères`,
      { champ: "notes", longueur: notes.length, contrainte: "crm_followups_notes_chk" },
    );
  }

  const brut = raw.result;
  let result: FollowupResult | null = null;
  if (brut !== null && brut !== undefined && brut !== "") {
    if (!isFollowupResult(brut)) {
      throw new FollowupError(
        "FOLLOWUP_RESULT_UNKNOWN",
        `résultat de relance hors liste : ${FOLLOWUP_RESULTS.join(", ")}`,
        { champ: "result", recu: String(brut), contrainte: "crm_followups_result_chk" },
      );
    }
    result = brut;
  }

  const brutClose = raw.completedOn;
  let completedOn: string | null = null;
  if (brutClose !== null && brutClose !== undefined && brutClose !== "") {
    if (typeof brutClose !== "string" || !isIsoDate(brutClose)) {
      throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "la date de clôture est un `AAAA-MM-JJ` réel", {
        champ: "completed_on",
        recu: String(brutClose),
      });
    }
    completedOn = brutClose;
  }

  const decidedBy = texteLibre(raw.decidedBy, "decided_by", "FOLLOWUP_CLOSURE_PAIRING");

  // Les trois faits de clôture tombent ensemble ou ne tombent pas. En base, c'est
  // `crm_followups_closure_chk` ; ici, c'est le même jugement **avant** l'écriture, avec la colonne
  // nommée — une contrainte SQL rend un code, un module rend une phrase.
  const clot = result !== null || completedOn !== null || decidedBy !== null;
  if (clot && !(result !== null && completedOn !== null && decidedBy !== null)) {
    throw new FollowupError(
      "FOLLOWUP_CLOSURE_PAIRING",
      "clôturer une relance demande un résultat, un jour et un auteur — les trois ensemble",
      {
        champ: "result / completed_on / decided_by",
        result: result ?? null,
        completed_on: completedOn ?? null,
        decided_by: decidedBy ?? null,
        contrainte: "crm_followups_closure_chk",
      },
    );
  }

  if (result !== null && completedOn !== null && daysBetween(dueOn, completedOn) < 0) {
    throw new FollowupError(
      "FOLLOWUP_CLOSURE_BEFORE_DUE",
      "une relance ne se clôt pas avant le jour où elle est attendue",
      { champ: "completed_on", recu: completedOn, attendu: dueOn, jours_avant: -daysBetween(dueOn, completedOn) },
    );
  }

  return { channel, dueOn, templateCode, title, notes, result, completedOn, decidedBy };
}

// --- Clôture (le geste humain, jugé seul) --------------------------------------

export interface NormalizedClosure {
  result: FollowupResult;
  completedOn: string;
}

/**
 * La **clôture** d'une relance, jugée sans rejuger sa programmation : un résultat de la liste fermée
 * et un jour réel. Le troisième fait de `crm_followups_closure_chk`, `decided_by`, n'est **pas** ici :
 * il vient du principal authentifié côté serveur, jamais d'un corps de requête — une autorité choisie
 * par le client serait un fait inventé.
 *
 * Le dépôt (`crm/followups-store.ts`) **rappelle** cette fonction avant d'écrire, exactement comme il
 * rappelle `assertFollowupInput` : la loi reste dans le module pur, le SQL reste dans le dépôt.
 */
export function assertClosureInput(raw: { result: unknown; completedOn: unknown }): NormalizedClosure {
  if (!isFollowupResult(raw.result)) {
    throw new FollowupError(
      "FOLLOWUP_RESULT_UNKNOWN",
      `résultat de relance hors liste : ${FOLLOWUP_RESULTS.join(", ")}`,
      { champ: "result", recu: String(raw.result ?? ""), contrainte: "crm_followups_result_chk" },
    );
  }
  if (typeof raw.completedOn !== "string" || !isIsoDate(raw.completedOn)) {
    throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "le jour de clôture est un `AAAA-MM-JJ` réel", {
      champ: "completed_on",
      recu: String(raw.completedOn ?? ""),
    });
  }
  return { result: raw.result, completedOn: raw.completedOn };
}

// --- État DÉRIVÉ ---------------------------------------------------------------

export type FollowupDueState = "done" | "overdue" | "today" | "scheduled" | "invalid";

/**
 * Où en est la relance **aujourd'hui** — quatre lectures, une seule écriture : la base ne porte
 * que `due_on` et le résultat. Un état stocké mentirait dès le lendemain de sa date d'écriture.
 *
 * `today` est distinct de `scheduled` parce que l'écran demande « ce que l'on peut faire ce matin »,
 * et `invalid` rend lisible une date que la base n'aurait jamais laissé écrire (une ligne posée par
 * un autre chemin qu'une route) plutôt que de la classer silencieusement « à faire ».
 */
export function dueStateOf(input: {
  result: string | null;
  dueOn: string;
  todayIso: string;
}): FollowupDueState {
  if (input.result !== null && input.result !== undefined && input.result !== "") return "done";
  if (!isIsoDate(input.dueOn) || !isIsoDate(input.todayIso)) return "invalid";
  const ecart = daysBetween(input.dueOn, input.todayIso);
  if (ecart > 0) return "overdue";
  if (ecart === 0) return "today";
  return "scheduled";
}

/** Les cinq lectures possibles de l'état dérivé — la liste fermée, dans l'ordre du rendu. */
export const DUE_STATES = ["done", "overdue", "today", "scheduled", "invalid"] as const;

/**
 * Garde de fermeture sur l'État dérivé. Elle existe pour le **navigateur** : une valeur relue d'une
 * route ne se devine pas, elle se juge — et un écran qui afficherait `dueState` tel quel rendrait
 * lisible ce que la base n'a jamais pu écrire.
 */
export function isFollowupDueState(value: unknown): value is FollowupDueState {
  return typeof value === "string" && DUE_STATES.includes(value as FollowupDueState);
}

export function dueStateLabel(state: FollowupDueState): string {
  return { done: "Faite", overdue: "En retard", today: "Aujourd'hui", scheduled: "Programmée", invalid: "Date invalide" }[
    state
  ];
}

/**
 * Une relance est-elle exécutable ce jour ? Refuser ici est ce qui empêche l'écran de proposer
 * « envoyer » sur une relance programmée dans six jours — et, plus tard, ce que rejouera la preuve
 * live : la machine ne se réveille pas, elle **refuse** tant que le jour n'est pas venu.
 */
export function assertExecutableOn(input: { dueOn: string; todayIso: string }): {
  executable: true;
  dueState: FollowupDueState;
} {
  if (!isIsoDate(input.dueOn)) {
    throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "le jour attendu d'une relance est un `AAAA-MM-JJ` réel", {
      champ: "due_on",
      recu: input.dueOn,
    });
  }
  if (!isIsoDate(input.todayIso)) {
    throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "la date du jour injectée est un `AAAA-MM-JJ` réel", {
      champ: "today",
      recu: input.todayIso,
    });
  }
  const restant = daysBetween(input.todayIso, input.dueOn);
  if (restant > 0) {
    throw new FollowupError("FOLLOWUP_NOT_DUE_YET", "une relance à date future n'est pas exécutable", {
      champ: "due_on",
      recu: input.dueOn,
      aujourd_hui: input.todayIso,
      jours_restants: restant,
    });
  }
  return { executable: true, dueState: dueStateOf({ result: null, dueOn: input.dueOn, todayIso: input.todayIso }) };
}

// --- Projection --------------------------------------------------------------

export interface RelancePlan {
  stage: RelanceStage;
  templateCode: RelanceTemplate;
  dueOn: string;
}

/**
 * Le prochain palier de veille d'une affaire, **et sa date**, sans rien décider :
 *   * `proposal` et `negotiation` entrent en veille (`relance_1`) ;
 *   * `relance_1` → `relance_2` → `relance_3` ;
 *   * après `relance_3`, et pour une affaire close (`won`, `lost`, `dead`) ou trop en amont
 *     (`new`, `qualified`), **rien** n'est proposé — la sortie s'appelle une issue, et un humain la
 *     demande ;
 *   * la cadence est **apportée** par la politique : pas de valeur par défaut cachée dans le moteur.
 */
export function plannedNextRelance(input: {
  stage: string;
  todayIso: string;
  cadenceDays: number;
}): RelancePlan | null {
  if (
    !Number.isInteger(input.cadenceDays) ||
    input.cadenceDays < RELANCE_CADENCE_MIN_DAYS ||
    input.cadenceDays > RELANCE_CADENCE_MAX_DAYS
  ) {
    throw new FollowupError(
      "FOLLOWUP_PLAN_INCOMPLETE",
      `la cadence de veille est un entier de ${RELANCE_CADENCE_MIN_DAYS} à ${RELANCE_CADENCE_MAX_DAYS} jours — elle s'apporte, elle ne s'invente pas`,
      {
        champ: "cadence_days",
        recu: String(input.cadenceDays),
        attendu_min: RELANCE_CADENCE_MIN_DAYS,
        attendu_max: RELANCE_CADENCE_MAX_DAYS,
      },
    );
  }
  if (!isIsoDate(input.todayIso)) {
    throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "la date du jour injectée est un `AAAA-MM-JJ` réel", {
      champ: "today",
      recu: input.todayIso,
    });
  }
  if (!isDealStage(input.stage)) return null;

  const suite = nextRelanceStage(input.stage as DealStage);
  if (suite === null) return null;

  const dueOn = addDaysIso(input.todayIso, input.cadenceDays);
  if (dueOn === null) {
    throw new FollowupError("FOLLOWUP_DUE_DATE_INVALID", "le calcul de la prochaine relance ne rend pas une date réelle", {
      champ: "due_on",
      recu: input.todayIso,
      cadence: input.cadenceDays,
    });
  }
  return { stage: suite, templateCode: RELANCE_TEMPLATE_BY_STAGE[suite], dueOn };
}
