/**
 * LOT 22 — Tests SIMULÉS de l'action de store `runGovernedCode` (`vi.mock` du
 * client cockpit). Prouvent la DISCIPLINE de la voie gouvernée : appel du contrat
 * attendu (`code.execute` via createGovernedMission → executeGovernedMission →
 * RELECTURE readGovernedMission), refus des actions non autorisées, gestion des
 * erreurs backend, ABSENCE DE SUCCÈS FICTIF (un `ok:false` ou une mission `failed`
 * n'est jamais rendu comme un succès), et gardes locaux (vide/occupé).
 * La preuve RÉELLE (serveur + Neon) relève d'un parcours e2e, non de ce lot.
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

const MID = "m-1";
const CORR = "11111111-2222-3333-4444-555555555555";

function createdMission() {
  return {
    id: MID,
    correlationId: CORR,
    request: "code",
    state: "queued",
    result: null,
    error: null,
    createdAt: "2026-10-27T00:00:00Z",
    startedAt: null,
    finishedAt: null,
  };
}

function completedMission(outputResult: Record<string, unknown>) {
  return {
    ...createdMission(),
    state: "completed",
    startedAt: "2026-10-27T00:00:01Z",
    finishedAt: "2026-10-27T00:00:02Z",
    result: { audit: { tool: "code.execute", real: true, readOnly: true, durationMs: 12, correlationId: CORR }, output: outputResult },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  (client.createGovernedMission as ReturnType<typeof vi.fn>).mockResolvedValue({ mission: createdMission() });
  (client.executeGovernedMission as ReturnType<typeof vi.fn>).mockResolvedValue({ mission: createdMission(), outcome: "completed" });
  useKelyos.setState({ missions: [], files: [], activeMissionId: null });
});

describe("runGovernedCode — appel du contrat gouverné attendu", () => {
  it("JS valide → session+mission+code.execute puis RELECTURE, succès réel renvoyé", async () => {
    (client.readGovernedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: completedMission({ tool: "code.execute", real: true, ok: true, output: "hello", result: 42, durationMs: 12, language: "javascript" }),
    });

    const outcome = await useKelyos.getState().runGovernedCode("console.log('hello'); return 42;");

    expect(client.ensureExecutionSession).toHaveBeenCalled();
    expect(client.createGovernedMission).toHaveBeenCalled();
    expect(client.executeGovernedMission).toHaveBeenCalledWith(
      MID,
      "code.execute",
      { code: "console.log('hello'); return 42;", language: "javascript" },
    );
    // Relure persistée OBLIGATOIRE avant tout verdict de succès.
    expect(client.readGovernedMission).toHaveBeenCalledWith(MID);
    expect(outcome.status).toBe("success");
    if (outcome.status === "success") {
      expect(outcome.output).toBe("hello");
      expect(outcome.returned).toBe("42");
      expect(outcome.missionId).toBe(MID);
    }
  });

  it("ok:false du tool (code a levé) → runtime-error, JAMAIS rendu comme succès", async () => {
    (client.readGovernedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: completedMission({ tool: "code.execute", real: true, ok: false, output: "", error: "ReferenceError: x is not defined", durationMs: 3, language: "javascript" }),
    });

    const outcome = await useKelyos.getState().runGovernedCode("x");
    expect(outcome.status).toBe("runtime-error");
    if (outcome.status === "runtime-error") expect(outcome.error).toContain("ReferenceError");
    expect(outcome.status).not.toBe("success");
  });
});

describe("runGovernedCode — refus & erreurs backend (pas de succès fictif)", () => {
  it("unauthorized (401) → rejected avec le code réel, aucun succès", async () => {
    const GE = (client as unknown as { GovernedError: new (c: string, m: string, s: number) => Error }).GovernedError;
    (client.executeGovernedMission as ReturnType<typeof vi.fn>).mockRejectedValue(new GE("unauthorized", "Session expirée.", 401));

    const outcome = await useKelyos.getState().runGovernedCode("return 1;");
    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") expect(outcome.code).toBe("unauthorized");
    expect(client.readGovernedMission).not.toHaveBeenCalled();
  });

  it("mission `failed` persistée (moteur bloqué/scope) → rejected, pas de succès", async () => {
    (client.readGovernedMission as ReturnType<typeof vi.fn>).mockResolvedValue({
      mission: { ...createdMission(), state: "failed", error: { code: "forbidden", message: "Scope manquant." } },
    });

    const outcome = await useKelyos.getState().runGovernedCode("return 1;");
    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") expect(outcome.code).toBe("forbidden");
  });
});

describe("runGovernedCode — gardes locaux (aucun appel kernel inutile)", () => {
  it("code vide → rejected 'empty', aucun appel", async () => {
    const outcome = await useKelyos.getState().runGovernedCode("   ");
    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") expect(outcome.code).toBe("empty");
    expect(client.executeGovernedMission).not.toHaveBeenCalled();
  });

  it("mission déjà active → rejected 'busy', aucun appel kernel", async () => {
    useKelyos.setState({ activeMissionId: "other" });
    const outcome = await useKelyos.getState().runGovernedCode("return 1;");
    expect(outcome.status).toBe("rejected");
    if (outcome.status === "rejected") expect(outcome.code).toBe("busy");
    expect(client.createGovernedMission).not.toHaveBeenCalled();
    expect(client.executeGovernedMission).not.toHaveBeenCalled();
  });
});
