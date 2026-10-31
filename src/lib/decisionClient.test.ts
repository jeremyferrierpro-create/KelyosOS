/**
 * Feature 010 (#02) — tests UNITAIRES du parseur client `parseDecisionResponse`
 * (fonction PURE, sans réseau). Verrouille la projection SÛRE et FAIL-FERMÉE :
 * un `outcome` non contractuel ne devient jamais `allowed` ; un code de facteur
 * inconnu est ignoré ; l'ordre canonique est re-stabilisé ; aucune fuite `args`.
 */
import { describe, it, expect } from "vitest";
import { parseDecisionResponse, DecisionError } from "./decisionClient";

const TRACE = {
  ok: true,
  correlationId: "corr",
  data: {
    decision: {
      tool: "code.execute",
      correlationId: "corr",
      missionId: "m1",
      outcome: "allowed",
      factors: [
        { code: "engine_resolution", status: "pass", reason: "Moteur résolu." },
        { code: "scope", status: "pass", reason: "Scopes détenus." },
        { code: "risk_tier", status: "pass", reason: "Palier medium." },
        { code: "approval", status: "n/a", reason: "Non requis." },
      ],
      reasons: [],
      traceHash: "deadbeef",
    },
  },
};

describe("parseDecisionResponse — projection sûre", () => {
  it("projette une réponse valide, ordre canonique préservé", () => {
    const t = parseDecisionResponse(TRACE);
    expect(t.outcome).toBe("allowed");
    expect(t.tool).toBe("code.execute");
    expect(t.missionId).toBe("m1");
    expect(t.factors.map((f) => f.code)).toEqual(["engine_resolution", "scope", "risk_tier", "approval"]);
    expect(t.traceHash).toBe("deadbeef");
  });

  it("re-stabilise l'ordre canonique même si le serveur les rend en désordre", () => {
    const shuffled = {
      ok: true,
      data: {
        decision: {
          ...TRACE.data.decision,
          factors: [
            { code: "approval", status: "n/a", reason: "d" },
            { code: "engine_resolution", status: "pass", reason: "d" },
            { code: "risk_tier", status: "pass", reason: "d" },
            { code: "scope", status: "pass", reason: "d" },
          ],
        },
      },
    };
    const t = parseDecisionResponse(shuffled);
    expect(t.factors.map((f) => f.code)).toEqual(["engine_resolution", "scope", "risk_tier", "approval"]);
  });

  it("FAIL-FERMÉE : un outcome non contractuel retombe sur 'denied' (jamais un faux allowed)", () => {
    const t = parseDecisionResponse({
      ok: true,
      data: { decision: { ...TRACE.data.decision, outcome: "granted" } },
    });
    expect(t.outcome).toBe("denied");
  });

  it("ignore un code de facteur inconnu et normalise un status hors enum en 'n/a'", () => {
    const t = parseDecisionResponse({
      ok: true,
      data: {
        decision: {
          ...TRACE.data.decision,
          factors: [
            { code: "engine_resolution", status: "weird", reason: "d" },
            { code: "quantum", status: "pass", reason: "d" },
          ],
        },
      },
    });
    expect(t.factors).toHaveLength(1);
    expect(t.factors[0].code).toBe("engine_resolution");
    expect(t.factors[0].status).toBe("n/a");
  });

  it("expose scopesMissing (métadonnée de scope sûre) quand présente", () => {
    const t = parseDecisionResponse({
      ok: true,
      data: {
        decision: {
          ...TRACE.data.decision,
          outcome: "denied",
          factors: [
            { code: "scope", status: "fail", reason: "manquant", detail: { scopesMissing: ["tool:execute"] } },
          ],
        },
      },
    });
    expect(t.factors[0].scopesMissing).toEqual(["tool:execute"]);
  });

  it("ok:false / forme inattendue → DecisionError (aucune valeur par défaut silencieuse)", () => {
    expect(() => parseDecisionResponse({ ok: false, error: { code: "forbidden", message: "x" } })).toThrow(DecisionError);
    expect(() => parseDecisionResponse({})).toThrow(DecisionError);
    expect(() => parseDecisionResponse(null)).toThrow(DecisionError);
  });

  it("ne réinvente jamais args/empreinte interne : la vue ne porte pas ces champs", () => {
    const injected = {
      ok: true,
      data: { decision: { ...TRACE.data.decision, args: { secret: "x" }, argsHash: "h", requestedBy: "p" } },
    };
    const json = JSON.stringify(parseDecisionResponse(injected));
    expect(json).not.toContain("argsHash");
    expect(json).not.toContain("requestedBy");
    expect(json).not.toContain("secret");
  });
});
