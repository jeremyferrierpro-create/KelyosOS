/**
 * specs/043 T022/T023 (FR-006, FR-007, D14) — client navigateur du paramétrage tarifaire
 * et des prestations.
 *
 * Même discipline que `companyClient` : même origine, cookie de session envoyé automatiquement,
 * aucun bearer manipulé, **aucun module serveur importé**. Ce qui s'y ajoute regarde ce que
 * l'écran a le droit de croire :
 *
 *   1. **Un refus lève une `PricingClientError`** porteuse du code machine ET du `details` du
 *      serveur. Un `null` silencieux sur un 403 se lirait « cet atelier n'a aucune carte de taux »
 *      alors que la portée manque — et un formulaire rendu sur cette croyance ferait saisir des
 *      dates à quelqu'un qui n'a pas le droit de les écrire.
 *   2. **Aucune addition ici.** Les montants et les points de base traversent ce module **tels que
 *      le serveur les a rendus** ; les deux seules opérations autorisées sont des opérations
 *      d'**écriture** (`eurosLabel` découpe un entier pour l'affichage ; la saisie inverse réutilise
 *      `parseEuroAmount` de `src/lib/company/capital.ts`, pas un second parseur). Le calcul du prix
 *      vit dans `src/lib/pricing/` et nulle part ailleurs — c'est l'invariant 6, et une deuxième
 *      copie dans le navigateur est exactement la façon dont un écran se met à mentir sur un devis.
 *   3. **Les listes fermées ne sont pas redéclarées** : les codes viennent de
 *      `@/lib/pricing/refs` (module PUR, importable côté client) et les libellés de
 *      `@/lib/services/services-input`. Une table de traduction doublonnée ici serait une seconde
 *      vérité, périmée dès qu'une liste bouge.
 *   4. **Une carte se lit par ses dates**, jamais par une « valeur en cours » (D14) : `periodeLabel`
 *      rend « à compter du … », parce qu'une carte n'est pas un tarif, c'est une **période**.
 */
import { IS_STATIC } from "@/lib/env";

export class PricingClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly correlationId?: string;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, correlationId?: string, details?: unknown) {
    super(message);
    this.name = "PricingClientError";
    this.code = code;
    this.status = status;
    this.correlationId = correlationId;
    this.details = details;
  }
}

/* ------------------------------------------------------------------ Vues (colonnes rendues par les routes) */

export interface FamilyView {
  id: string;
  code: string;
  label: string;
  targetMarginBps: number;
}

export interface PricingSettingsView {
  defaultCurrency: string;
  defaultPaymentTermCode: string | null;
  engineVersion: string;
  families: FamilyView[];
}

export interface RateCardView {
  id: string;
  rateKind: string;
  familyId: string | null;
  roleCode: string | null;
  rateCents: number;
  currency: string;
  unit: string;
  validFrom: string;
  validTo: string | null;
  note: string | null;
}

export interface ServiceView {
  id: string;
  familyCode: string;
  code: string;
  title: string;
  unit: string;
  description: string | null;
  active: boolean;
  recurrenceYears: number | null;
}

/** Les totaux **du serveur** — l'écran les affiche, il ne les calcule pas. */
export interface EstimateVersion {
  id: string;
  number: string;
  status: string;
  currency: string;
  engineVersion: string;
  subtotalCents: number;
  taxBps: number;
  taxCents: number;
  totalCents: number;
  costCents: number | null;
  marginBps: number | null;
}

export interface EstimateLine {
  position: number;
  description: string;
  quantityHundredths: number;
  rateCents: number;
  rateUnit: string;
  lineTotalCents: number;
  cardValidFrom: string | null;
  resolvedFrom?: { familyCode: string | null; roleCode: string | null; rateKind: string; currency: string; at: string | null };
}

export interface EstimateResult {
  version: EstimateVersion;
  lines: EstimateLine[];
  digest: string;
  engineVersion: string;
}

/* ------------------------------------------------------------------ Enveloppe */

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
const numOr0 = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<Record<string, unknown>> {
  if (IS_STATIC) throw new PricingClientError("static", "Version statique : le serveur est absent.", 0);

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body !== undefined ? { "content-type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new PricingClientError("network", "Runtime injoignable.", 0);
  }

  let json: Envelope | null = null;
  try {
    json = (await res.json()) as Envelope;
  } catch {
    json = null;
  }
  if (json === null) throw new PricingClientError("invalid_response", "Réponse illisible du runtime.", res.status);

  const correlationId = typeof json.correlationId === "string" ? json.correlationId : undefined;
  if (json.ok !== true || !isRecord(json.data)) {
    const err = isRecord(json.error) ? json.error : {};
    throw new PricingClientError(
      typeof err.code === "string" ? err.code : "unknown",
      typeof err.message === "string" ? err.message : "Refus du runtime.",
      res.status,
      correlationId,
      err.details,
    );
  }
  return json.data;
}

/* ------------------------------------------------------------------ Écriture / lecture des réglages (T018) */

function reglages(value: unknown): PricingSettingsView {
  const o = isRecord(value) ? value : {};
  const familles = Array.isArray(o.families) ? o.families : [];
  return {
    defaultCurrency: typeof o.defaultCurrency === "string" ? o.defaultCurrency : "",
    defaultPaymentTermCode: strOrNull(o.defaultPaymentTermCode),
    engineVersion: typeof o.engineVersion === "string" ? o.engineVersion : "",
    families: familles.map((f) => {
      const x = isRecord(f) ? f : {};
      return {
        id: typeof x.id === "string" ? x.id : "",
        code: typeof x.code === "string" ? x.code : "",
        label: typeof x.label === "string" ? x.label : "",
        targetMarginBps: numOr0(x.targetMarginBps),
      };
    }),
  };
}

export async function loadPricingSettings(): Promise<PricingSettingsView> {
  return reglages(await call("GET", "/api/settings/pricing"));
}

/** Patch **partiel** : une clé absente n'est pas touchée (contrat de `PricingSettingsPatchSchema`). */
export async function savePricingSettings(patch: {
  defaultCurrency?: string;
  defaultPaymentTermCode?: string | null;
  familyMargins?: Array<{ code: string; targetMarginBps: number }>;
}): Promise<PricingSettingsView> {
  return reglages(await call("POST", "/api/settings/pricing", patch));
}

/* ------------------------------------------------------------------ Cartes de taux (T019) */

function carte(value: unknown): RateCardView {
  const o = isRecord(value) ? value : {};
  return {
    id: typeof o.id === "string" ? o.id : "",
    rateKind: typeof o.rateKind === "string" ? o.rateKind : "",
    familyId: strOrNull(o.familyId),
    roleCode: strOrNull(o.roleCode),
    rateCents: numOr0(o.rateCents),
    currency: typeof o.currency === "string" ? o.currency : "",
    unit: typeof o.unit === "string" ? o.unit : "",
    validFrom: typeof o.validFrom === "string" ? o.validFrom : "",
    validTo: strOrNull(o.validTo),
    note: strOrNull(o.note),
  };
}

export async function listRateCards(filtre: { rateKind?: string; familyCode?: string; roleCode?: string } = {}): Promise<RateCardView[]> {
  const query = new URLSearchParams();
  for (const [cle, valeur] of Object.entries(filtre)) {
    if (valeur !== undefined) query.set(cle, valeur);
  }
  const data = await call("GET", `/api/settings/pricing/rate-cards${query.toString() ? `?${query}` : ""}`);
  const cartes = Array.isArray(data.cartes) ? data.cartes : [];
  return cartes.map(carte);
}

export async function addRateCard(entree: {
  rateKind: string;
  familyCode: string;
  roleCode?: string | null;
  rateCents: number;
  currency: string;
  unit: string;
  validFrom: string;
  note?: string;
}): Promise<RateCardView> {
  const data = await call("POST", "/api/settings/pricing/rate-cards", entree);
  return carte(data.card);
}

/**
 * **Clôurer** une carte — le seul `PATCH` qui existe (`RATE_CARD_IMMUTABLE`). `validTo` est la date
 * de début de la suivante : la convention `[)` fait que les deux périodes ne se chevauchent pas.
 */
export async function closeRateCard(id: string, validTo: string): Promise<RateCardView> {
  const data = await call("PATCH", "/api/settings/pricing/rate-cards", { id, validTo });
  return carte(data.card);
}

/* ------------------------------------------------------------------ Prestations et chiffrage (T020, T021) */

export async function listServices(filtre: { familyCode?: string; active?: boolean } = {}): Promise<ServiceView[]> {
  const query = new URLSearchParams();
  if (filtre.familyCode !== undefined) query.set("familyCode", filtre.familyCode);
  if (filtre.active !== undefined) query.set("active", String(filtre.active));
  const data = await call("GET", `/api/erp/services${query.toString() ? `?${query}` : ""}`);
  const services = Array.isArray(data.services) ? data.services : [];
  return services.map((s) => {
    const o = isRecord(s) ? s : {};
    return {
      id: typeof o.id === "string" ? o.id : "",
      familyCode: typeof o.familyCode === "string" ? o.familyCode : "",
      code: typeof o.code === "string" ? o.code : "",
      title: typeof o.title === "string" ? o.title : "",
      unit: typeof o.unit === "string" ? o.unit : "",
      description: strOrNull(o.description),
      active: o.active === true,
      recurrenceYears: numOrNull(o.recurrenceYears),
    };
  });
}

export async function createService(entree: {
  code: string;
  title: string;
  familyCode: string;
  unit: string;
  description?: string;
  active?: boolean;
  recurrenceYears?: number | null;
}): Promise<ServiceView> {
  const data = await call("POST", "/api/erp/services", entree);
  const o = isRecord(data.service) ? data.service : {};
  return {
    id: typeof o.id === "string" ? o.id : "",
    familyCode: typeof o.familyCode === "string" ? o.familyCode : "",
    code: typeof o.code === "string" ? o.code : "",
    title: typeof o.title === "string" ? o.title : "",
    unit: typeof o.unit === "string" ? o.unit : "",
    description: strOrNull(o.description),
    active: o.active === true,
    recurrenceYears: numOrNull(o.recurrenceYears),
  };
}

/**
 * Demande un chiffrage. Le corps envoyé ne contient **aucun total** : la route les ignore et le
 * moteur les produit. Ce que la réponse rend est la seule vérité du prix à l'écran.
 */
export async function estimate(entree: {
  at: string;
  taxBps: number;
  currency?: string;
  items: Array<
    | { kind: "service"; serviceId: string; quantityHundredths?: number }
    | { kind: "custom"; description: string; rateCents: number; unit: string; quantityHundredths: number }
  >;
}): Promise<EstimateResult> {
  const data = await call("POST", "/api/erp/services/estimate", entree);
  const v = isRecord(data.version) ? data.version : {};
  const lignes = Array.isArray(data.lines) ? data.lines : [];
  return {
    version: {
      id: typeof v.id === "string" ? v.id : "",
      number: typeof v.number === "string" ? v.number : "",
      status: typeof v.status === "string" ? v.status : "",
      currency: typeof v.currency === "string" ? v.currency : "",
      engineVersion: typeof v.engineVersion === "string" ? v.engineVersion : "",
      subtotalCents: numOr0(v.subtotalCents),
      taxBps: numOr0(v.taxBps),
      taxCents: numOr0(v.taxCents),
      totalCents: numOr0(v.totalCents),
      costCents: numOrNull(v.costCents),
      marginBps: numOrNull(v.marginBps),
    },
    lines: lignes.map((l) => {
      const o = isRecord(l) ? l : {};
      const r = isRecord(o.resolvedFrom) ? o.resolvedFrom : undefined;
      return {
        position: numOr0(o.position),
        description: typeof o.description === "string" ? o.description : "",
        quantityHundredths: numOr0(o.quantityHundredths),
        rateCents: numOr0(o.rateCents),
        rateUnit: typeof o.rateUnit === "string" ? o.rateUnit : "",
        lineTotalCents: numOr0(o.lineTotalCents),
        cardValidFrom: strOrNull(o.cardValidFrom),
        resolvedFrom: r
          ? {
              familyCode: strOrNull(r.familyCode),
              roleCode: strOrNull(r.roleCode),
              rateKind: typeof r.rateKind === "string" ? r.rateKind : "",
              currency: typeof r.currency === "string" ? r.currency : "",
              at: strOrNull(r.at),
            }
          : undefined,
      };
    }),
    digest: typeof data.digest === "string" ? data.digest : "",
    engineVersion: typeof data.engineVersion === "string" ? data.engineVersion : "",
  };
}

/* ------------------------------------------------------------------ Affichage — DECIDE DE CE QUI EST ÉCRIT, NE CALCULE PAS LE PRIX */

/**
 * Un entier de centimes devient une chaîne lisible. La virgule n'existe pas : découpage de chaîne,
 * comme `parseEuroAmount` (`src/lib/company/capital.ts`), parce que `cents / 100` suivi de
 * `toFixed` a déjà rendu `1234.5599999999999` sur une mention légale.
 */
export function eurosLabel(cents: number | null, currency: string): string {
  if (cents === null || !Number.isInteger(cents)) return "—";
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const entier = Math.floor(abs / 100);
  const decimales = String(abs % 100).padStart(2, "0");
  const groupes = String(entier).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${negative ? "-" : ""}${groupes},${decimales} ${currency}`;
}

/** ISO `AAAA-MM-JJ` → `JJ/MM/AAAA` : une date de **période**, pas une date du jour. */
export function dateLabel(iso: string | null): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/**
 * D14 — une carte de taux s'affiche par sa **date de départ**. La formule « valeur en cours » est
 * interdite : elle ferait croire à un tarif unique modifiable, alors qu'un tarif est une période
 * et que le changement légal est `PATCH { id, validTo }` puis `POST { validFrom }`.
 */
export function periodeLabel(carteDeTaux: Pick<RateCardView, "validFrom" | "validTo">): string {
  const debut = `à compter du ${dateLabel(carteDeTaux.validFrom)}`;
  return carteDeTaux.validTo === null
    ? `${debut} — ouverte`
    : `${debut} à ${dateLabel(carteDeTaux.validTo)} exclus`;
}

/** Un point de base rendu en pourcentage **d'affichage** (une carte 3000 bps = marge cible de 30 %). */
export function bpsLabel(bps: number): string {
  return Number.isInteger(bps) && bps >= 0 && bps <= 10_000 ? `${(bps / 100).toFixed(2).replace(".", ",")} %` : "—";
}

/**
 * Un refus devient ses lignes affichables : le message **du serveur** d'abord, puis les champs que
 * `details` nomme réellement. Rien n'est inventé quand `details` est absent — un écran qui complète
 * un refus enjolive une décision qui ne lui appartient pas.
 */
export function refusLignes(e: unknown): string[] {
  if (!(e instanceof PricingClientError)) return ["Erreur inattendue."];
  const lignes = [e.message];
  const d = isRecord(e.details) ? e.details : null;
  if (d) {
    const nommes = ["champ", "recu", "contrainte", "colonnes", "avec", "ecrire", "cloturer"]
      .filter((k) => d[k] !== undefined && d[k] !== null)
      .map((k) => `${k} : ${typeof d[k] === "string" ? d[k] : JSON.stringify(d[k])}`);
    lignes.push(...nommes);
  }
  if (e.correlationId) lignes.push(`corrélation : ${e.correlationId}`);
  return lignes;
}
