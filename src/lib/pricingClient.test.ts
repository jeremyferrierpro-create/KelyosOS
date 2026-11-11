/**
 * specs/043 T022/T023 — preuves du client navigateur de la tarification.
 *
 * Ni la règle (module PUR de `src/lib/pricing/`) ni la route (`*.route.test.ts`) ne peuvent voir
 * ce que ce fichier teste : **ce que l'écran croit voir quand le serveur ne répond pas ce qu'on
 * attend.** Trois défauts visés :
 *  1. un `null` silencieux sur un 403 se lirait « aucune carte de taux » alors que la portée manque ;
 *  2. un total **recalculé** côté client — ici, aucun total n'est calculé : seule une valeur rendue
 *     par le serveur traverse `estimate` ;
 *  3. une carte de taux rendue comme « valeur en cours » ferait croire qu'un tarif se **modifie**,
 *     alors que le seul geste légal est une date de clôture puis une date de départ (D14).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PricingClientError,
  addRateCard,
  bpsLabel,
  closeRateCard,
  dateLabel,
  eurosLabel,
  estimate,
  listRateCards,
  loadPricingSettings,
  periodeLabel,
  refusLignes,
  savePricingSettings,
} from "./pricingClient";

const envelope = (data: unknown) => ({ ok: true, data, correlationId: "corr-1" });

const CARTE_OUVERTE = {
  id: "11111111-1111-4111-8111-111111111111",
  tenantId: "t",
  rateKind: "bill",
  familyId: "f",
  roleCode: null,
  rateCents: 450_000,
  currency: "EUR",
  unit: "day",
  validFrom: "2026-01-01",
  validTo: null,
  note: null,
};

const REGLAGES = {
  defaultCurrency: "EUR",
  defaultPaymentTermCode: "deposit_30",
  engineVersion: "pricing-1",
  families: [{ id: "f", code: "web_build", label: "Création web", targetMarginBps: 3000 }],
};

function stubFetch(payload: unknown, status = 200) {
  const fn = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

function bodyOf(fn: ReturnType<typeof stubFetch>, index = 0): Record<string, unknown> {
  const init = fn.mock.calls[index][1] as RequestInit | undefined;
  expect(init?.body, "une écriture envoie un corps").toBeTruthy();
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

function urlOf(fn: ReturnType<typeof stubFetch>, index = 0): string {
  return String(fn.mock.calls[index][0]);
}

afterEach(() => vi.unstubAllGlobals());

describe("le client ne devine pas ce que le serveur n'a pas rendu", () => {
  it("une réponse non-`ok` LÈVE avec le code, l'HTTP et le `details` du serveur", async () => {
    stubFetch(
      { ok: false, error: { code: "RATE_CARD_ABSENT", message: "RATE_CARD_ABSENT — aucune carte à cette date", details: { champ: "valid_from", recu: "2025-06-01" } }, correlationId: "corr-2" },
      422,
    );
    await expect(listRateCards({ rateKind: "bill" })).rejects.toMatchObject({
      name: "PricingClientError",
      code: "RATE_CARD_ABSENT",
      status: 422,
      correlationId: "corr-2",
      details: { champ: "valid_from", recu: "2025-06-01" },
    });
  });

  it("un 403 n'est JAMAIS une liste vide : il lève (sinon l'écran afficherait « aucun tarif »)", async () => {
    stubFetch({ ok: false, error: { code: "forbidden", message: "Portée settings:read manquante." } }, 403);
    await expect(loadPricingSettings()).rejects.toBeInstanceOf(PricingClientError);
  });

  it("une valeur absente reste absente : monnaie chaîne vide, jamais un repli EUR", async () => {
    stubFetch(envelope({ defaultCurrency: null, engineVersion: null, families: [{ code: "training" }] }));
    const reglages = await loadPricingSettings();
    expect(reglages.defaultCurrency).toBe("");
    expect(reglages.defaultPaymentTermCode).toBeNull();
    expect(reglages.families[0]?.label).toBe("");
    expect(reglages.families[0]?.targetMarginBps).toBe(0);
  });
});

describe("les écritures tarifaires sont ce que les routes acceptent", () => {
  it("PATCH ne porte QUE { id, validTo } — la clôture, pas la mutation (`RATE_CARD_IMMUTABLE`)", async () => {
    const fn = stubFetch(envelope({ card: { ...CARTE_OUVERTE, validTo: "2026-07-01" } }));
    const carte = await closeRateCard(CARTE_OUVERTE.id, "2026-07-01");

    expect(urlOf(fn)).toBe("/api/settings/pricing/rate-cards");
    expect(fn.mock.calls[0]![1]?.method).toBe("PATCH");
    expect(bodyOf(fn)).toEqual({ id: CARTE_OUVERTE.id, validTo: "2026-07-01" });
    expect(carte.validTo).toBe("2026-07-01");
  });

  it("POST d'une carte porte une date de DÉPART et aucun identifiant", async () => {
    const fn = stubFetch(envelope({ card: CARTE_OUVERTE }));
    await addRateCard({
      rateKind: "bill", familyCode: "web_build", roleCode: null,
      rateCents: 450_000, currency: "EUR", unit: "day", validFrom: "2026-01-01",
    });
    expect(bodyOf(fn).validFrom).toBe("2026-01-01");
    expect(bodyOf(fn).id).toBeUndefined();
  });

  it("un patch de réglages partiel n'envoie que la clé touchée (D-1 : écrire ne vaut pas lire)", async () => {
    const fn = stubFetch(envelope(REGLAGES));
    await savePricingSettings({ familyMargins: [{ code: "web_build", targetMarginBps: 2500 }] });
    expect(bodyOf(fn)).toEqual({ familyMargins: [{ code: "web_build", targetMarginBps: 2500 }] });
  });
});

describe("le chiffrage traverse le client sans être recalculé", () => {
  const DOSSIER = {
    version: {
      id: "v", number: "DEV-2026-0001", status: "draft", currency: "EUR", engineVersion: "pricing-1",
      subtotalCents: 450_000, taxBps: 2000, taxCents: 90_000, totalCents: 540_000,
      costCents: null, marginBps: null,
    },
    lines: [
      {
        position: 0, description: "Création web — forfait", quantityHundredths: 100, rateCents: 450_000,
        rateUnit: "flat", lineTotalCents: 450_000, cardValidFrom: "2026-01-01",
        resolvedFrom: { familyCode: "web_build", roleCode: null, rateKind: "bill", currency: "EUR", at: "2026-03-01" },
      },
    ],
    digest: "a".repeat(64),
    engineVersion: "pricing-1",
  };

  it("le corps envoyé ne contient AUCUN total : le client ne déclare pas le prix", async () => {
    const fn = stubFetch(envelope(DOSSIER));
    const resultat = await estimate({
      at: "2026-03-01", taxBps: 2000, items: [{ kind: "service", serviceId: "s" }],
    });

    const corps = JSON.stringify(bodyOf(fn));
    expect(corps).not.toContain("totalCents");
    expect(corps).not.toContain("subtotalCents");
    expect(corps).not.toContain("lineTotalCents");
    // Ce que l'écran affiche vient de la réponse, mot pour mot.
    expect(resultat.version.totalCents).toBe(540_000);
    expect(resultat.lines[0]?.lineTotalCents).toBe(450_000);
    expect(resultat.digest).toBe("a".repeat(64));
  });

  it("un refus du moteur arrive avec ses champs nommés, pas une liste vide", async () => {
    stubFetch(
      { ok: false, error: { code: "FX_RATE_ABSENT", message: "FX_RATE_ABSENT — pas de taux EUR→XAF", details: { from: "EUR", to: "XAF", champ: "currency" } } },
      422,
    );
    await expect(estimate({ at: "2026-03-01", taxBps: 2000, items: [{ kind: "service", serviceId: "s" }] })).rejects.toMatchObject({
      code: "FX_RATE_ABSENT",
      details: { from: "EUR", to: "XAF" },
    });
  });
});

describe("l'affichage décide des mots, jamais du prix", () => {
  it("les centimes sont découpés en chaîne, sans virgule flottante", () => {
    expect(eurosLabel(540_000, "EUR")).toBe("5 400,00 EUR");
    expect(eurosLabel(1, "EUR")).toBe("0,01 EUR");
    expect(eurosLabel(1_234_567_890, "XOF")).toBe("12 345 678,90 XOF");
    expect(eurosLabel(null, "EUR")).toBe("—");
    expect(eurosLabel(1.5, "EUR")).toBe("—");
  });

  it("D14 : une carte se lit « à compter du », jamais « valeur en cours »", () => {
    expect(periodeLabel({ validFrom: "2026-01-01", validTo: null })).toBe("à compter du 01/01/2026 — ouverte");
    expect(periodeLabel({ validFrom: "2026-01-01", validTo: "2026-07-01" })).toBe("à compter du 01/01/2026 à 01/07/2026 exclus");
    expect(periodeLabel(CARTE_OUVERTE)).not.toMatch(/en cours/i);
    expect(dateLabel("2026-07-01T00:00:00.000Z")).toBe("01/07/2026");
    expect(dateLabel(null)).toBe("—");
    expect(bpsLabel(3000)).toBe("30,00 %");
  });

  it("un refus se rend avec ses champs nommés et sa corrélation", () => {
    const lignes = refusLignes(
      new PricingClientError("RATE_CARD_OVERLAP", "RATE_CARD_OVERLAP — période déjà couverte", 422, "corr-9", {
        champ: "valid_from", avec: CARTE_OUVERTE.id, contrainte: "erp_rate_cards_period_excl",
      }),
    );
    expect(lignes[0]).toContain("RATE_CARD_OVERLAP");
    expect(lignes).toContain("champ : valid_from");
    expect(lignes).toContain("contrainte : erp_rate_cards_period_excl");
    expect(lignes).toContain("corrélation : corr-9");
    expect(refusLignes(new Error("autre"))).toEqual(["Erreur inattendue."]);
  });
});
