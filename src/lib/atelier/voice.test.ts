import { describe, expect, it, vi } from "vitest";

import type { AuthContext } from "@/lib/kernel/types";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { argsHash } from "@/lib/kernel/approval";
import {
  applyAtelierVoiceProposal,
  atelierList,
  atelierPdf,
  atelierStatus,
  executeAtelierVoiceWrite,
  isAtelierVoiceAction,
} from "./voice";

const auth = {
  tenant: { id: "tenant-1" },
  principal: { id: "principal-1" },
  session: { id: "s1" },
} as unknown as AuthContext;

const PROJECT_ID = "11111111-1111-1111-1111-111111111111";
const projectRow = {
  id: PROJECT_ID,
  tenantId: "tenant-1",
  principalId: "principal-1",
  name: "Salon Coiffure",
  slug: "salon-coiffure",
  brief: {},
  stack: "nextjs-ts-tailwind",
  stage: "plan",
  deliveredAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

// voice.ts importe le store réel : on mocke les fonctions utilisées.
vi.mock("./store", () => ({
  getProjectRow: vi.fn(async () => projectRow),
  getProjectDetail: vi.fn(async () => ({
    project: { ...projectRow, brief: {}, deliveredAt: null, createdAt: "", updatedAt: "" },
    steps: [
      { id: "s1", projectId: PROJECT_ID, key: "specify", state: "done", attempts: 1, artifactRef: "docs/cdc.md", blockedReason: null, startedAt: null, finishedAt: null },
      { id: "s2", projectId: PROJECT_ID, key: "plan", state: "running", attempts: 1, artifactRef: null, blockedReason: null, startedAt: null, finishedAt: null },
      { id: "s3", projectId: PROJECT_ID, key: "tasks", state: "pending", attempts: 0, artifactRef: null, blockedReason: null, startedAt: null, finishedAt: null },
    ],
    docs: [
      { id: "d1", projectId: PROJECT_ID, path: "docs/cdc.md", title: "CDC", body: "", generatedBy: "llm", provenance: {}, version: 1, updatedAt: "" },
      { id: "d2", projectId: PROJECT_ID, path: "docs/planning.md", title: "Planning", body: "", generatedBy: "llm", provenance: {}, version: 1, updatedAt: "" },
    ],
    files: [],
  })),
  listProjects: vi.fn(async () => [
    { ...projectRow, brief: {}, deliveredAt: null, createdAt: "", updatedAt: "", stepsDone: 1, stepsTotal: 6, docsCount: 2, filesCount: 0 },
  ]),
  getDoc: vi.fn(async () => ({
    id: "d1", projectId: PROJECT_ID, path: "docs/cdc.md", title: "Cahier des charges", body: "# CDC", generatedBy: "llm", provenance: {}, version: 3, updatedAt: "",
  })),
  assertDocPath: (p: string) => { if (p.includes("..")) throw new Error("bad path"); },
}));

vi.mock("./pipeline", () => ({
  runStep: vi.fn(async () => ({
    step: { state: "done", blockedReason: null },
    artifactRef: "docs/planning.md",
  })),
}));

vi.mock("./docs", () => ({
  REGENERABLE_DOCS: {
    "docs/cdc.md": { title: "CDC", stage: "specify", generate: vi.fn(async () => ({ path: "docs/cdc.md", title: "CDC", version: 4 })) },
  },
}));

vi.mock("@/lib/voice/memory-store", () => ({ rememberActionFact: vi.fn(async () => undefined) }));

describe("intentions atelier.* — catalogue", () => {
  it("les 6 actions sont déclarées, lectures ≠ écritures", () => {
    for (const id of ["atelier.status", "atelier.list", "atelier.pdf", "atelier.step.run", "atelier.doc.gen", "atelier.deliver"]) {
      expect(isAtelierVoiceAction(id)).toBe(true);
    }
    expect(isAtelierVoiceAction("atelier.hack")).toBe(false);
  });
});

describe("lectures honnêtes (T047)", () => {
  it("atelier.status : étape courante + artefacts + blocages réels", async () => {
    const spoken = await atelierStatus(auth, { project: "coiffure" });
    expect(spoken).toContain("Salon Coiffure");
    expect(spoken).toContain("plan");
    expect(spoken).toContain("docs/cdc.md");
    expect(spoken).toContain("1/3 étapes"); // steps mockées : 3 au total
    expect(spoken).not.toContain("inventé");
  });

  it("atelier.list : compteurs réels", async () => {
    const spoken = await atelierList(auth);
    expect(spoken).toContain("Salon Coiffure");
    expect(spoken).toContain("1/6");
  });

  it("atelier.pdf : doc existant → dispo honnête", async () => {
    const spoken = await atelierPdf(auth, { project: PROJECT_ID, doc: "docs/cdc.md" });
    expect(spoken).toContain("Cahier des charges");
    expect(spoken).toContain("version 3");
    expect(spoken).toContain("Docs");
  });
});

describe("exécution gouvernée (T046)", () => {
  function governedDeps() {
    const approvals = new InMemoryApprovalStore();
    const remember = vi.fn(async () => undefined);
    return { approvals, remember };
  }

  it("step.run via apply : approbation requise, consommée une fois", async () => {
    const { approvals, remember } = governedDeps();
    const params = { project: "coiffure", step: "plan" };
    const intent = "atelier.step.run";
    const hash = argsHash(intent, params);

    // Pending approuvée directement dans le store (décision humaine simulée).
    const approval = await approvals.ensurePendingRequest({
      tenantId: "tenant-1",
      missionId: "m-1",
      correlationId: "c",
      tool: intent,
      argsHash: hash,
      risk: "high",
      requestedBy: "principal-1",
      expiresAt: new Date(Date.now() + 60000),
    });
    await approvals.decide({ id: approval.id, tenantId: "tenant-1", decision: "approve", decidedBy: "p", now: new Date() });

    // Sans approvalId correct → refus.
    await expect(
      applyAtelierVoiceProposal(auth, { missionId: "m-1", approvalId: "bad", intent, params }, { approvalStore: approvals }),
    ).rejects.toMatchObject({ code: "unprocessable" });

    const res = await applyAtelierVoiceProposal(
      auth,
      { missionId: "m-1", approvalId: approval.id, intent, params },
      { approvalStore: approvals, rememberFn: remember },
    );
    expect(res.spoken).toContain("plan");
    expect(res.spoken).toContain("terminée");
    expect(remember).toHaveBeenCalledWith("tenant-1", "principal-1", "atelier.voice.atelier.step.run", expect.any(String));

    // Usage unique : second apply refusé.
    await expect(
      applyAtelierVoiceProposal(auth, { missionId: "m-1", approvalId: approval.id, intent, params }, { approvalStore: approvals }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("params différents → empreinte différente → refus", async () => {
    const { approvals } = governedDeps();
    const intent = "atelier.step.run";
    const approval = await approvals.ensurePendingRequest({
      tenantId: "tenant-1", missionId: "m-2", correlationId: "c", tool: intent,
      argsHash: argsHash(intent, { project: "coiffure", step: "plan" }),
      risk: "high", requestedBy: "p", expiresAt: new Date(Date.now() + 60000),
    });
    await approvals.decide({ id: approval.id, tenantId: "tenant-1", decision: "approve", decidedBy: "p", now: new Date() });
    await expect(
      applyAtelierVoiceProposal(
        auth,
        { missionId: "m-2", approvalId: approval.id, intent, params: { project: "coiffure", step: "tasks" } },
        { approvalStore: approvals },
      ),
    ).rejects.toMatchObject({ code: "unprocessable" });
  });

  it("une lecture ne passe jamais par apply", async () => {
    await expect(
      applyAtelierVoiceProposal(
        auth,
        { missionId: "m", approvalId: "a", intent: "atelier.status", params: {} },
        { approvalStore: new InMemoryApprovalStore() },
      ),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("executeAtelierVoiceWrite : step inconnu → invalid_input", async () => {
    await expect(
      executeAtelierVoiceWrite(auth, "atelier.step.run", { project: "coiffure", step: "hack" }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });
});
