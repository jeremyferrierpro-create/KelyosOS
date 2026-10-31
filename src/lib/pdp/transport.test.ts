/**
 * PDP — le transport inerté se prouve sans réseau.
 *
 * Ce que ce test fige : l'implémentation d'aujourd'hui ne doit JAMAIS prétendre transporter.
 * Elle refuse sous un motif NOMMÉ (`pdp_not_configured`), et nomme ce qui manque. Un faux
 * `{ ok: true }` ici serait le pire mensonge du module : il ferait croire qu'une facture est
 * partie chez une plateforme qui n'existe pas.
 */
import { describe, it, expect } from "vitest";
import { notConfiguredPdpTransport } from "./transport";

describe("notConfiguredPdpTransport", () => {
  it("n'est branchée à aucune plateforme", () => {
    expect(notConfiguredPdpTransport.provider).toBe("aucune");
  });

  it("refuse toute soumission sous le motif nommé pdp_not_configured", async () => {
    const result = await notConfiguredPdpTransport.submit({
      documentId: "doc-1",
      documentNumber: "FA-2026-0001",
      payload: new Uint8Array([1, 2, 3]),
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("le transport inerté ne doit jamais réussir");
    expect(result.reason).toBe("pdp_not_configured");
    expect(result.missing).toEqual(
      expect.arrayContaining(["pdp_choice", "registration", "bank"]),
    );
  });
});
