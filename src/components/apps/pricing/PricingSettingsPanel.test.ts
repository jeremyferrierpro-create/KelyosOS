/**
 * specs/043 T022 — preuve de **rendu** du panneau de paramétrage tarifaire.
 *
 * Le dépôt n'a ni jsdom ni `@testing-library` et `vitest.config.ts` ne collecte que `*.test.ts`
 * (même discipline que `src/lib/session/session-view.test.ts`) : le rendu est donc éprouvé par
 * `react-dom/server`, qui écrit le HTML vrai du composant. Ce que cette preuve regarde :
 *  1. la surface attendue par les tests de parcours existe dès le premier rendu (`pricing-panel`,
 *     `pricing-currency`, `pricing-refusals`) — un écran sans endroit où loger un refus perd le
 *     refus suivant ;
 *  2. une carte de taux se lit par sa **date de départ** (D14) : la formule « valeur en cours »
 *     n'apparaît pas dans le HTML, alors qu'elle est le mot que l'utilisateur chercherait ;
 *  3. le montant affiché est celui que le serveur a rendu, découpé pour la lecture — 450 000
 *     centimes deviennent « 4 500,00 EUR », et non un nombre retouché par l'écran.
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PricingSettingsPanel, { CartesDeTaux } from "./PricingSettingsPanel";
import type { RateCardView } from "@/lib/pricingClient";

const FAMILLE = { id: "11111111-1111-4111-8111-111111111111", code: "web_build", label: "Création web", targetMarginBps: 3000 };

const CARTE_OUVERTE: RateCardView = {
  id: "22222222-2222-4222-8222-222222222222",
  rateKind: "bill",
  familyId: FAMILLE.id,
  roleCode: null,
  rateCents: 450_000,
  currency: "EUR",
  unit: "day",
  validFrom: "2026-01-01",
  validTo: null,
  note: null,
};

const CARTE_FERME: RateCardView = { ...CARTE_OUVERTE, id: "33333333-3333-4333-8333-333333333333", validFrom: "2025-01-01", validTo: "2026-01-01", rateCents: 400_000 };

describe("PricingSettingsPanel — premier rendu", () => {
  const html = renderToString(createElement(PricingSettingsPanel));

  it("rend la surface de refus AVANT toute lecture (un refus sans logis est un refus perdu)", () => {
    expect(html).toContain('data-testid="pricing-panel"');
    expect(html).toContain('data-testid="pricing-currency"');
    expect(html).toContain('data-testid="pricing-refusals"');
  });

  it("une marge par famille de la liste fermée — six champs, pas une saisie libre", () => {
    expect(html.match(/data-testid="pricing-family-margin"/g)).toHaveLength(6);
    expect(html).toContain("Création web");
    expect(html).toContain("Reprise de site web");
  });

  it("sans carte relue, l'écran dit qu'il n'y a rien à lire — il n'invente pas une période", () => {
    expect(html).toContain("Aucune carte de taux facturée");
    expect(html).not.toContain('data-testid="pricing-card-row"');
  });
});

describe("CartesDeTaux — D14 : des dates de départ, pas une valeur écrasable", () => {
  const html = renderToString(
    createElement(CartesDeTaux, {
      cartes: [CARTE_OUVERTE, CARTE_FERME],
      familles: [FAMILLE],
      onClose: () => undefined,
      onReplace: () => undefined,
    }),
  );

  it("deux lignes, chacune avec ses deux gestes et sa date de départ", () => {
    expect(html.match(/data-testid="pricing-card-row"/g)).toHaveLength(2);
    expect(html.match(/data-testid="pricing-card-close"/g)).toHaveLength(2);
    expect(html.match(/data-testid="pricing-card-replace"/g)).toHaveLength(2);
    expect(html).toContain("à compter du 01/01/2026");
    expect(html).toContain("à compter du 01/01/2025 à 01/01/2026 exclus");
  });

  it("le vocabulaire interdit n'apparaît pas : une carte n'est pas « la valeur en cours »", () => {
    expect(html).not.toMatch(/en cours/i);
    expect(html).not.toMatch(/valeur actuelle/i);
  });

  it("le tarif est le montant du serveur, lu tel quel", () => {
    expect(html).toContain("4 500,00 EUR");
    expect(html).toContain("4 000,00 EUR");
    expect(html).toContain("Période fermée");
  });
});
