/**
 * Feature 004 (LOT 20) T010 — Tests SIMULÉS des actions de store
 * `proposeGovernedContinuation` / `acceptGovernedContinuation` (`vi.mock` du client
 * cockpit). Prouvent la DISCIPLINE client : lecture seule pour la proposition,
 * chemin gouverné + tracking de l'enfant pour l'acceptation, verdicts refusés
 * rendus tels quels (jamais de succès fabriqué, jamais de double soumission).
 * La preuve RÉELLE (serveur + Neon) reste le lot e2e lot20 (T012).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/cockpitClient", () => {
  class GovernedError extends Error {
    code: string;
    status: number;
    correlationId?: string;
    constructor(code: string, message: string, status: number, correlationId?: string) {
      super(message);
      this.name = "GovernedError";
      this.code = code;
      this.status = status;
      this.correlationId = correlationId;
    }
  }
  return {
    GovernedError,
    ensureDemoSession: vi.fn().mockResolvedValue({ mode: "demo", principal: "p", expiresAt: "" }),
    ensureExecutionSession: vi.fn().mockResolvedValue(undefined),
    createGovernedMission: vi.fn(),
    executeGovernedMission: vi.fn(),
    readGovernedMission: vi.fn(),
    submitOrchestratedMission: vi.fn(),
    getOrchestratedMission: vi.fn(),
    getMissionStepJournal: vi.fn(),
    cancelOrchestratedMission: vi.fn(),
    getContinuationProposal: vi.fn(),
    acceptContinuation: vi.fn(),
  };
});

import { useKelyos } from "./useKelyos";
import * as client from "@/lib/cockpitClient";

const CONV = "11111111-2222-3333-4444-555555555555";

function childDto(state: string, over: Partial<Record<string, unknown>> = {}) {
  return {
    id: "child-9",
    tenantId: "t-1",
    principalId: "p-1",
    correlationId: "corr-9",
    goal: "Rapport mensuel (reprise orch-1)",
    state,
    declaration: { steps: [{ id: "s2" }] },
    report: null,
    error: null,
    idempotencyKey: "continuation:orch-1",
    contractVersion: 1,
    parentMissionId: "orch-1",
    conversationId: CONV,
    createdAt: "2026-10-27T00:00:00Z",
    startedAt: null,
    finishedAt: null,
    updatedAt: "2026-10-27T00:00:00Z",
    ...over,
  };
}

function proposalResult(eligible: boolean) {
  return {
    parentMissionId: "orch-1",
    parentGoal: "Rapport mensuel",
    proposal: {
      parentMissionId: "orch-1",
      parentState: eligible ? "partial" : "succeeded",
      eligible,
      reason: eligible ? undefined : "already_succeeded",
      replaySteps: eligible ? [{ id: "s2", tool: "project.analyze", args: {}, dependsOn: [] }] : [],
      reusedStepIds: eligible ? ["s1"] : ["s1", "s2"],
      droppedDependsOn: eligible ? { s2: ["s1"] } : {},
      danglingRefs: [],
      stepStates: eligible ? { s1: "succeeded", s2: "failed" } : { s1: "succeeded", s2: "succeeded" },
    },
    reusedEvidence: eligible ? [{ stepId: "s1", finishedAt: "2026-10-27T00:00:00Z" }] : [],
  };
}

function seedParentMission(status: "failed" | "done" = "failed") {
  useKelyos.setState({
    missions: [
      {
        id: "m-parent", remoteId: "orch-1", title: "t", prompt: "Rapport mensuel",
        status, createdAt: 0, result: "", engine: "real",
        governed: true, orchestrated: true, subtasks: [],
      },
    ],
    activeMissionId: null,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useKelyos.setState({ missions: [], files: [], activeMissionId: null });
});

describe("useKelyos.proposeGovernedContinuation — lecture seule", () => {
  it("propose sans remoteId → refus local, aucun appel kernel", async () => {
    const outcome = await useKelyos.getState().proposeGovernedContinuation("");
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") expect(outcome.code).toBe("no_remote_id");
    expect(client.getContinuationProposal).not.toHaveBeenCalled();
  });

  it("proposition éligible du kernel retournée TELLE QUE (étapes réutilisées + à rejouer)", async () => {
    (client.getContinuationProposal as ReturnType<typeof vi.fn>).mockResolvedValue(proposalResult(true));
    const outcome = await useKelyos.getState().proposeGovernedContinuation("orch-1");
    expect(client.getContinuationProposal).toHaveBeenCalledWith("orch-1");
    expect(outcome.kind).toBe("accepted");
    if (outcome.kind === "accepted") {
      expect(outcome.proposal.proposal.reusedStepIds).toEqual(["s1"]);
      expect(outcome.proposal.proposal.replaySteps.map((s) => s.id)).toEqual(["s2"]);
    }
  });

  it("409 inéligible côté kernel → rejected avec le code réel, pas de silencing", async () => {
    const GE = (client as unknown as { GovernedError: new (c: string, m: string, s: number) => Error }).GovernedError;
    (client.getContinuationProposal as ReturnType<typeof vi.fn>).mockRejectedValue(
      new GE("conflict", "Reprise refusée (already_succeeded).", 409),
    );
    const outcome = await useKelyos.getState().proposeGovernedContinuation("orch-1");
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") expect(outcome.code).toBe("conflict");
  });
});

describe("useKelyos.acceptGovernedContinuation — acceptation gouvernée + tracking enfant", () => {
  it("enfant accepté → mission enfant créée avec lignée, polling, journal rendu tel quel", async () => {
    seedParentMission();
    (client.acceptContinuation as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: childDto("running"),
      parentMissionId: "orch-1",
      conversationId: CONV,
      reusedStepIds: ["s1"],
      danglingRefs: [],
    });
    (client.getOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: childDto("succeeded", { finishedAt: "2026-10-27T00:01:00Z" }),
    });
    (client.getMissionStepJournal as ReturnType<typeof vi.fn>).mockResolvedValue({
      missionId: "child-9",
      missionState: "succeeded",
      count: 1,
      steps: [{ order: 1, stepId: "s2", tool: "system.info", state: "succeeded", startedAt: null, finishedAt: null, durationMs: 7, error: null }],
    });

    const outcome = await useKelyos.getState().acceptGovernedContinuation("orch-1", {
      s2: { tool: "system.info", args: {} },
    });
    expect(outcome.kind).toBe("accepted");
    expect(client.acceptContinuation).toHaveBeenCalledWith("orch-1", { s2: { tool: "system.info", args: {} } });

    const child = useKelyos.getState().missions[0];
    expect(child.remoteId).toBe("child-9");
    expect(child.parentMissionId).toBe("orch-1");
    expect(child.conversationId).toBe(CONV);
    expect(child.governed).toBe(true);
    expect(child.orchestrated).toBe(true);
    expect(child.status).toBe("done");
    expect(child.result).toContain("Journal d'étapes (1)");
    expect(useKelyos.getState().activeMissionId).toBeNull();
  });

  it("409 idempotence (enfant déjà créé) → rejected rendu SANS mission enfant ni succès simulé", async () => {
    seedParentMission();
    const GE = (client as unknown as { GovernedError: new (c: string, m: string, s: number) => Error }).GovernedError;
    (client.acceptContinuation as ReturnType<typeof vi.fn>).mockRejectedValue(
      new GE("conflict", "Une mission de reprise existe déjà pour ce parent.", 409),
    );
    const outcome = await useKelyos.getState().acceptGovernedContinuation("orch-1");
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") expect(outcome.code).toBe("conflict");
    // Seulement la mission parente en liste — aucun enfant inventé.
    expect(useKelyos.getState().missions).toHaveLength(1);
    expect(useKelyos.getState().missions[0].id).toBe("m-parent");
  });

  it("mission déjà active → double acceptation refusée, aucun appel kernel", async () => {
    seedParentMission();
    useKelyos.setState({ activeMissionId: "m-other" });
    const outcome = await useKelyos.getState().acceptGovernedContinuation("orch-1");
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") expect(outcome.code).toBe("busy");
    expect(client.acceptContinuation).not.toHaveBeenCalled();
  });

  it("enfant `timed_out` (étape uncertain au journal) → rendu honnête failed, jamais un succès", async () => {
    seedParentMission();
    (client.acceptContinuation as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: childDto("timed_out", { error: { code: "timeout", message: "budget" } }),
      parentMissionId: "orch-1",
      conversationId: CONV,
      reusedStepIds: ["s1"],
      danglingRefs: [],
    });
    (client.getMissionStepJournal as ReturnType<typeof vi.fn>).mockResolvedValue({
      missionId: "child-9",
      missionState: "timed_out",
      count: 1,
      steps: [{ order: 1, stepId: "s2", tool: "project.analyze", state: "uncertain", startedAt: null, finishedAt: null, durationMs: null, error: { code: "uncertain_timeout", message: "issue inconnue" } }],
    });

    const outcome = await useKelyos.getState().acceptGovernedContinuation("orch-1");
    expect(outcome.kind).toBe("accepted"); // la création 202 a bien eu lieu
    const child = useKelyos.getState().missions[0];
    expect(child.status).toBe("failed");
    expect(child.result).toContain("incertain");
    expect(child.result).not.toContain("Étapes réussies : 1/1");
    // Terminal dès la réponse : aucun polling nécessaire.
    expect(client.getOrchestratedMission).not.toHaveBeenCalled();
  });
});
