/**
 * Feature 027 — preuves du client navigateur d'identité du vendeur.
 *
 * Ce fichier ne teste PAS la règle (elle vit dans `company/profile.ts`, déjà éprouvée) ni la
 * route (déjà éprouvée). Il teste la seule chose que ces deux-là ne peuvent pas voir :
 * **ce que l'écran croit voir quand le serveur ne répond pas ce qu'on attend.**
 *
 * Trois défauts réels, trois gardes :
 *  1. un `null` silencieux sur une erreur 401 se lirait « ce vendeur n'a pas d'identité » alors
 *     que la session est expirée — l'utilisateur saisirait des mentions légales dans le vide ;
 *  2. une valeur absente remplie par un repli (`countryCode = "FR"`) ferait passer un profil
 *     non déclaré pour un profil français, et l'émission partirait sur le mauvais pack ;
 *  3. confondre `false` et `null` sur `vatOnDebits` ferait croire à une déclaration alors que
 *     l'option n'a jamais été choisie — le refus `vat_on_debits_undeclared` disparaîtrait.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  CompanyClientError,
  emissionReasonLabel,
  loadCompanyProfile,
  requestCompanyLookup,
  saveCompanyProfile,
} from "./companyClient";

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "corr-1" });

/** Profil minimal complet, tel que la route le rend (21 clés). */
const FULL_PROFILE = {
  legalName: "KELYOS (vendeur de test)",
  legalForm: "SASU (test)",
  addressLine1: "1 rue du Vendeur de Test",
  addressLine2: null,
  postalCode: "00000",
  city: "VILLE DE TEST",
  countryCode: "FR",
  siren: "000000000",
  siret: "00000000000000",
  vatNumber: "FR12000000000",
  rcs: "RCS 00000 TEST",
  capitalCents: 100000,
  capitalCurrency: "EUR",
  iban: null,
  bic: null,
  vatOnDebits: false,
  locale: "fr-FR",
  email: "facturation@kelyos.test",
  phone: "+33000000000",
  website: "https://kelyos.test",
  isTestData: true,
};

const EMISSION_READY = { ready: true, reason: null, missing: [], invalid: [] };

function stubFetch(payload: unknown, status = 200) {
  const fn = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

function bodyOf(fn: ReturnType<typeof stubFetch>, index = 0): Record<string, unknown> {
  const init = fn.mock.calls[index][1] as RequestInit | undefined;
  expect(init?.body, "une écriture envoie un corps").toBeTruthy();
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe("le client ne devine rien de ce que le serveur n'a pas dit", () => {
  it("un champ absent de la réponse devient null — jamais une chaîne vide, jamais un repli pays", async () => {
    stubFetch(envelope({ profile: { legalName: "Acme" }, emission: EMISSION_READY }));
    const { profile } = await loadCompanyProfile();

    expect(profile.legalName).toBe("Acme");
    expect(profile.addressLine1).toBeNull();
    // Le repli le plus dangereux de tous : « probably France ».
    expect(profile.countryCode).toBeNull();
    expect(profile.vatNumber).toBeNull();
    expect(profile.capitalCents).toBeNull();
  });

  it("un drapeau de test absent reste inconnu (null), jamais « vrai vendeur »", async () => {
    stubFetch(envelope({ profile: FULL_PROFILE, emission: EMISSION_READY }));
    const { profile } = await loadCompanyProfile();
    expect(profile.isTestData).toBe(true);

    stubFetch(envelope({ profile: { ...FULL_PROFILE, isTestData: undefined }, emission: EMISSION_READY }));
    const { profile: sansDrapeau } = await loadCompanyProfile();
    // `false` serait un mensonge par omission : une identité de test présentée comme légale.
    expect(sansDrapeau.isTestData).toBeNull();
  });

  it("false et null ne sont pas la même chose sur l'option TVA — c'est un état, pas un booléen", async () => {
    stubFetch(
      envelope({
        profile: { ...FULL_PROFILE, vatOnDebits: null },
        emission: { ready: false, reason: "vat_on_debits_undeclared", missing: ["vatOnDebits"], invalid: [] },
      }),
    );
    const { profile, emission } = await loadCompanyProfile();

    expect(profile.vatOnDebits).toBeNull();
    expect(emission.ready).toBe(false);
    expect(emission.reason).toBe("vat_on_debits_undeclared");
    expect(emission.missing).toEqual(["vatOnDebits"]);
  });

  it("une valeur de mauvais type n'est pas réparée : elle devient null", async () => {
    stubFetch(envelope({ profile: { ...FULL_PROFILE, capitalCents: "100000" }, emission: EMISSION_READY }));
    const { profile } = await loadCompanyProfile();
    expect(profile.capitalCents).toBeNull();
  });
});

describe("un refus n'est jamais lu comme « aucune identité »", () => {
  it("session expirée : l'erreur lève avec le code ET le status du serveur, sans profil vide", async () => {
    stubFetch(
      { ok: false, error: { code: "unauthorized", message: "Session expirée." }, correlationId: "corr-401" },
      401,
    );
    const err = await loadCompanyProfile().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(CompanyClientError);
    const client = err as CompanyClientError;
    expect(client.code).toBe("unauthorized");
    expect(client.status).toBe(401);
    expect(client.correlationId).toBe("corr-401");
  });

  it("une portée manquante est distinguée d'un profil absent (forbidden ≠ vide)", async () => {
    stubFetch({ ok: false, error: { code: "forbidden", message: "Portée company:read manquante." } }, 403);
    const err = await loadCompanyProfile().catch((e: unknown) => e);
    expect((err as CompanyClientError).code).toBe("forbidden");
  });

  it("les détails du refus d'écriture traversent l'enveloppe jusqu'à l'écran", async () => {
    stubFetch(
      {
        ok: false,
        error: {
          code: "invalid_input",
          message: "Des valeurs sont mal formées et ne sont pas enregistrées.",
          details: { invalid: ["vatNumber (clé de contrôle incorrecte (attendu 12))"] },
        },
      },
      400,
    );
    const err = await saveCompanyProfile({ vatNumber: "FR00000000000" }).catch((e: unknown) => e);
    const details = (err as CompanyClientError).details as { invalid: string[] };
    expect(details.invalid[0]).toMatch(/clé de contrôle/);
  });

  it("un corps HTML de proxy n'est jamais lu comme « profil vide »", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>502</html>", { status: 502 })));
    const err = await loadCompanyProfile().catch((e: unknown) => e);
    expect((err as CompanyClientError).code).toBe("invalid_response");
  });

  it("runtime injoignable : network, pas « vendeur sans identité »", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const err = await loadCompanyProfile().catch((e: unknown) => e);
    expect((err as CompanyClientError).code).toBe("network");
  });
});

describe("la forme de ce que le client envoie", () => {
  it("un patch partiel n'ajoute aucune clé : absente = non touchée, null = effacement", async () => {
    const fn = stubFetch(
      envelope({ profile: FULL_PROFILE, emission: EMISSION_READY, updated: ["iban", "city"] }),
    );
    await saveCompanyProfile({ iban: null, city: "Lyon" });

    const body = bodyOf(fn);
    expect(Object.keys(body).sort()).toEqual(["city", "iban"]);
    expect(body.iban).toBeNull(); // effacement explicite, non « champ absent »
    expect(body.city).toBe("Lyon"); // la casse d'une ville n'est pas réparée ici
    expect(body).not.toHaveProperty("tenantId");
    expect(body).not.toHaveProperty("isTestData");
  });

  it("l'écriture sort en PATCH sur /api/company, en same-origin (cookie HttpOnly, aucun bearer)", async () => {
    const fn = stubFetch(envelope({ profile: FULL_PROFILE, emission: EMISSION_READY, updated: [] }));
    await loadCompanyProfile();
    await saveCompanyProfile({ legalName: "Acme" });

    expect(fn.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "same-origin" });
    expect(fn.mock.calls[0][1]?.headers, "un GET n'envoie pas de content-type").toBeUndefined();
    expect(fn.mock.calls[1][0]).toBe("/api/company");
    expect(fn.mock.calls[1][1]).toMatchObject({ method: "PATCH", credentials: "same-origin" });
  });

  it("une recherche n'envoie que le texte demandé et rend une proposition non écrite", async () => {
    const fn = stubFetch(
      envelope({
        proposal: { legalName: "PEUGEOT SA", siren: "000000000" },
        etatAdministratif: "A",
        legalFormCode: "5710",
        naf: null,
        source: "recherche-entreprises.api.gouv.fr",
        written: false,
      }),
    );
    const res = await requestCompanyLookup("peugeot");

    expect(bodyOf(fn)).toEqual({ q: "peugeot" });
    expect(res.written).toBe(false);
    expect(res.etatAdministratif).toBe("A"); // le code brut reste une donnée, pas un libellé
    expect(res.etatLabel).toBe("actif"); // et l'écran reçoit le français du module qui l'écrit
    expect(res.proposal.legalName).toBe("PEUGEOT SA");
    expect(res.proposal.city).toBeNull(); // la source ne l'a pas rendu
  });

  it("un état administratif inconnu n'est jamais rendu « actif »", async () => {
    stubFetch(envelope({ proposal: {}, etatAdministratif: "Z", legalFormCode: null, naf: null, source: "s", written: false }));
    const res = await requestCompanyLookup("123456789");
    expect(res.etatLabel).toMatch(/état inconnu \(Z\)/);

    stubFetch(envelope({ proposal: {}, etatAdministratif: null, legalFormCode: null, naf: null, source: "s", written: false }));
    const sansEtat = await requestCompanyLookup("123456789");
    expect(sansEtat.etatLabel).toBeNull();
  });
});

describe("le libellé d'un refus vient de la source unique", () => {
  it("un motif connu est traduit par le module qui écrit le motif", () => {
    expect(emissionReasonLabel("seller_country_missing")).toContain("pays du vendeur");
    expect(emissionReasonLabel("vat_on_debits_undeclared")).toContain("TVA sur les débits");
  });

  it("un motif inconnu est rendu tel quel : traduire l'inconnu serait inventer", () => {
    expect(emissionReasonLabel("motif_invente_par_un_autre_runtime")).toBe(
      "motif_invente_par_un_autre_runtime",
    );
    expect(emissionReasonLabel(null)).toBeNull();
  });
});
