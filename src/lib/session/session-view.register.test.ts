import { describe, expect, it } from "vitest";
import { registerFormView, type RegisterFormInput } from "./session-view";

function input(overrides: Partial<RegisterFormInput> = {}): RegisterFormInput {
  return {
    available: true,
    reason: null,
    email: "jeremy@example.com",
    password: "MotDePasseSolide123",
    confirmation: "MotDePasseSolide123",
    submitting: false,
    ...overrides,
  };
}

describe("registerFormView — visibilité pilotée par le serveur", () => {
  it("masque le formulaire quand la sonde n'a pas abouti (null)", () => {
    const view = registerFormView(input({ available: null }));
    expect(view.visible).toBe(false);
    expect(view.canSubmit).toBe(false);
  });

  it("masque le formulaire quand la porte est close, et rend le motif serveur tel quel", () => {
    const view = registerFormView(input({ available: false, reason: "Un compte existe déjà." }));
    expect(view.visible).toBe(false);
    expect(view.disabledReason).toBe("Un compte existe déjà.");
  });

  it("n'ouvre JAMAIS un formulaire soumissible quand la porte est close", () => {
    const view = registerFormView(input({ available: false, reason: "fermé" }));
    expect(view.canSubmit).toBe(false);
  });

  it("ouvre un formulaire soumissible sur une saisie valide", () => {
    const view = registerFormView(input());
    expect(view.visible).toBe(true);
    expect(view.canSubmit).toBe(true);
    expect(view.disabledReason).toBeNull();
    expect(view.help.length).toBeGreaterThan(0);
  });
});

describe("registerFormView — règles locales (jamais plus permissives que le serveur)", () => {
  it("exige une adresse", () => {
    expect(registerFormView(input({ email: "   " })).disabledReason).toBe("Adresse e-mail requise.");
  });

  it("exige une adresse complète", () => {
    expect(registerFormView(input({ email: "jeremy" })).disabledReason).toBe("Adresse e-mail incomplète.");
  });

  it("exige 12 caractères", () => {
    const view = registerFormView(input({ password: "court", confirmation: "court" }));
    expect(view.canSubmit).toBe(false);
    expect(view.disabledReason).toContain("12");
  });

  it("refuse une confirmation différente", () => {
    const view = registerFormView(input({ confirmation: "AutreMotDePasse123" }));
    expect(view.canSubmit).toBe(false);
    expect(view.disabledReason).toBe("Les deux mots de passe diffèrent.");
  });

  it("bloque la double soumission pendant l'envoi", () => {
    const view = registerFormView(input({ submitting: true }));
    expect(view.canSubmit).toBe(false);
    expect(view.disabledReason).toBe("Création en cours…");
  });

  it("tolère les espaces autour de l'adresse", () => {
    expect(registerFormView(input({ email: "  jeremy@example.com  " })).canSubmit).toBe(true);
  });
});
