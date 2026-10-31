/**
 * Feature 027 — PRÉ-REMPLISSAGE PAR ANNUAIRE OFFICIEL (contrat isolé, une seule sortie réseau).
 *
 * Source retenue, et POURQUOI, mesuré le 30/10/2026 :
 *   * `recherche-entreprises.api.gouv.fr` répond **HTTP 200 sans aucune clé**. Elle est
 *     officielle (annuaire des entreprises, data.gouv) et renvoie `siren`, `nom_complet`,
 *     `nature_juridique` (code INSEE), `etat_administratif` (`A` actif, `C` cessée, `F` fermé),
 *     `activite_principale` (NAF) et le siège complet (`siret`, `code_postal`,
 *     `libelle_commune`, `numero_voie`/`type_voie`/`libelle_voie`).
 *   * les clés `FRANCETRAVAIL_*` présentes dans `.env.local` ne sont **pas** utilisées :
 *     France Travail n'est pas une source d'identité légale d'entreprise. Une clé présente
 *     n'est pas une source, et s'en servir fabriquerait une identité fausse sur une facture.
 *   * INSEE Sirene serait la source de référence : **aucune clé INSEE n'est présente**, elle
 *     est donc déclarée `blocked` nommément — pas contournée en silence.
 *   * le champ `tva` de l'annuaire est mesuré `null` sur un SIREN qui pourrait en porter un :
 *     on ne PROPOSE donc jamais de numéro de TVA. Le pré-remplissage ne devine pas.
 *
 * Deux garanties de conception :
 *   1. **une seule sortie réseau**, dans ce fichier. Le reste du produit ne connaît que
 *      `CompanyLookup` et son résultat : changer d'annuaire ne touche aucun écran ;
 *   2. **aucune écriture** : le résultat est une PROPOSITION. Ce qui devient une donnée du
 *      tenant, c'est ce que l'humain valide dans Réglages (FR-026). Un document émis, lui, ne
 *      lit jamais l'annuaire : il lit l'identité en base (D11).
 */
import type { CompanyProfileFields } from "./profile";

/** Ce que l'annuaire sait dire, et rien de plus. Aucun champ n'est obligatoire : il en manque. */
export interface CompanyLookupResult {
  siren: string;
  name: string;
  /** Code INSEE de la forme juridique (`5710` = SAS, `5499` = SARL, …) : un code, pas un avis. */
  legalFormCode: string | null;
  /** Libellé lisible du code, quand on le connaît — sinon `Code INSEE xxxx`, jamais inventé. */
  legalFormLabel: string | null;
  addressLine1: string | null;
  postalCode: string | null;
  city: string | null;
  /** L'annuaire consulté ne couvre que la France : le pays proposé est donc `FR`, explicitement. */
  countryCode: string;
  siret: string | null;
  /** `A` actif · `C` cessé · `F` fermé — l'état est AFFICHÉ, jamais corrigé en silence. */
  etatAdministratif: string | null;
  naf: string | null;
  /** Source affichée telle quelle sous le formulaire : l'utilisateur doit pouvoir la vérifier. */
  source: string;
}

export type LookupRefusal =
  /** Annuaire injoignable, lent, ou réponse illisible : on ne fabrique rien. */
  | "lookup_unavailable"
  /** L'annuaire répond, mais ne connaît pas ce numéro. */
  | "lookup_no_result"
  /** L'entrée n'est ni un SIREN (9) ni un SIRET (14) plausible. */
  | "lookup_invalid_input";

export type LookupOutcome =
  | { ok: true; result: CompanyLookupResult }
  | { ok: false; reason: LookupRefusal; detail: string };

/** Le contrat. Une implémentation = une source. Le reste du produit ne voit que ceci. */
export interface CompanyLookup {
  bySiren(input: string): Promise<LookupOutcome>;
}

export const LOOKUP_SOURCE = "recherche-entreprises.api.gouv.fr";
export const LOOKUP_ENDPOINT = "https://recherche-entreprises.api.gouv.fr/search";

/** 9 chiffres ; un SIRET (14) est ramené à son SIREN. Espaces et points retirés. */
export function normalizeSiren(input: string | null | undefined): string | null {
  if (!input) return null;
  const digits = input.replace(/[\s.\-]/g, "");
  if (/^[0-9]{9}$/.test(digits)) return digits;
  if (/^[0-9]{14}$/.test(digits)) return digits.slice(0, 9);
  return null;
}

/**
 * Codes INSEE les plus fréquents, pour rendre le formulaire lisible.
 * Limite assumée : c'est une COMMODITÉ PRODUIT, pas la nomenclature officielle. Un code absent
 * d'ici s'affiche `Code INSEE xxxx` — on préfère un code exact à un libellé inventé.
 */
const LEGAL_FORM_LABELS: Record<string, string> = {
  "1000": "Entrepreneur individuel",
  "5498": "EURL",
  "5499": "SARL",
  "5710": "SAS",
  "5720": "SASU",
  "5785": "SAS à capital variable",
  "5699": "Société anonyme (autre)",
  "5599": "Société anonyme",
  "6540": "SCI",
  "6599": "Autre société civile",
  "9220": "Association déclarée",
};

export function legalFormLabel(code: string | null): string | null {
  if (code === null) return null;
  return LEGAL_FORM_LABELS[code] ?? `Code INSEE ${code}`;
}

/**
 * État administratif rendu en français. `A` actif, `C` cessé, `F` fermé (codification de la
 * source, mesurée dans ses réponses du 30/10/2026).
 *
 * Un code inattendu sort TEL QUEL, précédé de « état inconnu » : le traduire par « actif »
 * déciderait qu'une entreprise fermée est vendable — exactement le genre de supposition que cet
 * écran n'a pas le droit de faire.
 */
export function etatAdministratifLabel(code: string | null): string | null {
  if (code === null) return null;
  const labels: Record<string, string> = { A: "actif", C: "cessé", F: "fermé" };
  return labels[code] ?? `état inconnu (${code})`;
}

/**
 * Forme brute de la réponse de l'annuaire, réduite au strict nécessaire.
 *
 * Les champs sont `string | null | undefined` et NON `string | undefined` : c'est ce que la
 * réponse RÉELLE rend (relevé du 30/10/2026 — `numero_voie: null`, `tva: null`). Un type qui
 * promet « absent ou chaîne » alors que la source envoie `null` fait passer `null` pour une
 * valeur, et une valeur `null` traverserait jusqu'au formulaire.
 */
type Nullable = string | null | undefined;

interface DataGouvCompany {
  siren?: Nullable;
  nom_complet?: Nullable;
  nom_raison_sociale?: Nullable;
  nature_juridique?: Nullable;
  etat_administratif?: Nullable;
  activite_principale?: Nullable;
  siege?: {
    siret?: Nullable;
    code_postal?: Nullable;
    libelle_commune?: Nullable;
    numero_voie?: Nullable;
    type_voie?: Nullable;
    libelle_voie?: Nullable;
    complement_adresse?: Nullable;
    adresse?: Nullable;
    etat_administratif?: Nullable;
  } | null;
}

/**
 * « 12 RUE DE LA PAIX » à partir des morceaux — mais SEULEMENT si la voie est complète.
 *
 * Relevé réel du 30/10/2026 (siège de PEUGEOT SA, SIREN 552100554) : `numero_voie` et
 * `type_voie` sont `null`, seul `libelle_voie` vaut `DE GIZY`. Concaténer les morceaux
 * présents produisait « DE GIZY » — un fragment promu au rang d'adresse, donc une adresse
 * fausse sur une facture. Une voie composée exige numéro ET type ; sinon on prend l'adresse
 * brute de l'annuaire ; sinon on ne rend RIEN plutôt qu'un morceau.
 */
function composeAddress(siege: DataGouvCompany["siege"]): string | null {
  if (!siege) return null;
  const numero = (siege.numero_voie ?? "").trim();
  const type = (siege.type_voie ?? "").trim();
  const voie = (siege.libelle_voie ?? "").trim();
  if (numero.length > 0 && type.length > 0 && voie.length > 0) {
    const composed = `${numero} ${type} ${voie}`;
    return siege.complement_adresse ? `${composed}, ${siege.complement_adresse}` : composed;
  }
  return siege.adresse?.trim() || null;
}

/** Convertit une réponse de l'annuaire en proposition, ou refuse en nommant la cause. */
export function mapDataGouvCompany(raw: DataGouvCompany): LookupOutcome {
  const siren = normalizeSiren(raw.siren ?? null);
  const name = (raw.nom_complet ?? raw.nom_raison_sociale ?? "").trim();
  if (siren === null || name.length === 0) {
    return { ok: false, reason: "lookup_no_result", detail: "réponse sans SIREN ou sans dénomination" };
  }
  const legalFormCode = raw.nature_juridique?.trim() || null;
  return {
    ok: true,
    result: {
      siren,
      name,
      legalFormCode,
      legalFormLabel: legalFormLabel(legalFormCode),
      addressLine1: composeAddress(raw.siege),
      postalCode: raw.siege?.code_postal?.trim() || null,
      city: raw.siege?.libelle_commune?.trim() || null,
      countryCode: "FR",
      siret: raw.siege?.siret?.trim() || null,
      etatAdministratif: raw.etat_administratif?.trim() || raw.siege?.etat_administratif?.trim() || null,
      naf: raw.activite_principale?.trim() || null,
      source: `${LOOKUP_SOURCE} (SIREN ${siren})`,
    },
  };
}

/**
 * Adaptateur de l'annuaire officiel. `fetchImpl` est injectable : les tests n'ont besoin
 * d'aucun réseau, et une panne ne se traduit jamais par une identité inventée.
 */
export function createDataGouvLookup(options: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  endpoint?: string;
} = {}): CompanyLookup {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4_000;
  const endpoint = options.endpoint ?? LOOKUP_ENDPOINT;

  return {
    async bySiren(input: string): Promise<LookupOutcome> {
      const siren = normalizeSiren(input);
      if (siren === null) {
        return {
          ok: false,
          reason: "lookup_invalid_input",
          detail: "un SIREN compte 9 chiffres (un SIRET de 14 est accepté et ramené au SIREN)",
        };
      }
      let response: Response;
      try {
        response = await doFetch(`${endpoint}?q=${siren}&per_page=1`, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // Réseau coupé, DNS, délai dépassé : on nomme l'indisponibilité, on ne devine rien.
        return {
          ok: false,
          reason: "lookup_unavailable",
          detail: `annuaire injoignable (${error instanceof Error ? error.name : "erreur"})`,
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          reason: "lookup_unavailable",
          detail: `annuaire en erreur HTTP ${response.status}`,
        };
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        return { ok: false, reason: "lookup_unavailable", detail: "réponse illisible (JSON invalide)" };
      }
      const results = (payload as { results?: unknown }).results;
      if (!Array.isArray(results) || results.length === 0) {
        return { ok: false, reason: "lookup_no_result", detail: `aucune entreprise pour le SIREN ${siren}` };
      }
      const first = results[0] as DataGouvCompany;
      // Le premier résultat peut être une AUTRE entreprise (recherche plein texte) : on exige
      // que le SIREN corresponde exactement, sinon on refuserait en silence la mauvaise.
      if (normalizeSiren(first.siren ?? null) !== siren) {
        return {
          ok: false,
          reason: "lookup_no_result",
          detail: `l'annuaire a répondu pour un autre SIREN (${first.siren ?? "absent"})`,
        };
      }
      return mapDataGouvCompany(first);
    },
  };
}

/**
 * Le pré-remplissage ne remplit QUE ce que l'annuaire sait, et laisse le reste `null` :
 * ni TVA (absente de la source), ni option TVA sur les débits (choix de l'entreprise), ni
 * capital, ni RCS, ni coordonnées bancaires. L'humain complète ; rien n'est supposé.
 */
export function proposalFromLookup(result: CompanyLookupResult): Partial<CompanyProfileFields> {
  return {
    legalName: result.name,
    legalForm: result.legalFormLabel,
    addressLine1: result.addressLine1,
    postalCode: result.postalCode,
    city: result.city,
    countryCode: result.countryCode,
    siren: result.siren,
    siret: result.siret,
    vatNumber: null,
    vatOnDebits: null,
  };
}
