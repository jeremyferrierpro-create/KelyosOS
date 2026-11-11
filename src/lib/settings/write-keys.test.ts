/**
 * Feature 046 (D-FK-02) — contrat de la FENÊTRE de clés de `/api/settings`.
 *
 * Ce que ces tests figent, parce que c'est une **décision** et non du câblage :
 *  - seules `secret.apikey.openai` et `secret.apikey.anthropic` sont escrivables
 *    (la famille réellement appelée par l'écran, mesuré `Settings.tsx` L728) ;
 *  - le refus **nomme** la clé demandée (principe IV : un refus silencieux est un
 *    faux diagnostic) et n'est pas une adhésion par préfixe ;
 *  - `isEncrypted:false` sur une clé `secret.*` est refusé : le client ne choisit pas
 *    de stocker un secret en clair ;
 *  - aucun message ne dépasse 300 caractères (règle d'exposition minimale).
 *
 * Pur : aucun `encryptSecret`, aucune base, aucun environnement (la route appelle ce
 * module **avant** le chiffrement et **avant** tout SQL).
 */
import { describe, it, expect } from "vitest";
import { SETTINGS_WRITE_KEYS, assessDeleteKey, assessWriteKey } from "./write-keys";

describe("fenêtre de clés /api/settings (T002)", () => {
  it("la fenêtre est fermée sur la famille mesurée, exactement deux clés", () => {
    expect(SETTINGS_WRITE_KEYS).toEqual(["secret.apikey.openai", "secret.apikey.anthropic"]);
  });

  it("les deux clés de la fenêtre sont acceptées en écriture et en retrait", () => {
    for (const key of SETTINGS_WRITE_KEYS) {
      expect(assessWriteKey(key, true)).toEqual({ ok: true, key });
      expect(assessDeleteKey(key)).toEqual({ ok: true, key });
    }
  });

  it("refuse une clé hors fenêtre EN NOMMANT la clé (pas un refus silencieux)", () => {
    const d = assessWriteKey("secret.apikey.gemini", true);
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.code).toBe("setting_key_not_allowed");
      expect(d.key).toBe("secret.apikey.gemini");
      expect(d.message).toContain("secret.apikey.gemini");
      expect(d.message).toContain("secret.apikey.openai");
    }
  });

  it("refuse une clé qui n'est pas un préfixe autorité (adhésion exacte, pas startsWith)", () => {
    for (const key of ["secret.apikey.openai_v2", "secret.apikey.anthropicx", "secret.apikey", "openai_connections.token"]) {
      expect(assessWriteKey(key, true).ok).toBe(false);
      expect(assessDeleteKey(key).ok).toBe(false);
    }
  });

  it("refuse le clair sur une clé secret.* : la pose chiffrée n'est pas une option du client", () => {
    const d = assessWriteKey("secret.apikey.openai", false);
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.code).toBe("secret_must_be_encrypted");
      expect(d.message).toContain("isEncrypted");
    }
    // Le retrait ne porte pas sur la valeur : la règle de chiffrement ne s'y applique pas.
    expect(assessDeleteKey("secret.apikey.openai").ok).toBe(true);
  });

  it("aucun message de refus ne dépasse 300 caractères (principe IV)", () => {
    const longues = ["x".repeat(100), "secret.apikey." + "y".repeat(80)];
    for (const key of longues) {
      const d = assessWriteKey(key, true);
      if (!d.ok) expect(d.message.length).toBeLessThanOrEqual(300);
    }
  });
});
