/**
 * Feature 003 (LOT 18) T005 — Test de l'action de store `runGovernedOrchestrated`.
 * `vi.mock` du client cockpit : Prouve que l'action (a) appelle le VRAI chemin gouverné
 * dans l'ordre, (b) rend un résultat issu du JOURNAL RÉEL relu du kernel, (c) ne présente
 * JAMAIS une étape `uncertain` comme un succès, (d) en cas d'échec `GovernedError`, affiche
 * l'échec réel sans rien simuler.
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

function dto(state: string, over: Partial<Record<string, unknown>> = {}) {
  return {
    id: "orch-1",
    tenantId: "t-1",
    principalId: "p-1",
    correlationId: "corr-1",
    goal: "Générer le rapport mensuel",
    state,
    declaration: { steps: [{ id: "s1" }, { id: "s2" }] },
    report: null,
    error: null,
    idempotencyKey: null,
    contractVersion: 1,
    parentMissionId: null,
    conversationId: null,
    createdAt: "2026-10-26T00:00:00Z",
    startedAt: null,
    finishedAt: null,
    updatedAt: "2026-10-26T00:00:00Z",
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useKelyos.setState({ missions: [], files: [], activeMissionId: null });
});

describe("useKelyos.runGovernedOrchestrated — pilotage réel du noyau gouverné", () => {
  it("(a)+(b) orchestre et rend le JOURNAL RÉEL ; mission réussie → done", async () => {
    (client.submitOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: dto("running"),
    });
    (client.getOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: dto("succeeded"),
    });
    (client.getMissionStepJournal as ReturnType<typeof vi.fn>).mockResolvedValue({
      missionId: "orch-1",
      missionState: "succeeded",
      count: 2,
      steps: [
        { order: 1, stepId: "s1", tool: "system.info", state: "succeeded", startedAt: null, finishedAt: null, durationMs: 12, error: null },
        { order: 2, stepId: "s2", tool: "system.info", state: "succeeded", startedAt: null, finishedAt: null, durationMs: 9, error: null },
      ],
    });

    await useKelyos.getState().runGovernedOrchestrated("Générer le rapport mensuel");

    expect(client.ensureExecutionSession).toHaveBeenCalledTimes(1);
    expect(client.submitOrchestratedMission).toHaveBeenCalledTimes(1);
    expect(client.getOrchestratedMission).toHaveBeenCalled();
    expect(client.getMissionStepJournal).toHaveBeenCalledWith("orch-1");

    const m = useKelyos.getState().missions[0];
    expect(m.governed).toBe(true);
    expect(m.status).toBe("done");
    expect(m.remoteId).toBe("orch-1");
    expect(m.result).toContain("Journal d'étapes (2)");
    expect(m.result).toContain("Étapes réussies : 2/2");
  });

  it("(c) étape uncertain → rendue incertaine, statut failed, JAMAIS de succès fabriqué", async () => {
    (client.submitOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: dto("running"),
    });
    (client.getOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: dto("timed_out", { error: { code: "timeout", message: "budget" } }),
    });
    (client.getMissionStepJournal as ReturnType<typeof vi.fn>).mockResolvedValue({
      missionId: "orch-1",
      missionState: "timed_out",
      count: 2,
      steps: [
        { order: 1, stepId: "s1", tool: "system.info", state: "succeeded", startedAt: null, finishedAt: null, durationMs: 5, error: null },
        { order: 2, stepId: "s2", tool: "system.info", state: "uncertain", startedAt: null, finishedAt: null, durationMs: null, error: { code: "uncertain_timeout", message: "issue inconnue" } },
      ],
    });

    await useKelyos.getState().runGovernedOrchestrated("Générer le rapport");

    const m = useKelyos.getState().missions[0];
    expect(m.status).toBe("failed");
    expect(m.result).toContain("incertain");
    // L'étape incertaine n'est PAS comptée comme succès : 1/2 seulement.
    expect(m.result).toContain("Étapes réussies : 1/2");
    expect(m.result).not.toContain("Étapes réussies : 2/2");
    expect(m.result).toContain("incertaines : 1");
  });

  it("(d) échec gouverné → statut failed avec code réel, aucune sortie simulée", async () => {
    const GE = (client as unknown as { GovernedError: new (c: string, m: string, s: number) => Error }).GovernedError;
    (client.submitOrchestratedMission as ReturnType<typeof vi.fn>).mockRejectedValue(
      new GE("unauthorized", "Session expirée", 401),
    );

    await useKelyos.getState().runGovernedOrchestrated("Générer le rapport");

    const m = useKelyos.getState().missions[0];
    expect(m.status).toBe("failed");
    expect(m.result).toContain("échec réel");
    expect(m.result).toContain("`unauthorized`");
    expect(m.result).toContain("Aucune sortie simulée");
    expect(client.getOrchestratedMission).not.toHaveBeenCalled();
  });

  it("cancelGovernedOrchestrated délègue au client réel", async () => {
    (client.cancelOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      cancelled: true, confirmed: true, missionId: "orch-1", state: "cancelled",
    });
    await useKelyos.getState().cancelGovernedOrchestrated("orch-1");
    expect(client.cancelOrchestratedMission).toHaveBeenCalledWith("orch-1");
  });

  it("(LOT 19) cancel accepté → retourne l'issue réelle du kernel", async () => {
    (client.cancelOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      cancelled: false, confirmed: false, missionId: "orch-1", state: "cancel_requested",
    });
    const outcome = await useKelyos.getState().cancelGovernedOrchestrated("orch-1");
    expect(outcome.kind).toBe("accepted");
    if (outcome.kind === "accepted") expect(outcome.state).toBe("cancel_requested");
  });

  it("(LOT 19) cancel refusé (409 terminal) → rejected avec le code réel, jamais accepté", async () => {
    const GE = (client as unknown as { GovernedError: new (c: string, m: string, s: number) => Error }).GovernedError;
    (client.cancelOrchestratedMission as ReturnType<typeof vi.fn>).mockRejectedValue(
      new GE("conflict", "Mission déjà dans un état terminal.", 409),
    );
    const outcome = await useKelyos.getState().cancelGovernedOrchestrated("orch-9");
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") expect(outcome.code).toBe("conflict");
  });

  it("(LOT 19) mission locale terminale → annulation refusée SANS appel kernel", async () => {
    useKelyos.setState({
      missions: [
        {
          id: "m-1", remoteId: "orch-1", title: "t", prompt: "t",
          status: "done", createdAt: 0, result: "", engine: "real",
          governed: true, orchestrated: true, subtasks: [],
        },
      ],
    });
    const outcome = await useKelyos.getState().cancelGovernedOrchestrated("orch-1");
    expect(outcome.kind).toBe("rejected");
    if (outcome.kind === "rejected") expect(outcome.code).toBe("already_terminal");
    expect(client.cancelOrchestratedMission).not.toHaveBeenCalled();
  });

  it("(LOT 19) double soumission → une seule mission créée, un seul submit kernel", async () => {
    (client.submitOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: dto("succeeded"),
    });
    (client.getMissionStepJournal as ReturnType<typeof vi.fn>).mockResolvedValue({
      missionId: "orch-1", missionState: "succeeded", count: 0, steps: [],
    });
    const p1 = useKelyos.getState().runGovernedOrchestrated("Première");
    const p2 = useKelyos.getState().runGovernedOrchestrated("Seconde (doit être ignorée)");
    await Promise.all([p1, p2]);
    expect(client.submitOrchestratedMission).toHaveBeenCalledTimes(1);
    expect(useKelyos.getState().missions).toHaveLength(1);
    expect(useKelyos.getState().missions[0].prompt).toBe("Première");
  });

  it("(LOT 19) la mission pilotée est marquée orchestrated (UI annulable)", async () => {
    (client.submitOrchestratedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: dto("succeeded"),
    });
    (client.getMissionStepJournal as ReturnType<typeof vi.fn>).mockResolvedValue({
      missionId: "orch-1", missionState: "succeeded", count: 0, steps: [],
    });
    await useKelyos.getState().runGovernedOrchestrated("Vérif flag");
    const m = useKelyos.getState().missions[0];
    expect(m.orchestrated).toBe(true);
    expect(m.governed).toBe(true);
    expect(m.remoteId).toBe("orch-1");
  });
});
