/**
 * specs/069 T012/T019 — `runStep` : gardes d'ordre, transition atomique, et
 * honnêteté des états (jamais de `done` sans artefact, jamais de `running`
 * qui ne sait pas finir). Le dépôt et les générateurs sont MOCKÉS : ce qui
 * est verrouillé ici est l'orchestration, pas le SQL ni le LLM (prouvés live).
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const store = vi.hoisted(() => ({
  getProjectRow: vi.fn(),
  getStep: vi.fn(),
  transitionStep: vi.fn(),
  setProjectStage: vi.fn(),
}));
const docs = vi.hoisted(() => ({
  generateCdc: vi.fn(),
  generatePlanning: vi.fn(),
  generateArchitecture: vi.fn(),
  generateTasksDoc: vi.fn(),
  generateVerificationReport: vi.fn(),
}));
const memory = vi.hoisted(() => ({ rememberActionFact: vi.fn(async () => undefined) }));

vi.mock("@/lib/atelier/store", () => store);
vi.mock("@/lib/atelier/docs", () => docs);
vi.mock("@/lib/voice/memory-store", () => memory);

import { runStep } from "./pipeline";
import { KernelError } from "@/lib/kernel/errors";

const TENANT = "00000000-0000-4000-8000-00000000000a";
const PRINCIPAL = "33333333-3333-4333-8333-333333333333";
const PROJECT = "44444444-4444-4444-8444-444444444444";

const projectRow = {
  id: PROJECT,
  tenantId: TENANT,
  principalId: PRINCIPAL,
  name: "Site vitrine",
  slug: "site-vitrine",
  brief: {
    idea: "Un site vitrine pour un salon de coiffure.",
    domain: "Coiffure",
    style: "Épuré",
    colors: "Noir, or",
    goal: "Prendre des rendez-vous en ligne.",
    constraints: "",
  },
  stack: "nextjs-ts-tailwind",
  stage: "brief",
};

function stepView(key: string, state: string) {
  return { id: `s-${key}`, projectId: PROJECT, key, state, attempts: 0, artifactRef: null, blockedReason: null, startedAt: null, finishedAt: null };
}

/** Fait croire que toutes les étapes AVANT `upTo` sont `done`. */
function prevStepsDone(...keys: string[]) {
  const done = new Set(keys);
  store.getStep.mockImplementation(async (_t, _p, _pr, key: string) =>
    done.has(key) ? stepView(key, "done") : null,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  store.getProjectRow.mockResolvedValue(projectRow);
  store.getStep.mockResolvedValue(null);
  store.transitionStep.mockImplementation(async (_t, _p, _pr, key, _from, patch) =>
    stepView(key as string, patch.state as string),
  );
  store.setProjectStage.mockResolvedValue(undefined);
  docs.generateCdc.mockResolvedValue({ path: "docs/cdc.md", title: "Cahier des charges", version: 1, body: "# CDC" });
  docs.generatePlanning.mockResolvedValue({ path: "docs/planning.md", title: "Planning", version: 1 });
  docs.generateArchitecture.mockResolvedValue({ path: "docs/architecture.md", title: "Architecture", version: 1 });
  docs.generateTasksDoc.mockResolvedValue({ path: "docs/tasks.md", title: "Tâches", version: 1 });
  docs.generateVerificationReport.mockResolvedValue({ path: "docs/verification.md", title: "Vérification", version: 1 });
});

describe("runStep — gardes", () => {
  it("refuse une clé inconnue en 400 avant tout accès", async () => {
    await expect(runStep(TENANT, PRINCIPAL, PROJECT, "hack")).rejects.toMatchObject({ code: "invalid_input" });
    expect(store.getProjectRow).not.toHaveBeenCalled();
  });

  it("toutes les étapes canoniques ont un générateur (deliver inclus, US5)", async () => {
    // Le garde 422 `no_generator` reste dans runStep mais n'est plus
    // atteignable : les 6 clés sont dispatchées. On le prouve en passant
    // un handler factice pour `deliver` — la transition a lieu.
    prevStepsDone("specify", "plan", "tasks", "generate", "verify");
    const fakePrep = vi.fn(async () => "bundle:3 entrées");
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "deliver", { prepareDeliverable: fakePrep });
    expect(res.step.state).toBe("done");
    expect(res.artifactRef).toBe("bundle:3 entrées");
    expect(fakePrep).toHaveBeenCalledTimes(1);
    expect(store.setProjectStage).toHaveBeenCalledWith(TENANT, PRINCIPAL, PROJECT, "delivered");
  });

  it("refuse plan tant que specify n'est pas done (ordre strict, 409)", async () => {
    store.getStep.mockImplementation(async (_t, _p, _pr, key: string) =>
      key === "specify" ? stepView("specify", "pending") : null,
    );
    await expect(runStep(TENANT, PRINCIPAL, PROJECT, "plan")).rejects.toMatchObject({ code: "conflict" });
    expect(store.transitionStep).not.toHaveBeenCalled();
  });

  it("404 propagé du dépôt sur projet cross-tenant", async () => {
    store.getProjectRow.mockRejectedValue(KernelError.notFound("Projet introuvable."));
    await expect(runStep(TENANT, PRINCIPAL, PROJECT, "specify")).rejects.toMatchObject({ code: "not_found" });
    expect(store.transitionStep).not.toHaveBeenCalled();
  });
});

describe("runStep — specify (US1)", () => {
  it("transition pending→running puis running→done, artefact + stage + mémoire", async () => {
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "specify");
    expect(res.step.state).toBe("done");
    expect(res.artifactRef).toBe("docs/cdc.md");

    // Ordre des transitions : running D'ABORD, done ENSUITE.
    const calls = store.transitionStep.mock.calls;
    expect(calls[0][4]).toEqual(["pending", "blocked", "failed"]);
    expect(calls[0][5].state).toBe("running");
    expect(calls[1][4]).toEqual(["running"]);
    expect(calls[1][5].state).toBe("done");
    expect(calls[1][5].artifactRef).toBe("docs/cdc.md");

    expect(store.setProjectStage).toHaveBeenCalledWith(TENANT, PRINCIPAL, PROJECT, "plan");
    expect(memory.rememberActionFact).toHaveBeenCalled();
    expect(docs.generateCdc).toHaveBeenCalledTimes(1);
  });

  it("échec de génération → failed avec blocked_reason borné, jamais de done", async () => {
    docs.generateCdc.mockRejectedValue(new Error("ollama injoignable"));
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "specify");
    expect(res.step.state).toBe("failed");
    const failCall = store.transitionStep.mock.calls.at(-1);
    expect(failCall?.[4]).toEqual(["running"]);
    expect(failCall?.[5].state).toBe("failed");
    expect(String(failCall?.[5].blockedReason)).toContain("generation_failed");
    expect(store.setProjectStage).not.toHaveBeenCalled();
    expect(memory.rememberActionFact).not.toHaveBeenCalled();
  });

  it("rejoue une étape failed : fromStates inclut failed (retry manuel borné)", async () => {
    await runStep(TENANT, PRINCIPAL, PROJECT, "specify");
    expect(store.transitionStep.mock.calls[0][4]).toContain("failed");
  });
});

describe("runStep — plan/tasks/verify (US2)", () => {
  it("plan produit planning+architecture et passe stage à tasks", async () => {
    prevStepsDone("specify");
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "plan");
    expect(res.step.state).toBe("done");
    expect(res.artifactRef).toBe("docs/planning.md,docs/architecture.md");
    expect(docs.generatePlanning).toHaveBeenCalledTimes(1);
    expect(docs.generateArchitecture).toHaveBeenCalledTimes(1);
    expect(store.setProjectStage).toHaveBeenCalledWith(TENANT, PRINCIPAL, PROJECT, "tasks");
  });

  it("tasks produit docs/tasks.md après plan done, stage → generate", async () => {
    prevStepsDone("specify", "plan");
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "tasks");
    expect(res.step.state).toBe("done");
    expect(res.artifactRef).toBe("docs/tasks.md");
    expect(store.setProjectStage).toHaveBeenCalledWith(TENANT, PRINCIPAL, PROJECT, "generate");
  });

  it("verify produit le rapport déterministe après generate done, stage → deliver", async () => {
    prevStepsDone("specify", "plan", "tasks", "generate");
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "verify");
    expect(res.step.state).toBe("done");
    expect(res.artifactRef).toBe("docs/verification.md");
    expect(docs.generateVerificationReport).toHaveBeenCalledTimes(1);
    expect(store.setProjectStage).toHaveBeenCalledWith(TENANT, PRINCIPAL, PROJECT, "deliver");
  });

  it("un échec de plan ne touche ni stage ni mémoire, étape → failed", async () => {
    prevStepsDone("specify");
    docs.generateArchitecture.mockRejectedValue(new Error("sortie invalide"));
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "plan");
    expect(res.step.state).toBe("failed");
    expect(store.setProjectStage).not.toHaveBeenCalled();
    expect(memory.rememberActionFact).not.toHaveBeenCalled();
  });

  it("generate (US4) → done avec artifact_ref fichiers, stage → verify", async () => {
    prevStepsDone("specify", "plan", "tasks");
    const fakeGen = vi.fn(async () => "files:15");
    const res = await runStep(TENANT, PRINCIPAL, PROJECT, "generate", { generateProjectFiles: fakeGen });
    expect(res.step.state).toBe("done");
    expect(res.artifactRef).toBe("files:15");
    expect(fakeGen).toHaveBeenCalledTimes(1);
    expect(store.setProjectStage).toHaveBeenCalledWith(TENANT, PRINCIPAL, PROJECT, "verify");
  });
});
