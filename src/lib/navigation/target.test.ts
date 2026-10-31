/**
 * Feature 023 (P058) — le contrat de navigation est FERMÉ, et le prouve.
 *
 * Ces tests figent les trois refus qui protègent les écrans : une nature inconnue, un
 * identifiant qui n'est pas un UUID, une cible d'une autre identité. Un `null` ici n'est pas
 * un détail : c'est ce qui empêche d'ouvrir une fenêtre sans repère (FR-001, FR-002).
 */
import { describe, expect, it } from "vitest";
import {
  NAV_LABEL_MAX,
  NAV_TARGET_KINDS,
  buildNavTarget,
  isAppId,
  isNavTargetKind,
  navLabelOf,
  navTargetApplies,
} from "./target";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

describe("liste fermée des natures de cible", () => {
  it("reconnaît les cinq natures de la spec, et rien d'autre", () => {
    expect([...NAV_TARGET_KINDS]).toEqual(["contact", "deal", "project", "document", "deliverable"]);
    for (const kind of NAV_TARGET_KINDS) expect(isNavTargetKind(kind)).toBe(true);
    for (const bad of ["invoice", "Contact", "", "contact ", null, undefined, 42]) {
      expect(isNavTargetKind(bad)).toBe(false);
    }
  });

  it("n'accepte que des AppId existants", () => {
    for (const id of ["crm", "erp", "workspaces", "notes", "code"]) expect(isAppId(id)).toBe(true);
    for (const bad of ["invoicing", "ERP", "", null, 7]) expect(isAppId(bad)).toBe(false);
  });
});

describe("construction d'une cible", () => {
  it("construit une cible valide, libellé trimé, epoch conservé", () => {
    const t = buildNavTarget({ to: "erp", kind: "contact", id: ID, label: "  Jean Martin  ", epoch: 3, at: 1000 });
    expect(t).toEqual({ to: "erp", kind: "contact", id: ID, label: "Jean Martin", epoch: 3, at: 1000 });
  });

  it("refuse un identifiant qui n'est pas un UUID (aucune clé métier ne voyage)", () => {
    for (const bad of ["", "contact-1", "Jean Martin", "11111111111111111111111111111111"]) {
      expect(buildNavTarget({ to: "erp", kind: "contact", id: bad, label: "X", epoch: 0 })).toBeNull();
    }
  });

  it("refuse une application inconnue et une nature inconnue", () => {
    const to = "invoicing" as unknown as "erp";
    const kind = "invoice" as unknown as "contact";
    expect(buildNavTarget({ to, kind: "contact", id: ID, label: "X", epoch: 0 })).toBeNull();
    expect(buildNavTarget({ to: "erp", kind, id: ID, label: "X", epoch: 0 })).toBeNull();
  });

  it("refuse un epoch qui n'est pas un entier positif ou nul", () => {
    for (const epoch of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildNavTarget({ to: "erp", kind: "contact", id: ID, label: "X", epoch })).toBeNull();
    }
  });

  it("un libellé vide devient le nom de la nature, jamais une chaîne vide", () => {
    const t = buildNavTarget({ to: "crm", kind: "project", id: OTHER, label: "   ", epoch: 0 });
    expect(t?.label).toBe("Espace");
  });

  it("borne un libellé trop long au lieu de le laisser passer", () => {
    const long = "a".repeat(NAV_LABEL_MAX + 40);
    const label = navLabelOf("contact", long);
    expect(label.length).toBe(NAV_LABEL_MAX);
    expect(label.endsWith("…")).toBe(true);
    expect(buildNavTarget({ to: "erp", kind: "contact", id: ID, label: long, epoch: 0 })?.label.length).toBe(
      NAV_LABEL_MAX,
    );
  });
});

describe("application d'une cible", () => {
  const target = buildNavTarget({ to: "erp", kind: "contact", id: ID, label: "Jean", epoch: 2, at: 1 })!;

  it("ne s'applique qu'à l'application visée ET sous la même identité", () => {
    expect(navTargetApplies(target, "erp", 2)).toBe(true);
    expect(navTargetApplies(target, "crm", 2)).toBe(false);
    expect(navTargetApplies(target, "erp", 3)).toBe(false);
    expect(navTargetApplies(null, "erp", 2)).toBe(false);
  });
});
