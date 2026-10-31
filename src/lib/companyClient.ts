/**
 * Feature 027 — client navigateur de l'identité du vendeur GOUVERNÉE.
 *
 * Même discipline que `erpClient` et `mailClient` : same-origin, cookie de session HttpOnly
 * envoyé automatiquement, aucun bearer manipulé, aucun module serveur importé (donc aucun secret
 * dans le bundle). Ce qui s'y ajoute regarde la nature de la donnée :
 *
 *   1. **Un refus lève une `CompanyClientError`**, porteuse du code machine ET de `details`.
 *      Un `null` silencieux se lirait « aucune identité » alors que la session est expirée ou que
 *      la portée manque — et sur un écran d'identité légale, confondre « absent » et « interdit »
 *      ferait saisir à l'utilisateur des mentions que son compte n'a pas le droit de voir.
 *   2. **Rien n'est deviné.** Une valeur absente de la réponse devient `null`, jamais `""` ni un
 *      repli français. La casse et les espaces ne sont pas réparés ici : la normalisation vit à
 *      l'entrée serveur (`src/lib/company/company-input.ts`), et une deuxième copie côté client
 *      serait une deuxième vérité.
 *   3. **Le verdict d'émission est lu, pas recalculé** : le motif vient du serveur, seul endroit
 *      où la règle est écrite. L'écran le MONTRE ; il ne décide pas que « ça doit aller ». Son
 *      LIBELLÉ vient du même module que le motif (`fiscal/refusal`), pas d'une copie ici : une
 *      table de traductions doublonnée dans le client serait une seconde vérité, et c'est le
 *      mécanisme par lequel un écran se met à mentir sans que le serveur ait changé.
 *      `refusal.ts` est importable ici parce qu'il est PUR (aucun I/O, aucun secret).
 */
import { IS_STATIC } from "@/lib/env";
import { fiscalRefusalLabel, isFiscalRefusal } from "@/lib/fiscal/refusal";
import { etatAdministratifLabel } from "@/lib/company/lookup";

export class CompanyClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    status: number,
    correlationId?: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "CompanyClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
    this.details = details;
  }
}

/** Les 20 mentions saisissables + le drapeau de test, telles que la route les rend. */
export interface CompanyProfileView {
  legalName: string | null;
  legalForm: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  city: string | null;
  countryCode: string | null;
  siren: string | null;
  siret: string | null;
  vatNumber: string | null;
  rcs: string | null;
  capitalCents: number | null;
  capitalCurrency: string | null;
  iban: string | null;
  bic: string | null;
  vatOnDebits: boolean | null;
  locale: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  /**
   * `null` = le serveur ne l'a pas dit. Un drapeau inconnu ne peut JAMAIS être rendu comme
   * « vrai vendeur » : afficher une identité de test comme une identité légale réelle est
   * exactement la confusion que le marqueur `is_test_data` existe pour empêcher.
   */
  isTestData: boolean | null;
}

export interface EmissionVerdict {
  ready: boolean;
  reason: string | null;
  missing: string[];
  invalid: string[];
}

export interface LookupProposal {
  proposal: Partial<CompanyProfileView>;
  /** Code brut de l'annuaire (`A`, `C`, `F`), conservé tel quel : c'est une DONNÉE. */
  etatAdministratif: string | null;
  /** Libellé français calculé par le module qui connaît la codification, pas par l'écran. */
  etatLabel: string | null;
  legalFormCode: string | null;
  naf: string | null;
  source: string;
  written: boolean;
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

const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const boolOrNull = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Une valeur absente ou de mauvais type devient `null` : l'écran ne verra jamais un repli. */
function toProfile(value: unknown): CompanyProfileView {
  const o = isRecord(value) ? value : {};
  return {
    legalName: strOrNull(o.legalName),
    legalForm: strOrNull(o.legalForm),
    addressLine1: strOrNull(o.addressLine1),
    addressLine2: strOrNull(o.addressLine2),
    postalCode: strOrNull(o.postalCode),
    city: strOrNull(o.city),
    countryCode: strOrNull(o.countryCode),
    siren: strOrNull(o.siren),
    siret: strOrNull(o.siret),
    vatNumber: strOrNull(o.vatNumber),
    rcs: strOrNull(o.rcs),
    capitalCents: numOrNull(o.capitalCents),
    capitalCurrency: strOrNull(o.capitalCurrency),
    iban: strOrNull(o.iban),
    bic: strOrNull(o.bic),
    vatOnDebits: boolOrNull(o.vatOnDebits),
    locale: strOrNull(o.locale),
    email: strOrNull(o.email),
    phone: strOrNull(o.phone),
    website: strOrNull(o.website),
    isTestData: boolOrNull(o.isTestData),
  };
}

function toVerdict(value: unknown): EmissionVerdict {
  const o = isRecord(value) ? value : {};
  return {
    ready: o.ready === true,
    reason: strOrNull(o.reason),
    missing: strList(o.missing),
    invalid: strList(o.invalid),
  };
}

async function call(
  method: "GET" | "PATCH" | "POST",
  path: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  if (IS_STATIC) throw new CompanyClientError("static", "Version statique : le serveur est absent.", 0);

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new CompanyClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }
  if (json === null) {
    throw new CompanyClientError("invalid_response", "Réponse illisible du runtime.", res.status);
  }
  const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
  if (json.ok !== true || !isRecord(json.data)) {
    const err = isRecord(json.error) ? json.error : {};
    throw new CompanyClientError(
      typeof err.code === "string" ? err.code : "unknown",
      typeof err.message === "string" ? err.message : "Refus du runtime.",
      res.status,
      correlationId,
      err.details,
    );
  }
  return json.data;
}

/** Lit le profil du tenant de la session + le verdict d'émission. Lève au lieu de rendre vide. */
export async function loadCompanyProfile(): Promise<{ profile: CompanyProfileView; emission: EmissionVerdict }> {
  const data = await call("GET", "/api/company");
  return { profile: toProfile(data.profile), emission: toVerdict(data.emission) };
}

/** Envoie un patch PARTIEL (clé absente = non touchée ; `null` = effacement). */
export async function saveCompanyProfile(
  patch: Partial<Record<keyof CompanyProfileView, string | number | boolean | null>>,
): Promise<{ profile: CompanyProfileView; emission: EmissionVerdict; updated: string[] }> {
  const data = await call("PATCH", "/api/company", patch);
  return {
    profile: toProfile(data.profile),
    emission: toVerdict(data.emission),
    updated: strList(data.updated),
  };
}

/**
 * Demande une PROPOSITION à l'annuaire. N'écrit jamais : le retour est à relire par l'humain.
 * Un `lookup_no_result` arrive ici comme `CompanyClientError` de code `not_found` — l'écran lit
 * `details.reason` pour dire « inconnu » plutôt que « erreur ».
 */
export async function requestCompanyLookup(q: string): Promise<LookupProposal> {
  const data = await call("POST", "/api/company/lookup", { q });
  const etat = strOrNull(data.etatAdministratif);
  return {
    proposal: toProfile(data.proposal),
    etatAdministratif: etat,
    etatLabel: etatAdministratifLabel(etat),
    legalFormCode: strOrNull(data.legalFormCode),
    naf: strOrNull(data.naf),
    source: typeof data.source === "string" ? data.source : "",
    written: data.written === true,
  };
}

/**
 * Un motif de refus devient son libellé français, celui que le serveur a lui-même écrit.
 * Une chaîne inconnue (motif hors union, réponse d'un autre runtime) est rendue TELLE QUELLE :
 * l'écran préfère afficher un code brut plutôt qu'un libellé plaqué sur un motif qu'il ne
 * connaît pas — traduire l'inconnu serait inventer.
 */
export function emissionReasonLabel(reason: string | null): string | null {
  if (reason === null) return null;
  return isFiscalRefusal(reason) ? fiscalRefusalLabel(reason) : reason;
}
