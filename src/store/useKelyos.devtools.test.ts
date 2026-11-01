/**
 * Feature 020 (P055) — T020/T022 : discipline de la voie gouvernée **générique** du store.
 *
 * `vi.mock` du client cockpit ET du client d'approbation : ces tests prouvent la
 * CONDUITE (quel contrat est appelé, dans quel ordre, avec quoi), pas l'exécution réelle
 * — la preuve sur Neon relève de `scripts/verify-devtools-live.ts` (T025).
 *
 * Invariants vérifiés ici, un par un :
 *  - relecture **avec journal** (`readGovernedMission(id, true)`) avant tout verdict ;
 *  - aucun succès affirmé sans verdict relu du persisté (module pur `verdict.ts`) ;
 *  - `awaiting_approval` = attente de décision humaine + demande exposée, JAMAIS un refus
 *    ni un succès (défaut mesuré T005) ;
 *  - la décision humaine **ne relance rien** : `resumed:false` et zéro exécution supplémentaire ;
 *  - echec de transport = refus typé avec le message serveur TEL QUEL (FR-017) ;
 *  - garde anti double-soumission : aucun appel kernel quand une mission est déjà active ;
 *  - relance (`missionId` fourni) : pas de seconde mission créée.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    getDemoAtelier: vi.fn(),
    submitOrchestratedMission: vi.fn(),
    getOrchestratedMission: vi.fn(),
    getMissionStepJournal: vi.fn(),
    cancelOrchestratedMission: vi.fn(),
    getContinuationProposal: vi.fn(),
    acceptContinuation: vi.fn(),
  };
});

vi.mock("@/lib/approvalClient", () => {
  class ApprovalError extends Error {
    code: string;
    status: number;
    correlationId?: string;
    constructor(code: string, message: string, status: number, correlationId?: string) {
      super(message);
      this.name = "ApprovalError";
      this.code = code;
      this.status = status;
      this.correlationId = correlationId;
    }
  }
  return {
    ApprovalError,
    listMissionApprovals: vi.fn(),
    decideApproval: vi.fn(),
  };
});

import { useKelyos } from "./useKelyos";
import * as client from "@/lib/cockpitClient";
import * as approvals from "@/lib/approvalClient";

const MID = "msn-1";
const CORR = "11111111-2222-3333-4444-555555555555";
const AT = "2026-10-29T10:00:00.000Z";

type MissionPatch = Partial<{
  state: string;
  result: unknown;
  error: { code: string; message: string } | null;
  startedAt: string | null;
  finishedAt: string | null;
}>;

function mission(patch: MissionPatch = {}) {
  return {
    id: MID,
    correlationId: CORR,
    request: "js console.log(1)",
    state: "queued",
    result: null,
    error: null,
    createdAt: AT,
    startedAt: null,
    finishedAt: null,
    ...patch,
  };
}

const events = [
  { id: "e1", missionId: MID, type: "created", fromState: null, toState: "queued", at: AT },
  { id: "e2", missionId: MID, type: "started", fromState: "queued", toState: "running", at: AT },
];

const approvalPending = {
  id: "apv-1",
  missionId: MID,
  tool: "file.write",
  risk: "high",
  status: "pending",
  requestedAt: AT,
  decidedAt: null,
  expiresAt: "2026-10-29T10:30:00.000Z",
};

function fn(mock: unknown) {
  return mock as ReturnType<typeof vi.fn>;
}

beforeEach(() => {
  vi.clearAllMocks();
  fn(client.createGovernedMission).mockResolvedValue({ mission: mission() });
  fn(client.readGovernedMission).mockResolvedValue({ mission: mission({ state: "completed" }), events });
  // 039 D-FK-12 — atelier de démo provisionné par défaut : les capacités FR-007 s'y ancrent.
  fn(client.getDemoAtelier).mockResolvedValue({ projectId: "atelier-demo", workspaceState: "provisioned" });
  useKelyos.setState({ missions: [], files: [], activeMissionId: null });
});

describe("runGovernedTool — contrat gouverné appelé dans le bon ordre", () => {
  it("outil réel → session, mission, execute, PUIS relecture avec journal, verdict relu", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission({ state: "completed" }), outcome: "completed" });
    fn(client.readGovernedMission).mockResolvedValue({
      mission: mission({
        state: "completed",
        startedAt: AT,
        finishedAt: "2026-10-29T10:00:01.000Z",
        result: {
          audit: { tool: "code.execute", risk: "medium", readOnly: true, real: true, durationMs: 12, correlationId: CORR },
          output: { tool: "code.execute", real: true, ok: true, output: "1", result: undefined, durationMs: 12 },
        },
      }),
      events,
    });

    const res = await useKelyos.getState().runGovernedTool({
      tool: "code.execute",
      args: { code: "console.log(1)", language: "javascript" },
      label: "js console.log(1)",
    });

    expect(client.ensureExecutionSession).toHaveBeenCalledTimes(1);
    // 039 D-FK-12 — `code.execute` est une capacité FR-007 : la mission de démo s'ancre
    // EXPLICITEMENT à l'atelier provisionné (3ᵉ argument = projectId de l'atelier).
    expect(client.createGovernedMission).toHaveBeenCalledWith("js console.log(1)", expect.any(String), "atelier-demo");
    expect(client.executeGovernedMission).toHaveBeenCalledWith(MID, "code.execute", {
      code: "console.log(1)",
      language: "javascript",
    });
    // Relecture PERSISTÉE, journal demandé (`history=1`) — pas de verdict sur la réponse réseau seule.
    expect(client.readGovernedMission).toHaveBeenCalledWith(MID, true);
    expect(res.verdict?.kind).toBe("success");
    expect(res.verdict?.lines.join(" ")).toContain("1");
    expect(res.verdict?.missionId).toBe(MID);
    expect(res.verdict?.durationMs).toBe(12);
    expect(res.journal[0]).toBe(`journal · mission ${MID}`);
    expect(res.journal.join(" ")).toContain("exécution démarrée");
    expect(res.error).toBeNull();
    expect(res.pending).toBeNull();
  });

  it("outil de constat sans champ `ok` (system.info) → succès sur identité relue, pas par défaut", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission(), outcome: "completed" });
    fn(client.readGovernedMission).mockResolvedValue({
      mission: mission({
        state: "completed",
        result: { audit: { tool: "system.info", real: true }, output: { tool: "system.info", real: true, platform: "win32", cpus: 8 } },
      }),
      events,
    });

    const res = await useKelyos.getState().runGovernedTool({ tool: "system.info", args: {}, label: "inspect" });
    expect(res.verdict?.kind).toBe("success");
    expect(res.verdict?.title).toContain("Exécution réelle (system.info)");
    expect(res.verdict?.lines.join(" ")).toContain("win32");
  });

  it("`completed` sans résultat reconnaissable → `incomplete`, jamais `success`", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission(), outcome: "completed" });
    fn(client.readGovernedMission).mockResolvedValue({ mission: mission({ state: "completed", result: null }), events });

    const res = await useKelyos.getState().runGovernedTool({ tool: "test.run", args: {}, label: "test" });
    expect(res.verdict?.kind).toBe("incomplete");
    expect(res.verdict?.lines.join(" ")).toContain("Aucun succès");
  });
});

describe("runGovernedTool — ancre atelier de la capacité FR-007 (039 D-FK-12)", () => {
  it("capacité SANS atelier provisionné → mission créée SANS projectId (la route refusera, 0 octet)", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission(), outcome: "completed" });
    fn(client.getDemoAtelier).mockResolvedValue({ projectId: "atelier-demo", workspaceState: "missing" });

    await useKelyos.getState().runGovernedTool({
      tool: "file.write",
      args: { subpath: "notes/a.txt", content: "x", createOnly: true },
      label: "write",
    });
    // Atelier non `provisioned` → `null` passé : le client ne devine JAMAIS une racine.
    expect(client.createGovernedMission).toHaveBeenCalledWith("write", expect.any(String), null);
  });

  it("lecture hors capacité (system.info) → l'atelier n'est PAS résolu (exemption dépôt T006)", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission(), outcome: "completed" });
    fn(client.readGovernedMission).mockResolvedValue({
      mission: mission({ state: "completed", result: { audit: { tool: "system.info", real: true }, output: { tool: "system.info", real: true, platform: "win32", cpus: 8 } } }),
      events,
    });

    await useKelyos.getState().runGovernedTool({ tool: "system.info", args: {}, label: "inspect" });
    expect(client.getDemoAtelier).not.toHaveBeenCalled();
    expect(client.createGovernedMission).toHaveBeenCalledWith("inspect", expect.any(String), null);
  });

  it("échec de lecture de l'atelier → `null`, jamais une lève qui interromprait la voie gouvernée", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission(), outcome: "completed" });
    fn(client.getDemoAtelier).mockRejectedValue(new Error("transport"));

    await useKelyos.getState().runGovernedTool({ tool: "code.execute", args: { code: "1" }, label: "js" });
    expect(client.createGovernedMission).toHaveBeenCalledWith("js", expect.any(String), null);
  });
});

describe("runGovernedTool — écriture à risque et décision humaine", () => {
  it("`awaiting_approval` → verdict `awaiting-decision`, demande exposée, ZÉRO octet écrit affirmé", async () => {
    const execApproval = {
      id: approvalPending.id,
      tool: "file.write",
      risk: "high",
      status: "pending",
      requestedAt: AT,
      expiresAt: approvalPending.expiresAt,
    };
    fn(client.executeGovernedMission).mockResolvedValue({
      mission: mission({ state: "awaiting_approval" }),
      outcome: "awaiting_approval",
      approvalRequired: true,
      approval: execApproval,
    });
    fn(client.readGovernedMission).mockResolvedValue({
      mission: mission({ state: "awaiting_approval" }),
      events: [...events, { id: "e3", missionId: MID, type: "approval_required", fromState: "running", toState: "awaiting_approval", at: AT }],
    });

    const res = await useKelyos.getState().runGovernedTool({
      tool: "file.write",
      args: { subpath: "notes/a.txt", content: "x", createOnly: true },
      label: 'write notes/a.txt "x"',
    });

    expect(res.verdict?.kind).toBe("awaiting-decision");
    expect(res.verdict?.title).toContain("aucun octet écrit");
    expect(res.verdict?.lines.join(" ")).toContain("n'a PAS été appelé");
    expect(res.pending).toEqual(execApproval);
    expect(res.journal.join(" ")).toContain("en attente de ta décision");
    // Le store n'a PAS décidé ni relancé à la place de l'humain.
    expect(approvals.decideApproval).not.toHaveBeenCalled();
  });

  it("journal portant `approval_required` sans vue `/execute` → la demande relue est exposée", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({ mission: mission({ state: "awaiting_approval" }), outcome: "awaiting_approval" });
    fn(client.readGovernedMission).mockResolvedValue({
      mission: mission({ state: "awaiting_approval" }),
      events: [...events, { id: "e3", missionId: MID, type: "approval_required", fromState: "running", toState: "awaiting_approval", at: AT }],
    });
    fn(approvals.listMissionApprovals).mockResolvedValue([approvalPending]);

    const res = await useKelyos.getState().runGovernedTool({ tool: "file.write", args: {}, label: "write" });
    expect(res.pending).toEqual(approvalPending);
    expect(approvals.listMissionApprovals).toHaveBeenCalledWith(MID);
  });

  it("décision humaine → `resumed:false` et AUCUNE relance automatique", async () => {
    fn(approvals.decideApproval).mockResolvedValue({ approval: { ...approvalPending, status: "approved", decidedAt: AT }, resumed: false });

    const res = await useKelyos.getState().decideGovernedApproval(MID, approvalPending.id, "approve");
    expect(res).toEqual({
      kind: "decided",
      approval: { ...approvalPending, status: "approved", decidedAt: AT },
      resumed: false,
    });
    expect(client.executeGovernedMission).not.toHaveBeenCalled();
    expect(approvals.decideApproval).toHaveBeenCalledWith(MID, approvalPending.id, "approve");
  });

  it("refus du runtime sur la décision → message serveur TEL QUEL (FR-017)", async () => {
    const AE = (approvals as unknown as { ApprovalError: new (c: string, m: string, s: number) => Error }).ApprovalError;
    fn(approvals.decideApproval).mockRejectedValue(new AE("forbidden", "Origine non reconnue — décision refusée.", 403));

    const res = await useKelyos.getState().decideGovernedApproval(MID, approvalPending.id, "deny");
    expect(res.kind).toBe("rejected");
    if (res.kind === "rejected") {
      expect(res.code).toBe("forbidden");
      expect(res.message).toBe("Origine non reconnue — décision refusée.");
    }
  });

  it("liste illisible → refus typé, JAMAIS une liste vide qui ferait croire à « rien à décider »", async () => {
    const AE = (approvals as unknown as { ApprovalError: new (c: string, m: string, s: number) => Error }).ApprovalError;
    fn(approvals.listMissionApprovals).mockRejectedValue(new AE("unauthorized", "Session expirée.", 401));

    const res = await useKelyos.getState().listGovernedApprovals(MID);
    expect(res.kind).toBe("rejected");
    if (res.kind === "rejected") expect(res.code).toBe("unauthorized");
  });

  it("relance après approbation : mission RÉUTILISÉE, aucune seconde mission", async () => {
    fn(client.executeGovernedMission).mockResolvedValue({
      mission: mission({ state: "completed", result: { audit: { tool: "file.write" }, output: { tool: "file.write", ok: true, real: true, subpath: "notes/a.txt", bytesWritten: 1 } } }),
      outcome: "completed",
    });
    fn(client.readGovernedMission).mockResolvedValue({
      mission: mission({ state: "completed", result: { audit: { tool: "file.write" }, output: { tool: "file.write", ok: true, real: true, subpath: "notes/a.txt", bytesWritten: 1 } } }),
      events,
    });

    const res = await useKelyos.getState().runGovernedTool({
      missionId: MID,
      tool: "file.write",
      args: { subpath: "notes/a.txt", content: "x", createOnly: true },
      label: "write",
    });

    // Relance d'une mission DÉJÀ créée : la porte de session n'est pas redémandée
    // (c'est le `/execute` qui re-vérifie l'identité et les portées côté serveur).
    expect(client.ensureExecutionSession).not.toHaveBeenCalled();
    expect(client.createGovernedMission).not.toHaveBeenCalled();
    expect(client.executeGovernedMission).toHaveBeenCalledWith(MID, "file.write", expect.anything());
    expect(res.verdict?.kind).toBe("success");
    expect(res.verdict?.lines.join(" ")).toContain("notes/a.txt");
  });
});

describe("runGovernedTool — gardes locaux et échecs de transport", () => {
  it("mission déjà active → refus `busy`, aucun appel kernel", async () => {
    useKelyos.setState({ activeMissionId: "autre" });
    const res = await useKelyos.getState().runGovernedTool({ tool: "code.execute", args: {}, label: "js" });
    expect(res.error).toEqual({ code: "busy", message: "Une mission est déjà en cours." });
    expect(res.verdict).toBeNull();
    expect(client.createGovernedMission).not.toHaveBeenCalled();
    expect(client.executeGovernedMission).not.toHaveBeenCalled();
  });

  it("401 du runtime → verdict nul, code et message conservés, aucun succès", async () => {
    const GE = (client as unknown as { GovernedError: new (c: string, m: string, s: number) => Error }).GovernedError;
    fn(client.executeGovernedMission).mockRejectedValue(new GE("unauthorized", "Session expirée.", 401));

    const res = await useKelyos.getState().runGovernedTool({ tool: "system.info", args: {}, label: "inspect" });
    expect(res.verdict).toBeNull();
    expect(res.error).toEqual({ code: "unauthorized", message: "Session expirée." });
    expect(client.readGovernedMission).not.toHaveBeenCalled();
  });

  it("erreur inattendue → `internal`, jamais un résultat simulé", async () => {
    fn(client.executeGovernedMission).mockRejectedValue(new TypeError("boom"));
    const res = await useKelyos.getState().runGovernedTool({ tool: "system.info", args: {}, label: "inspect" });
    expect(res.error?.code).toBe("internal");
    expect(res.journal).toEqual([]);
  });
});
