/**
 * specs/043 T023 — preuve de **rendu** de l'onglet « Prestations » de l'ERP.
 *
 * `react-dom/server`, pas jsdom (le dépôt n'a ni l'un ni l'autre des outils de test DOM ; voir
 * `src/lib/session/session-view.test.ts`). Trois choses à voir :
 *  1. l'onglet existe dans la barre de modules (`erp-module-services`, `role="tab"`), sinon la
 *     cible de navigation du plan n'a rien à ouvrir ;
 *  2. `services-estimate-total` rend le **total du serveur** — la preuve n'est pas « le chiffre est
 *     juste » (l'écran ne calcule rien), c'est qu'il reste juste quand il est **faux** : une version
 *     incohérente rendue par la route s'affiche telle quelle, parce qu'un écran qui recompterait
 *     cacherait une panne du moteur derrière un total présentable ;
 *  3. un catalogue non chargé s'affiche comme « rien de relu », pas comme « aucune prestation ».
 */
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import Erp from "@/components/apps/Erp";
import ServicesSection, { ChiffrageResultat } from "./ServicesSection";
import type { EstimateResult } from "@/lib/pricingClient";

const RESULTAT: EstimateResult = {
  version: {
    id: "v1",
    number: "DEV-2026-0007",
    status: "draft",
    currency: "EUR",
    engineVersion: "pricing-1",
    subtotalCents: 450_000,
    taxBps: 2000,
    taxCents: 90_000,
    totalCents: 540_000,
    costCents: null,
    marginBps: null,
  },
  lines: [
    {
      position: 0,
      description: "Création web — site vitrine",
      quantityHundredths: 100,
      rateCents: 450_000,
      rateUnit: "flat",
      lineTotalCents: 450_000,
      cardValidFrom: "2026-01-01",
      resolvedFrom: { familyCode: "web_build", roleCode: null, rateKind: "bill", currency: "EUR", at: "2026-03-01" },
    },
  ],
  digest: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  engineVersion: "pricing-1",
};

describe("Erp — l'onglet Prestations est monté", () => {
  const html = renderToString(createElement(Erp));

  it("quatrième onglet, reachable par sa cible de navigation", () => {
    expect(html).toContain('data-testid="erp-module-services"');
    // Le trio contractuel d'un onglet : `role`, `aria-selected`, la cible de test des parcours.
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*data-testid="erp-module-services"/);
    expect(html).toContain("Prestations");
    expect(html.match(/data-testid="erp-module-/g)).toHaveLength(4);
  });
});

describe("ServicesSection — premier rendu", () => {
  const html = renderToString(createElement(ServicesSection));

  it("la liste, le formulaire de création et la surface de refus sont là avant toute réponse", () => {
    expect(html).toContain('data-testid="services-list"');
    expect(html).toContain('data-testid="services-new"');
    expect(html).toContain('data-testid="services-refusals"');
    expect(html).toContain('data-testid="services-estimate-empty"');
  });

  it("aucun total n'est affiché faute de relecture : un devis à 0 silencieux n'existe pas", () => {
    expect(html).not.toContain('data-testid="services-estimate-total"');
    expect(html).toContain("Aucun chiffrage rendu");
  });
});

describe("ChiffrageResultat — le prix est relu, pas refait", () => {
  /** `renderToString` intercale `<!-- -->` entre deux expressions adjacentes ; on les ôte pour lire le texte. */
  const rendu = (resultat: EstimateResult) => renderToString(createElement(ChiffrageResultat, { resultat })).replace(/<!-- -->/g, "");

  it("le total, le sous-total et la TVA rendus sont ceux de la version", () => {
    const html = rendu(RESULTAT);
    expect(html).toContain('data-testid="services-estimate-total"');
    expect(html).toMatch(/data-testid="services-estimate-total"[^>]*>\s*5 400,00 EUR/);
    expect(html).toContain("4 500,00 EUR");
    expect(html).toContain("900,00 EUR");
    expect(html).toContain("DEV-2026-0007");
    expect(html).toContain("draft");
    expect(html).toContain("digest 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    expect(html).toContain('data-testid="services-estimate-line"');
    expect(html).toContain("carte du 01/01/2026");
    expect(html).toContain("TVA (20,00 %)");
  });

  it("une version incohérende rendue par la route s'affiche INCHANGÉE (l'écran ne recompte pas)", () => {
    const html = rendu({ ...RESULTAT, version: { ...RESULTAT.version, totalCents: 1 } });
    expect(html).toMatch(/data-testid="services-estimate-total"[^>]*>\s*0,01 EUR/);
  });
});
