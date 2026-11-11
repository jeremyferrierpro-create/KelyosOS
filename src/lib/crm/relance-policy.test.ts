/**
 * specs/044 E6·T021 — la **politique** de cadence. Module PUR.
 *
 * Le point testé n'est pas une préférence : la décision D-3 laisse la cadence au propriétaire et
 * **n'autorise aucune machine à relancer**. Le module doit donc rendre atteignable la politique signée
 * (b) sans jamais activable l'automatisation (a). Un test qui laisserait `allowed: true` arriver aurait
 * déjà perdu.
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_RELANCE_POLICY,
  RELANCE_POLICIES,
  automationAllowed,
  resolveCadence,
} from "./relance-policy";

describe("relance-policy — D-3 jouée, pas racontée", () => {
  it("la politique par défaut est le cas par cas, et les deux listes sont fermées", () => {
    expect([...RELANCE_POLICIES]).toEqual(["per_case", "signed_cadence"]);
    expect(DEFAULT_RELANCE_POLICY).toBe("per_case");
  });

  it("en cas par cas, la cadence est **apportée** ; absente, elle est refusée par son nom", () => {
    const avecDemande = resolveCadence({ policy: "per_case", requestedDays: 7, todayIso: "2026-11-03" });
    expect(avecDemande.ok).toBe(true);
    if (avecDemande.ok) {
      expect(avecDemande.days).toBe(7);
      expect(avecDemande.source).toBe("per_case");
    }
    const sansDemande = resolveCadence({ policy: "per_case", todayIso: "2026-11-03" });
    expect(sansDemande.ok).toBe(false);
    if (!sansDemande.ok) expect(sansDemande.code).toBe("RELANCE_CADENCE_MISSING");
    expect(resolveCadence({ policy: "per_case", requestedDays: 400, todayIso: "2026-11-03" })).toMatchObject({
      ok: false,
      code: "RELANCE_CADENCE_OUT_OF_BOUNDS",
    });
  });

  it("une cadence signée exige un auteur **et** une date réelle qui n'est pas dans le futur", () => {
    const signee = resolveCadence({
      policy: "signed_cadence",
      signed: { by: "jerome", on: "2026-11-01", days: 14 },
      todayIso: "2026-11-03",
    });
    expect(signee.ok).toBe(true);
    if (signee.ok) {
      expect(signee.days).toBe(14);
      expect(signee.source).toBe("politique_signee");
      expect(signee.signataire).toBe("jerome");
    }
    expect(resolveCadence({ policy: "signed_cadence", todayIso: "2026-11-03" })).toMatchObject({
      ok: false,
      code: "RELANCE_POLICY_UNSIGNED",
    });
    expect(
      resolveCadence({ policy: "signed_cadence", signed: { by: "  ", on: "2026-11-01", days: 14 }, todayIso: "2026-11-03" }),
    ).toMatchObject({ ok: false, code: "RELANCE_POLICY_UNSIGNED" });
    expect(
      resolveCadence({ policy: "signed_cadence", signed: { by: "j", on: "2026-12-01", days: 14 }, todayIso: "2026-11-03" }),
    ).toMatchObject({ ok: false, code: "RELANCE_POLICY_DATE_INVALID" });
    expect(resolveCadence({ policy: "fax_cadence", todayIso: "2026-11-03" })).toMatchObject({
      ok: false,
      code: "RELANCE_POLICY_UNKNOWN",
    });
  });

  it("aucun chemin de la politique n'autorise la machine à relancer seule", () => {
    const casParCas = resolveCadence({ policy: "per_case", requestedDays: 7, todayIso: "2026-11-03" });
    const signee = resolveCadence({
      policy: "signed_cadence",
      signed: { by: "jerome", on: "2026-11-01", days: 14 },
      todayIso: "2026-11-03",
    });
    for (const verdict of [casParCas, signee]) {
      expect(verdict.ok).toBe(true);
      if (!verdict.ok) continue;
      const autorisation = automationAllowed(verdict);
      expect(autorisation.allowed).toBe(false);
      expect(autorisation.motif.length).toBeGreaterThan(20);
    }
  });
});
