/**
 * Libellé produit des échecs d'authentification — tests du module PUR `auth-display`.
 *
 * Verrouille l'écart mesuré en navigateur (30/10/2026) : « Jeton d'accès requis. » rendu
 * brut sur cinq écrans gouvernés. Deux propriétés simultanées, toutes deux testées :
 *  1. les messages d'authentification CONNUS du noyau deviennent une consigne produit ;
 *  2. TOUT AUTRE message serveur (409 de conflit, 403 de portée, motif métier) reste
 *     INTACT — la traduction n'est pas une réécriture générale.
 */
import { describe, it, expect } from "vitest";
import { authMessageLabel, displayServerMessage } from "./auth-display";

describe("authMessageLabel — les messages d'authentification connus deviennent produit", () => {
  it("« Jeton d'accès requis. » → consigne + renvoi vers la barre de menus", () => {
    const label = authMessageLabel("Jeton d'accès requis.");
    expect(label).not.toBeNull();
    expect(label).toContain("barre de menus");
    expect(label).not.toContain("Jeton");
    expect(label).not.toMatch(/token|bearer/i);
  });

  it("les cinq variantes d'échec de session sont chacune traduites", () => {
    for (const raw of [
      "Session expirée.",
      "Session révoquée.",
      "Session invalide.",
      "Identité irrésolue.",
      "Authentification du runtime non configurée.",
    ]) {
      expect(authMessageLabel(raw)).not.toBeNull();
    }
  });

  it("message d'authentification noyé dans un texte plus long : reconnu quand même", () => {
    expect(authMessageLabel("Erreur : Jeton d'accès requis. (corrélation x1)")).not.toBeNull();
  });
});

describe("authMessageLabel — ne JAMAIS reformuler ce qui n'est pas un échec d'authentification", () => {
  it("un 409 de conflit d'état passe tel quel (contractuel)", () => {
    expect(authMessageLabel("Transition refusée : l'état réel est « completed ».")).toBeNull();
  });
  it("un 403 de portée passe tel quel", () => {
    expect(authMessageLabel("Portée erp:write requise.")).toBeNull();
  });
  it("« Incohérence de tenant. » n'est pas présenté comme une déconnexion", () => {
    expect(authMessageLabel("Incohérence de tenant.")).toBeNull();
  });
  it("vide / non-texte → null (rien à traduire)", () => {
    expect(authMessageLabel("")).toBeNull();
    expect(authMessageLabel(undefined)).toBeNull();
    expect(authMessageLabel(null)).toBeNull();
  });
});

describe("displayServerMessage — libellé produit sinon chaîne d'origine intacte", () => {
  it("remplace l'échec d'authentification connu", () => {
    expect(displayServerMessage("Jeton d'accès requis.")).toContain("Session requise");
  });
  it("préserve byte-for-byte un message métier non-authentification", () => {
    const raw = "Document FA-2026-0007 porteur de règlements : suppression refusée.";
    expect(displayServerMessage(raw)).toBe(raw);
  });
  it("non-texte → représentation chaîne, sans crash", () => {
    expect(typeof displayServerMessage(42)).toBe("string");
  });
});
