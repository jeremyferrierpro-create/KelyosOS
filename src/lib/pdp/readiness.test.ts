/**
 * PDP — la PRÉPARATION se juge sans base et sans réseau.
 *
 * Ce que ces tests figent, et pourquoi chacun compte :
 *   - le vendeur de test n'est JAMAIS « prêt » : son immatriculation est marquée `isTestData`, et
 *     compter cette identité comme une immatriculation réelle ferait croire à une transmission
 *     qu'aucune PDP n'accepterait ;
 *   - `ready` n'est vrai que quand TOUTES les cases sont vertes : une seule manquante (le choix
 *     d'une PDP, inexistant aujourd'hui) doit suffire à rester « en préparation » ;
 *   - la distinction `missing` (absent) / `invalid` (mal formé) vaut aussi pour la banque : un IBAN
 *     absent et un IBAN hors mod-97 ne se réparent pas de la même façon ;
 *   - rien n'est inventé : le module relit les MÊMES validateurs de forme que l'émission.
 */
import { describe, it, expect } from "vitest";
import { assessPdpReadiness } from "./readiness";
import { testSellerProfile, type CompanyProfileFields } from "@/lib/company/profile";

/** Cherche un item par sa clé — échoue explicitement s'il est absent. */
function item(profile: CompanyProfileFields, chosenPdp: string | null, key: string) {
  const r = assessPdpReadiness(profile, chosenPdp);
  const found = r.items.find((i) => i.key === key);
  if (!found) throw new Error(`item manquant : ${key}`);
  return found;
}

describe("assessPdpReadiness", () => {
  it("le vendeur de test émet, mais n'est pas immatriculé POUR DE VRAI", () => {
    const p = testSellerProfile();
    expect(item(p, null, "emission").state).toBe("ok");
    expect(item(p, null, "registration").state).toBe("missing");
    expect(item(p, null, "bank").state).toBe("missing");
    expect(item(p, null, "pdp_choice").state).toBe("missing");
    expect(assessPdpReadiness(p, null).ready).toBe(false);
  });

  it("un SIREN de forme valide, hors test, ferme la case immatriculation", () => {
    const p: CompanyProfileFields = { ...testSellerProfile(), isTestData: false };
    expect(item(p, null, "registration").state).toBe("ok");
    // Reste en préparation : banque et choix de PDP non réunis.
    expect(assessPdpReadiness(p, null).ready).toBe(false);
  });

  it("l'IBAN réunit la banque ; le choix d'une PDP reste le dernier verrou", () => {
    const p: CompanyProfileFields = {
      ...testSellerProfile(),
      isTestData: false,
      iban: "FR7630004000031234567890143",
    };
    expect(item(p, null, "bank").state).toBe("ok");
    expect(assessPdpReadiness(p, null).ready).toBe(false); // pdp_choice encore manquant
    const ready = assessPdpReadiness(p, "PDP de démonstration");
    expect(ready.ready).toBe(true);
    expect(ready.headline).toMatch(/armé/i);
  });

  it("un IBAN mal formé est « à corriger », pas « manquant »", () => {
    const p: CompanyProfileFields = {
      ...testSellerProfile(),
      isTestData: false,
      iban: "FR7630004000031234567890144", // clé mod-97 faussée
    };
    expect(item(p, null, "bank").state).toBe("invalid");
  });

  it("un profil incomplet bloque l'émission et donc la préparation", () => {
    const p: CompanyProfileFields = { ...testSellerProfile(), countryCode: null };
    expect(item(p, null, "emission").state).toBe("invalid");
    expect(assessPdpReadiness(p, null).ready).toBe(false);
  });
});
