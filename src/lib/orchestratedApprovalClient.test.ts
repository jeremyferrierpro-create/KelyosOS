/**
 * Feature 045 (T014) — tests PURS du client navigateur d'approbation par pas.
 *
 * Éprouve : les fabriques d'URLs collent aux routes ; le parsage est FAIL-FERMÉ (vue
 * illisible = null, pas un objet à moitié lu) ; les clés interdites (jetons/secret) sont
 * refusées mécaniquement ; l'empreinte `argsHash` ne passe JAMAIS dans la vue retenue
 * (liste blanche) ; le verdict de reprise ne retient que l'état de mission.
 */
import { describe, it, expect } from "vitest";
import {
  orchestratedApprovalsUrl,
  orchestratedDecisionUrl,
  orchestratedResumeUrl,
  parseOrchestratedApprovalView,
  parseOrchestratedApprovalList,
  parseOrchestratedDecisionResult,
  parseOrchestratedResumeResult,
} from "./orchestratedApprovalClient";

const VIEW = {
  id: "a1",
  missionId: "m1",
  stepId: "s2",
  tool: "file.write",
  risk: "high",
  status: "pending",
  requestedAt: "2026-11-01T00:00:00.000Z",
  decidedAt: null,
  expiresAt: "2026-11-01T00:15:00.000Z",
};

describe("045 T014 — fabriques d'URL (collent aux routes)", () => {
  it("encodent l'identifiant et suivent le chemin des routes", () => {
    expect(orchestratedApprovalsUrl("m 1")).toBe("/api/cockpit/missions/orchestrated/m%201/approvals");
    expect(orchestratedDecisionUrl("m1", "a1")).toBe("/api/cockpit/missions/orchestrated/m1/approvals/a1/decision");
    expect(orchestratedResumeUrl("m1")).toBe("/api/cockpit/missions/orchestrated/m1/resume");
  });
});

describe("045 T014 — parse de vue : fail-fermé + C5", () => {
  it("vue valide → objet complet avec stepId", () => {
    const v = parseOrchestratedApprovalView(VIEW);
    expect(v).not.toBeNull();
    expect(v!.stepId).toBe("s2");
  });

  it("stepId manquant/vide → null (le pas est l'unité d'approbation)", () => {
    expect(parseOrchestratedApprovalView({ ...VIEW, stepId: "" })).toBeNull();
    const { stepId: _drop, ...noStep } = VIEW;
    expect(parseOrchestratedApprovalView(noStep)).toBeNull();
  });

  it("énumérations fermées : status/risk hors contrat → null", () => {
    expect(parseOrchestratedApprovalView({ ...VIEW, status: "weird" })).toBeNull();
    expect(parseOrchestratedApprovalView({ ...VIEW, risk: "critical" })).toBeNull();
  });

  it("L'EMPREINTE `argsHash` n'est JAMAIS retenue (construction liste blanche, C5)", () => {
    const v = parseOrchestratedApprovalView({ ...VIEW, argsHash: "SECRET" });
    expect(v).not.toBeNull();
    expect(JSON.stringify(v)).not.toContain("SECRET");
    expect("argsHash" in (v as object)).toBe(false);
  });

  it("clé interdite (jeton/secret) présente → refus mécanique (null)", () => {
    expect(parseOrchestratedApprovalView({ ...VIEW, tokenHash: "x" })).toBeNull();
  });

  it("liste : un seul élément illisible contamine toute la liste (fail-fermé)", () => {
    expect(parseOrchestratedApprovalList({ approvals: [VIEW, { ...VIEW, status: "nope" }] })).toBeNull();
    expect(parseOrchestratedApprovalList({ approvals: [VIEW] })).toHaveLength(1);
    expect(parseOrchestratedApprovalList({ nope: 1 })).toBeNull();
  });
});

describe("045 T014 — décision et reprise", () => {
  it("décision lisible exige `resumed:false` (aucun automatisme, contrat C2/SC-005)", () => {
    expect(parseOrchestratedDecisionResult({ resumed: false, approval: VIEW })).not.toBeNull();
    expect(parseOrchestratedDecisionResult({ resumed: true, approval: VIEW })).toBeNull();
  });

  it("reprise : ne retient que l'état de mission (jamais l'empreinte ni le rapport brut)", () => {
    const r = parseOrchestratedResumeResult({ mission: { id: "m1", state: "running", report: { x: 1 } } });
    expect(r).toEqual({ missionId: "m1", state: "running" });
    expect(parseOrchestratedResumeResult({ mission: { id: "m1" } })).toBeNull();
    expect(parseOrchestratedResumeResult({ mission: null })).toBeNull();
  });
});
