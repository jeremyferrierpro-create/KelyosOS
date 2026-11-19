/**
 * Spec 060 / T022 — tests du compilateur de brief proactif (module PUR).
 *
 * Ce qui est prouvé ici :
 *   - opt-out explicite → `null`, jamais un brief imposé (US2.2) ;
 *   - aucun fait urgent → `null` — zéro brief est un résultat, pas une erreur ;
 *   - `info` ne compte pas comme « fait urgent » ;
 *   - urgence d'abord, titre borné, troncature DITE (`truncated`), jamais muette ;
 *   - la phrase énoncée reste orale et bornée (`BRIEF_SPOKEN_MAX_CHARS`) ;
 *   - le contexte le dit : aucune action n'est approuvée par la lecture du brief.
 */
import { describe, it, expect } from "vitest";
import { compileBrief, BRIEF_MAX_FACTS, BRIEF_SPOKEN_MAX_CHARS, type BriefFact } from "./brief-compiler";

const AS_OF = "2026-11-14";

function fact(over: Partial<BriefFact> = {}): BriefFact {
  return { severity: "urgent", kind: "invoice_overdue", title: "Facture FA-2026-0001 en retard", ...over };
}

describe("compileBrief", () => {
  it("opt-out explicite → null, même avec des faits", () => {
    expect(compileBrief([fact()], AS_OF, { enabled: false })).toBeNull();
  });

  it("aucun fait → null", () => {
    expect(compileBrief([], AS_OF, { enabled: true })).toBeNull();
  });

  it("faits `info` seuls → null : pas un fait urgent", () => {
    expect(compileBrief([fact({ severity: "info" })], AS_OF, { enabled: true })).toBeNull();
  });

  it("compile un brief : urgence d'abord, date injectée, items bornés", () => {
    const brief = compileBrief(
      [
        fact({ severity: "warning", title: "Relance commerciale à faire" }),
        fact({ title: "Facture en retard" }),
        fact({ severity: "warning", title: "Livrable bloqué" }),
      ],
      AS_OF,
      { enabled: true },
    );
    expect(brief).not.toBeNull();
    expect(brief!.asOf).toBe(AS_OF);
    expect(brief!.factCount).toBe(3);
    expect(brief!.items[0].severity).toBe("urgent");
    expect(brief!.truncated).toBe(false);
    expect(brief!.spoken).toContain("2026-11-14");
    expect(brief!.spoken).toContain("1 point urgent");
    expect(brief!.spoken).toContain("2 points à surveiller");
    expect(brief!.spoken.length).toBeLessThanOrEqual(BRIEF_SPOKEN_MAX_CHARS);
  });

  it("troncature : au-delà de maxFacts, `truncated` est vrai et le reste est dit", () => {
    const many = Array.from({ length: BRIEF_MAX_FACTS + 3 }, (_, i) =>
      fact({ title: `Fait urgent numéro ${i}` }),
    );
    const brief = compileBrief(many, AS_OF, { enabled: true });
    expect(brief!.items.length).toBe(BRIEF_MAX_FACTS);
    expect(brief!.truncated).toBe(true);
    expect(brief!.factCount).toBe(BRIEF_MAX_FACTS);
    expect(brief!.spoken).toContain("autre");
  });

  it("titre long est borné — jamais de corps de document ni de montant recopié", () => {
    const long = "x".repeat(500);
    const brief = compileBrief([fact({ title: long })], AS_OF, { enabled: true });
    expect(brief!.items[0].title.length).toBeLessThanOrEqual(121);
    expect(brief!.context).not.toContain(long);
  });

  it("le contexte rappelle qu'aucune action n'est approuvée par la lecture", () => {
    const brief = compileBrief([fact()], AS_OF, { enabled: true });
    expect(brief!.context).toContain("aucune action n'est approuvée");
  });
});
