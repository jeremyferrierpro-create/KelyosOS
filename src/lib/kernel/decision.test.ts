/**
 * Feature 010 (#02) — module PUR `decision.ts` (T002).
 *
 * 100 % offline : aucune I/O, aucun registre, aucune base. On nourrit `explainDecision`
 * de signaux DÉJÀ résolus et on vérifie la TABLE, l'ORDRE canonique, les `n/a`, le
 * déterminisme/sensibilité de l'empreinte et l'ASSAINISSEMENT.
 */
import { describe, it, expect } from "vitest";
import {
  explainDecision,
  decisionTraceHash,
  type DecisionSignals,
} from "@/lib/kernel/decision";

const CORR = "corr-decision-0001";

function sig(partial: Partial<DecisionSignals>): DecisionSignals {
  return {
    tool: "system.info",
    correlationId: CORR,
    admission: "ok",
    ...partial,
  };
}

const CODES = ["engine_resolution", "scope", "risk_tier", "approval"] as const;

describe("Table de décision · issue", () => {
  it("admission refusée (non-scope) → denied + engine_resolution.fail", () => {
    const t = explainDecision(
      sig({ admission: "denied", admissionCode: "ENGINE_BLOCKED", admissionReason: "Moteur non disponible.", risk: "low" }),
    );
    expect(t.outcome).toBe("denied");
    expect(t.factors.find((f) => f.code === "engine_resolution")?.status).toBe("fail");
    expect(t.reasons).toContain("admission:ENGINE_BLOCKED");
  });

  it("admission refusée (SCOPE_DENIED) → denied + scope.fail + engine_resolution.n/a", () => {
    const t = explainDecision(
      sig({
        admission: "denied",
        admissionCode: "SCOPE_DENIED",
        admissionReason: "Scopes manquants.",
        scopesRequired: ["tool:execute", "mission:write"],
        scopesHeld: ["tool:execute"],
        risk: "high",
      }),
    );
    expect(t.outcome).toBe("denied");
    const scope = t.factors.find((f) => f.code === "scope");
    expect(scope?.status).toBe("fail");
    expect(scope?.detail?.scopesMissing).toEqual(["mission:write"]);
    expect(t.factors.find((f) => f.code === "engine_resolution")?.status).toBe("n/a");
  });

  it("ok + low → allowed (risk_tier.pass, approval.n/a)", () => {
    const t = explainDecision(sig({ risk: "low", scopesRequired: ["tool:execute"], scopesHeld: ["tool:execute"] }));
    expect(t.outcome).toBe("allowed");
    expect(t.factors.find((f) => f.code === "risk_tier")?.status).toBe("pass");
    expect(t.factors.find((f) => f.code === "approval")?.status).toBe("n/a");
  });

  it("ok + medium → allowed", () => {
    expect(explainDecision(sig({ risk: "medium" })).outcome).toBe("allowed");
  });

  it.each(["none", "pending", "expired", "n/a"])("ok + high + approval=%s → blocked_awaiting_approval", (ap) => {
    const t = explainDecision(sig({ risk: "high", approval: ap as never }));
    expect(t.outcome).toBe("blocked_awaiting_approval");
    expect(t.factors.find((f) => f.code === "approval")?.status).toBe("fail");
  });

  it("ok + high + approved → allowed", () => {
    const t = explainDecision(sig({ risk: "high", approval: "approved" }));
    expect(t.outcome).toBe("allowed");
    expect(t.factors.find((f) => f.code === "approval")?.status).toBe("pass");
    expect(t.reasons).toContain("approval:approved");
  });

  it("ok + high + denied → denied (décision humaine)", () => {
    const t = explainDecision(sig({ risk: "high", approval: "denied" }));
    expect(t.outcome).toBe("denied");
    expect(t.reasons).toContain("approval:denied");
  });

  it("risk absent (outil inconnu) + admission refusée → denied + risk_tier.n/a", () => {
    const t = explainDecision(sig({ admission: "denied", admissionCode: "ENGINE_NOT_FOUND", admissionReason: "Outil inconnu." }));
    expect(t.outcome).toBe("denied");
    expect(t.factors.find((f) => f.code === "risk_tier")?.status).toBe("n/a");
  });

  it("scope requis « * » → scope.pass sans élargissement (aucun scope manquant)", () => {
    const t = explainDecision(sig({ risk: "low", scopesRequired: ["*"], scopesHeld: [] }));
    expect(t.factors.find((f) => f.code === "scope")?.status).toBe("pass");
    expect(t.outcome).toBe("allowed");
  });
});

describe("Ordre canonique + facteurs complets (FR-002)", () => {
  it("les 4 facteurs toujours présents, dans l'ordre canonique, même en déni", () => {
    for (const s of [
      sig({ risk: "low" }),
      sig({ admission: "denied", admissionCode: "SCOPE_DENIED", scopesRequired: ["tool:execute"], scopesHeld: [] }),
      sig({ risk: "high", approval: "approved" }),
    ]) {
      const codes = explainDecision(s).factors.map((f) => f.code);
      expect(codes).toEqual([...CODES]);
    }
  });
});

describe("Empreinte déterministe + sensible", () => {
  it("mêmes signaux → même traceHash", () => {
    const a = explainDecision(sig({ risk: "high", approval: "approved", missionId: "m1" }));
    const b = explainDecision(sig({ risk: "high", approval: "approved", missionId: "m1" }));
    expect(a.traceHash).toBe(b.traceHash);
    expect(a.traceHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("un status/reason/correlationId altéré → empreinte différente", () => {
    const base = sig({ risk: "low", scopesHeld: ["tool:execute"], scopesRequired: ["tool:execute"] });
    const h1 = explainDecision(base).traceHash;
    const h2 = explainDecision({ ...base, correlationId: "autre" }).traceHash;
    const h3 = explainDecision({ ...base, risk: "high", approval: "denied" }).traceHash;
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it("decisionTraceHash scelle le factif rendu (hors detail)", () => {
    const factors = explainDecision(sig({ risk: "low" })).factors;
    const h = decisionTraceHash("system.info", CORR, undefined, "allowed", factors);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("Assainissement (FR-007)", () => {
  it("la trace JSON ne porte jamais args/argsHash/requestedBy/decidedBy/tokenHash", () => {
    const t = explainDecision(
      sig({
        tool: "file.write",
        risk: "high",
        approval: "approved",
        missionId: "m1",
        scopesRequired: ["tool:execute", "mission:write"],
        scopesHeld: ["tool:execute", "mission:write"],
      }),
    );
    const json = JSON.stringify(t);
    for (const forbidden of ["argsHash", "requestedBy", "decidedBy", "tokenHash", "\"args\""]) {
      expect(json).not.toContain(forbidden);
    }
  });
});
