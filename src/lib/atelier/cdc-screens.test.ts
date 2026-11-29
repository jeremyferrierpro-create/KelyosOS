import { describe, expect, it } from "vitest";

import { extractCdcScreens } from "./cdc-screens";

const CDC = `# CDC

## Vision
Du texte.

## Interfaces et écrans

- Dashboard membre
- Planning des créneaux
- Fiche adhérent
- [Paiement en ligne](#section)
- Dashboard membre

## Contraintes
Fin.
`;

describe("cdc-screens (spec 080)", () => {
  it("extrait les écrans de la section Interfaces", () => {
    const s = extractCdcScreens(CDC);
    expect(s.map((x) => x.slug)).toEqual(["dashboard-membre", "planning-des-creneaux", "fiche-adherent", "paiement-en-ligne"]);
    expect(s[0].title).toBe("Dashboard membre");
  });

  it("numérotation acceptée, markdown nettoyé", () => {
    const s = extractCdcScreens("## Interfaces\n\n1. **Caisse**\n2. Stock — rayon A\n");
    expect(s[0].slug).toBe("caisse");
    expect(s[1].slug).toBe("stock-rayon-a");
  });

  it("sans section → [] ; CDC vide → []", () => {
    expect(extractCdcScreens("# Doc\n\n## Vision\nrien\n")).toEqual([]);
    expect(extractCdcScreens("")).toEqual([]);
  });

  it("borne à 12 écrans, déduplique", () => {
    const many = "## Interfaces\n\n" + Array.from({ length: 20 }, (_, i) => `- Écran numéro ${i + 1}`).join("\n");
    const s = extractCdcScreens(many);
    expect(s).toHaveLength(12);
    expect(new Set(s.map((x) => x.slug)).size).toBe(12);
  });
});
