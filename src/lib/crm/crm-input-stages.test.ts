/**
 * Feature 044 (C-123) T014 — le contrat d'entrée suit la liste bornée étendue.
 *
 * Deux assertions suffisent, et elles ne se recouvrent pas : la première vérifie que
 * `relance_2` **passe** (sinon l'écran ne pourrait jamais programmer la veille que D11
 * demande), la seconde que `relance_4` est **refusé en nommant** (sinon la borne n'est
 * qu'un conseil). Le motif du refus est lu **dans l'enveloppe** rendue par `mustParse`,
 * pas seulement dans l'objet d'erreur de zod.
 */
import { describe, expect, it } from "vitest";
import { DealCreateInputSchema, DealUpdateInputSchema, STAGE_ENUM_MESSAGE } from "./crm-input";
import { mustParse } from "@/lib/kernel/contracts";

const CONTACT = "11111111-1111-4111-8111-111111111111";

describe("contrats d'affaire — les dix étapes", () => {
  it("acceptent une entrée en veille (`relance_2`) à la création comme à la modification", () => {
    const create = DealCreateInputSchema.safeParse({
      contactId: CONTACT,
      title: "Refonte du site vitrine",
      stage: "relance_2",
    });
    expect(create.success).toBe(true);

    const update = DealUpdateInputSchema.safeParse({ stage: "relance_2" });
    expect(update.success).toBe(true);
    if (update.success) expect(update.data.stage).toBe("relance_2");
  });

  it("refusent une étape inventée, et le refus nomme la borne dans l'enveloppe", () => {
    let capturée: Record<string, unknown> | null = null;
    let code: string | null = null;
    try {
      mustParse(DealUpdateInputSchema, { stage: "relance_4" });
    } catch (error) {
      const e = error as { code?: string; details?: Record<string, unknown> };
      capturée = e.details ?? null;
      code = e.code ?? null;
    }
    expect(code).toBe("invalid_input");
    expect(capturée).not.toBeNull();
    expect(Object.keys(capturée ?? {})).toContain("stage");
    expect(String((capturée as Record<string, unknown>).stage)).toBe(STAGE_ENUM_MESSAGE);
  });
});
