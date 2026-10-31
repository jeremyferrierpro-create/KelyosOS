/**
 * Feature 027 — l'ANNUAIRE, testé sans réseau.
 *
 * Ce que ces tests figent :
 *   - le mapping d'une réponse RÉELLE relevée le 30/10/2026 (SIREN 552100554) : nom, code de
 *     forme juridique, siège, état administratif ;
 *   - un annuaire coupé donne `lookup_unavailable` et **rien d'autre** : aucune identité n'est
 *     fabriquée pour « ne pas bloquer l'utilisateur » ;
 *   - un SIREN inconnu donne `lookup_no_result`, un SIRET est ramené au SIREN, une saisie
 *     invalide est refusée avant toute requête ;
 *   - une réponse qui parle d'une AUTRE entreprise est refusée : on ne pré-remplit pas le
 *     formulaire avec le voisin.
 */
import { describe, it, expect, vi } from "vitest";
import {
  createDataGouvLookup,
  etatAdministratifLabel,
  legalFormLabel,
  mapDataGouvCompany,
  normalizeSiren,
  proposalFromLookup,
  type CompanyLookupResult,
} from "./lookup";

/** Réponse RÉELLE, tronquée aux champs utiles (relevé du 30/10/2026, HTTP 200, sans clé). */
const REAL_RESPONSE = {
  results: [
    {
      siren: "552100554",
      nom_complet: "PEUGEOT SA",
      nom_raison_sociale: "PEUGEOT SA",
      nature_juridique: "5699",
      etat_administratif: "C",
      activite_principale: "70.10Z",
      siege: {
        siret: "55210055400054",
        code_postal: "78140",
        libelle_commune: "VELIZY-VILLACOUBLAY",
        numero_voie: null,
        type_voie: null,
        libelle_voie: "DE GIZY",
        adresse: "RTE DE GIZY 78140 VELIZY-VILLACOUBLAY",
        etat_administratif: "F",
      },
    },
  ],
  total_results: 1,
};

/** Réponse SYNTHÉTIQUE d'une entreprise active — signalée comme telle, jamais présentée comme relevée. */
const SYNTHETIC_ACTIVE = {
  results: [
    {
      siren: "732829320",
      nom_complet: "ATELIER EXEMPLE",
      nature_juridique: "5710",
      etat_administratif: "A",
      activite_principale: "62.01Z",
      siege: {
        siret: "73282932000074",
        code_postal: "75002",
        libelle_commune: "PARIS",
        numero_voie: "12",
        type_voie: "RUE",
        libelle_voie: "DE LA PAIX",
        complement_adresse: null,
        etat_administratif: "A",
      },
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("saisie et forme du SIREN", () => {
  it("accepte 9 chiffres, ramène un SIRET, refuse le reste", () => {
    expect(normalizeSiren("552100554")).toBe("552100554");
    expect(normalizeSiren("552 100 554")).toBe("552100554");
    expect(normalizeSiren("55210055400054")).toBe("552100554");
    expect(normalizeSiren("55210055")).toBeNull();
    expect(normalizeSiren("")).toBeNull();
    expect(normalizeSiren(null)).toBeNull();
  });

  it("rend un libellé lisible, ou le CODE plutôt qu'un libellé inventé", () => {
    expect(legalFormLabel("5710")).toBe("SAS");
    expect(legalFormLabel("5699")).toBe("Société anonyme (autre)");
    expect(legalFormLabel("9999")).toBe("Code INSEE 9999");
    expect(legalFormLabel(null)).toBeNull();
  });
});

describe("mapping d'une réponse réelle", () => {
  it("extrait exactement ce que l'annuaire dit, sans rien compléter", () => {
    const outcome = mapDataGouvCompany(REAL_RESPONSE.results[0]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.siren).toBe("552100554");
    expect(outcome.result.name).toBe("PEUGEOT SA");
    expect(outcome.result.legalFormCode).toBe("5699");
    expect(outcome.result.legalFormLabel).toBe("Société anonyme (autre)");
    expect(outcome.result.postalCode).toBe("78140");
    expect(outcome.result.city).toBe("VELIZY-VILLACOUBLAY");
    expect(outcome.result.countryCode).toBe("FR");
    expect(outcome.result.siret).toBe("55210055400054");
    // `C` = cessée : l'état est AFFICHÉ, pas corrigé.
    expect(outcome.result.etatAdministratif).toBe("C");
    expect(outcome.result.naf).toBe("70.10Z");
    expect(outcome.result.source).toContain("552100554");
    // L'adresse composée reste l'adresse brute quand les morceaux manquent.
    expect(outcome.result.addressLine1).toBe("RTE DE GIZY 78140 VELIZY-VILLACOUBLAY");
  });

  it("compose la voie quand les morceaux existent", () => {
    const outcome = mapDataGouvCompany(SYNTHETIC_ACTIVE.results[0]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.addressLine1).toBe("12 RUE DE LA PAIX");
    expect(outcome.result.etatAdministratif).toBe("A");
  });

  it("ne promeut jamais un FRAGMENT de voie au rang d'adresse", () => {
    // Cas relevé : numéro et type absents, un seul libellé de voie, aucune adresse brute.
    const outcome = mapDataGouvCompany({
      siren: "552100554",
      nom_complet: "FRAGMENT SA",
      siege: { libelle_voie: "DE GIZY", code_postal: "78140" },
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.addressLine1).toBeNull();
    // Le code postal, lui, est une donnée mesurée : il est conservé.
    expect(outcome.result.postalCode).toBe("78140");
  });

  it("refuse une réponse sans dénomination", () => {
    const outcome = mapDataGouvCompany({ siren: "732829320", nom_complet: "" });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("lookup_no_result");
  });
});

describe("la proposition ne devine rien", () => {
  it("ne propose AUCUN numéro de TVA ni option fiscale (la source ne les porte pas)", () => {
    const outcome = mapDataGouvCompany(SYNTHETIC_ACTIVE.results[0]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const proposal = proposalFromLookup(outcome.result as CompanyLookupResult);
    expect(proposal.vatNumber).toBeNull();
    expect(proposal.vatOnDebits).toBeNull();
    expect(proposal.legalName).toBe("ATELIER EXEMPLE");
    expect(proposal.siren).toBe("732829320");
  });
});

describe("adaptateur réseau (fetch injecté)", () => {
  it("une seule requête, au bon endroit, et mappe le résultat", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(REAL_RESPONSE));
    const lookup = createDataGouvLookup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const outcome = await lookup.bySiren("552100554");
    expect(outcome.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const calledUrl = String((fetchImpl.mock.calls[0] as unknown[])[0]);
    expect(calledUrl).toContain("recherche-entreprises.api.gouv.fr");
    expect(calledUrl).toContain("q=552100554");
  });

  it("un annuaire coupé donne lookup_unavailable et AUCUNE donnée", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const lookup = createDataGouvLookup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const outcome = await lookup.bySiren("552100554");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("lookup_unavailable");
      expect(outcome.detail).toContain("injoignable");
    }
  });

  it("un HTTP 500 n'est pas un résultat vide : c'est une indisponibilité", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "boom" }, 500));
    const lookup = createDataGouvLookup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const outcome = await lookup.bySiren("552100554");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("lookup_unavailable");
  });

  it("un SIREN inconnu donne lookup_no_result", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ results: [], total_results: 0 }));
    const lookup = createDataGouvLookup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const outcome = await lookup.bySiren("000000000");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("lookup_no_result");
  });

  it("une saisie invalide est refusée AVANT toute requête réseau", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(REAL_RESPONSE));
    const lookup = createDataGouvLookup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const outcome = await lookup.bySiren("abc");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("lookup_invalid_input");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("une réponse qui parle d'une AUTRE entreprise est refusée", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(REAL_RESPONSE));
    const lookup = createDataGouvLookup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const outcome = await lookup.bySiren("732829320");
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe("lookup_no_result");
      expect(outcome.detail).toContain("autre SIREN");
    }
  });
});

describe("etatAdministratifLabel — la codification de la source, traduite une seule fois", () => {
  it("les trois états mesurés dans les réponses de l'annuaire", () => {
    expect(etatAdministratifLabel("A")).toBe("actif");
    expect(etatAdministratifLabel("C")).toBe("cessé");
    expect(etatAdministratifLabel("F")).toBe("fermé");
  });

  it("un code inconnu n'est JAMAIS traduit par « actif »", () => {
    // Deviner là reviendrait à décider qu'une entreprise fermée est vendable.
    expect(etatAdministratifLabel("Z")).toBe("état inconnu (Z)");
    expect(etatAdministratifLabel("a")).toBe("état inconnu (a)"); // la source rend du majuscule
  });

  it("absent reste absent", () => {
    expect(etatAdministratifLabel(null)).toBeNull();
  });
});
