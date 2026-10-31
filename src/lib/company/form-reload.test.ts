/**
 * Feature 027 — tests de `reseedOnReload`.
 *
 * Le cas qui a motivé le module est mesuré (E2E S2 du 30/10/2026) : deux `GET /api/company` au
 * montage, la seconde réponse arrive APRÈS les premières saisies et, sans fusion, rend un
 * formulaire vide. Les tests ci-dessous verrouillent cette jambe précise, pas une généralité.
 */
import { describe, it, expect } from "vitest";
import { reseedOnReload } from "./form-reload";

const SERVED = { legalName: "", legalForm: "", city: "", capital: "", vat: "unset" };

describe("reseedOnReload — une relecture ne mange pas la saisie en cours", () => {
  it("préserve ce que l'opérateur a saisi, même quand le serveur ressert vide", () => {
    const current = { ...SERVED, legalName: "KELYOS E2E P062", legalForm: "SAS" };
    const next = { ...SERVED };

    expect(reseedOnReload({ seeded: SERVED, current, next })).toEqual(current);
  });

  it("suit la relecture pour les champs que l'opérateur n'a pas touchés", () => {
    const current = { ...SERVED, legalName: "Saisie en cours" };
    const next = { ...SERVED, city: "Vélizy", legalName: "" };

    expect(reseedOnReload({ seeded: SERVED, current, next })).toEqual({
      ...SERVED,
      city: "Vélizy",
      legalName: "Saisie en cours",
    });
  });

  it("garde la saisie quand le serveur ET l'opérateur ont changé le même champ", () => {
    // Le cas dangereux : la base a bougé entre-temps. Écraser l'humain serait perdre sa décision.
    const seeded = { ...SERVED, city: "Vélizy" };
    const current = { ...SERVED, city: "Vélizy-Villacoublay" };
    const next = { ...SERVED, city: "VELIZY" };

    expect(reseedOnReload({ seeded, current, next }).city).toBe("Vélizy-Villacoublay");
  });

  it("rend la valeur du serveur pour une zone corrigée puis ramenée à sa valeur servie", () => {
    // Non touchée AU SENS DU RÉSULTAT : rien ne distingue cet aller-retour d'une saisie, et
    // congeler le champ interdirait désormais toute relecture utile.
    const seeded = { ...SERVED, city: "Vélizy" };
    const current = { ...SERVED, city: "Vélizy" };
    const next = { ...SERVED, city: "VELIZY" };

    expect(reseedOnReload({ seeded, current, next }).city).toBe("VELIZY");
  });

  it("traite le capital et l'option TVA comme les textes : mêmes règles, pas de zone à part", () => {
    const current = { ...SERVED, capital: "1 000,50", vat: "false" as const };
    const next = { ...SERVED, capital: "0,00", vat: "true" as const };

    const merged = reseedOnReload({ seeded: SERVED, current, next });
    expect(merged.capital).toBe("1 000,50");
    expect(merged.vat).toBe("false");
  });

  it("ne mute aucun des trois objets reçus", () => {
    const current = { ...SERVED, legalName: "À préserver" };
    reseedOnReload({ seeded: SERVED, current, next: { ...SERVED, city: "Vélizy" } });

    expect(SERVED.city).toBe("");
    expect(current).toEqual({ ...SERVED, legalName: "À préserver" });
  });

  it("ajoute une clé que la relecture apporte et que la saisie ignore", () => {
    // Un champ nouveau côté serveur ne doit pas disparaître du formulaire faute d'exister ici.
    const merged = reseedOnReload({
      seeded: SERVED,
      current: { ...SERVED, legalName: "Saisie" },
      next: { ...SERVED, rcs: "RCS 123" },
    });
    expect(merged.rcs).toBe("RCS 123");
    expect(merged.legalName).toBe("Saisie");
  });
});
