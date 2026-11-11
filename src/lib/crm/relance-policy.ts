/**
 * Feature 044 — la **politique** de cadence des relances (module PUR, sans I/O ni base).
 *
 * La décision D-3 du propriétaire laisse la cadence au choix du tenant. Ce module ne tranche pas à sa
 * place : il **rend atteignable** la politique signée (`signed_cadence`) et **implémente** le défaut le
 * plus strict, le cas par cas (`per_case`) — celui où un humain donne lui-même le nombre de jours.
 *
 * Ce qu'il ne livre **pas**, et c'est le cœur du fichier : aucune autorisation d'exécuter seule.
 * Trois faits du dépôt le commandent, tous mesurés (`specs/044/plan.md` § 1) :
 *   * **aucun planificateur n'existe** ici (0 cron, 0 job, 0 réveil nocturne) ;
 *   * `mail/transport.ts` porte un verdict **`blocked`** mesuré — le SMTP du dépôt n'est pas branché ;
 *   * la gouvernance déjà écrite (`src/lib/catalogue/engines.ts:868,919`, `ServerNotifications.tsx:26`)
 *     compte les **gestes humains** et renvoie la relance à l'humain.
 *
 * Une politique signée change donc la **cadence**, jamais le **moteur** : `automationAllowed` renvoie
 * `false` par construction, avec son motif. Le jour où un planificateur serait décidé, ce serait une
 * autre unité, avec une autre décision — pas une constante à retourner ici.
 */

import { isIsoDate } from "./pipeline";
import { RELANCE_CADENCE_MAX_DAYS, RELANCE_CADENCE_MIN_DAYS } from "./followups";

export const RELANCE_POLICIES = ["per_case", "signed_cadence"] as const;
export type RelancePolicyCode = (typeof RELANCE_POLICIES)[number];

/** Le défaut du dépôt : le cas par cas. Une cadence pré-approuvée s'écrit, elle ne se déduit pas. */
export const DEFAULT_RELANCE_POLICY: RelancePolicyCode = "per_case";

export const RELANCE_POLICY_LABELS: Record<RelancePolicyCode, string> = {
  per_case: "Cas par cas (l'humain donne le délai à chaque relance)",
  signed_cadence: "Cadence signée (politique écrite, avec auteur et date)",
};

export function isRelancePolicyCode(value: unknown): value is RelancePolicyCode {
  return typeof value === "string" && (RELANCE_POLICIES as readonly string[]).includes(value);
}

export function relancePolicyLabel(policy: string): string {
  return isRelancePolicyCode(policy) ? RELANCE_POLICY_LABELS[policy] : policy;
}

export type PolicyRefusalCode =
  | "RELANCE_POLICY_UNKNOWN"
  | "RELANCE_POLICY_UNSIGNED"
  | "RELANCE_POLICY_DATE_INVALID"
  | "RELANCE_CADENCE_MISSING"
  | "RELANCE_CADENCE_OUT_OF_BOUNDS";

/** Une cadence pré-approuvée est un **acte écrit** : qui, quand, combien. Les trois ou rien. */
export interface SignedCadence {
  by: string;
  on: string;
  days: number;
}

export type CadenceVerdict =
  | {
      ok: true;
      days: number;
      source: "per_case" | "politique_signee";
      signataire: string | null;
      motiveeLe: string | null;
      policy: RelancePolicyCode;
    }
  | { ok: false; code: PolicyRefusalCode; message: string; details: Record<string, string | number | null> };

function refus(
  code: PolicyRefusalCode,
  message: string,
  details: Record<string, string | number | null> = {},
): CadenceVerdict {
  return { ok: false, code, message, details };
}

function joursValides(days: unknown): number | null {
  return typeof days === "number" &&
    Number.isInteger(days) &&
    days >= RELANCE_CADENCE_MIN_DAYS &&
    days <= RELANCE_CADENCE_MAX_DAYS
    ? days
    : null;
}

/**
 * Combien de jours entre deux paliers de veille, et **d'où** vient ce nombre.
 *
 * `todayIso` est **injecté** (jamais lu d'une horloge) : une signature datée dans le futur serait une
 * politique qui n'existe pas encore, et la juger valable dépendrait du jour où le code tourne.
 */
export function resolveCadence(input: {
  policy?: unknown;
  requestedDays?: unknown;
  signed?: unknown;
  todayIso: string;
}): CadenceVerdict {
  const policy = input.policy === undefined || input.policy === null || input.policy === ""
    ? DEFAULT_RELANCE_POLICY
    : input.policy;
  if (!isRelancePolicyCode(policy)) {
    return refus("RELANCE_POLICY_UNKNOWN", `politique de relance hors liste : ${RELANCE_POLICIES.join(", ")}`, {
      champ: "relance_policy",
      recu: String(policy),
    });
  }

  if (policy === "per_case") {
    if (input.requestedDays === undefined || input.requestedDays === null || input.requestedDays === "") {
      return refus("RELANCE_CADENCE_MISSING", "en cas par cas, le nombre de jours est apporté par l'humain", {
        champ: "requested_days",
        politique: policy,
      });
    }
    const jours = joursValides(input.requestedDays);
    if (jours === null) {
      return refus(
        "RELANCE_CADENCE_OUT_OF_BOUNDS",
        `un délai de veille est un entier de ${RELANCE_CADENCE_MIN_DAYS} à ${RELANCE_CADENCE_MAX_DAYS} jours`,
        { champ: "requested_days", recu: String(input.requestedDays) },
      );
    }
    return {
      ok: true,
      days: jours,
      source: "per_case",
      signataire: null,
      motiveeLe: null,
      policy,
    };
  }

  // `signed_cadence`
  const signe = input.signed;
  if (signe === null || signe === undefined || typeof signe !== "object") {
    return refus(
      "RELANCE_POLICY_UNSIGNED",
      "une cadence pré-approuvée s'écrit : un auteur, une date, un nombre de jours",
      { champ: "signed_cadence", politique: policy, recu: signe === undefined ? "absent" : String(signe) },
    );
  }
  const { by, on, days } = signe as Partial<SignedCadence>;
  const signataire = typeof by === "string" ? by.replace(/\s+/g, " ").trim() : "";
  if (signataire.length === 0) {
    return refus("RELANCE_POLICY_UNSIGNED", "la politique signée porte un auteur, ou elle n'est pas signée", {
      champ: "signed_cadence.by",
      politique: policy,
    });
  }
  if (typeof on !== "string" || !isIsoDate(on)) {
    return refus("RELANCE_POLICY_DATE_INVALID", "la date d'une politique signée est un `AAAA-MM-JJ` réel", {
      champ: "signed_cadence.on",
      recu: String(on ?? ""),
    });
  }
  if (!isIsoDate(input.todayIso)) {
    return refus("RELANCE_POLICY_DATE_INVALID", "la date du jour injectée est un `AAAA-MM-JJ` réel", {
      champ: "today",
      recu: input.todayIso,
    });
  }
  if (on > input.todayIso) {
    return refus(
      "RELANCE_POLICY_DATE_INVALID",
      "une politique signée à une date future n'a pas encore d'effet",
      { champ: "signed_cadence.on", recu: on, aujourd_hui: input.todayIso },
    );
  }
  const jours = joursValides(days);
  if (jours === null) {
    return refus(
      "RELANCE_CADENCE_OUT_OF_BOUNDS",
      `la cadence d'une politique signée est un entier de ${RELANCE_CADENCE_MIN_DAYS} à ${RELANCE_CADENCE_MAX_DAYS} jours`,
      { champ: "signed_cadence.days", recu: String(days ?? "") },
    );
  }
  return {
    ok: true,
    days: jours,
    source: "politique_signee",
    signataire,
    motiveeLe: on,
    policy,
  };
}

/**
 * La machine peut-elle relancer seule ? **Non**, par construction et pour trois motifs mesurés (voir
 * l'en-tête). La réponse est écrite en `false` littéral : la rendre conditionnelle serait déjà
 * décider à la place du propriétaire, sans décision écrite.
 *
 * Le verdict est pourtant **nommé** dans le motif — une refusal qui dirait « non » sans redire ce qui
 * a été vérifié serait incompréhensible à l'écran, et le refus doit être lisible pour être contestable.
 */
export function automationAllowed(verdict: Extract<CadenceVerdict, { ok: true }>): {
  allowed: false;
  motif: string;
} {
  const origine =
    verdict.source === "politique_signee" && verdict.signataire !== null && verdict.motiveeLe !== null
      ? `Une cadence de ${verdict.days} jours signée par « ${verdict.signataire} » le ${verdict.motiveeLe}`
      : `Une cadence de ${verdict.days} jours donnée au cas par cas`;
  return {
    allowed: false,
    motif: `${origine} ne délègue aucun geste : ce dépôt ne contient aucun planificateur, le transport de messagerie porte le verdict mesuré \`blocked\`, et la gouvernance compte les tentatives comme des gestes humains.`,
  };
}
