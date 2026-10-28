/**
 * Feature 004 (PHASE MOTEUR 07) — T008 · Tests d'intégration SIMULÉS (store mémoire,
 * aucun DATABASE_URL) de la chaîne service « proposition → acceptation contrôlée ».
 *
 * Fidèle à la route POST (T007) : relecture mission + journal → proposition →
 * éligibilité → idempotence `continuation:<parentId>` → submit gouverné enfant.
 * Ce qui est prouvé ici est la LOGIQUE de chaîne ; la preuve RÉELLE (serveur +
 * Neon) est le lot e2e T012 — la chaîne n'est pas déclarée opérationnelle avant.
 */
import { describe, it, expect } from "vitest";
import {
  createOrchestratedMission,
  submitOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  findByIdempotencyKey,
  stampConversation,
  type MissionLineage,
} from "./orchestrated-store";
import { initJournal, claimStep, completeStep, listStepJournal } from "./step-journal";
import { computeContinuationProposal, continuationMissionDefFrom } from "./continuation";
import type { MissionDef } from "./orchestrator";
import type { AuthContext } from "./types";
import { SCOPE } from "./types";
import { KernelError } from "./errors";

function makeAuth(tenantId: string): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: "Test", isDemo: true, createdAt: now },
    principal: { id: "p1", tenantId, label: "op", kind: "human", scopes: [SCOPE.toolExecute, SCOPE.missionWrite, SCOPE.missionRead] },
    session: { id: "s1", principalId: "p1", tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

const PARTIAL_DEF = (goal: string): MissionDef => ({
  id: crypto.randomUUID(),
  goal,
  steps: [
    { id: "s1", tool: "system.info", args: {}, dependsOn: [] },
    { id: "s2", tool: "hack.exploit", args: {}, dependsOn: ["s1"] },
  ],
});

/** Parent terminal `partial` avec journal persisté s1=succeeded, s2=failed (mode mémoire). */
async function seededPartialParent(tenantId: string, goal = "Parent partiel") {
  const auth = makeAuth(tenantId);
  const def = PARTIAL_DEF(goal);
  const parent = await createOrchestratedMission(auth, "corr-p", def);
  await initJournal(parent.id, auth.tenant.id, def.steps.map((s) => ({ id: s.id, tool: s.tool })));
  for (const s of def.steps) await claimStep(parent.id, auth.tenant.id, s.id);
  await completeStep(parent.id, auth.tenant.id, "s1", "succeeded", { result: { ok: true } });
  await completeStep(parent.id, auth.tenant.id, "s2", "failed", { error: { code: "unknown_tool", message: "honnête" } });
  await updateMissionState(parent.id, auth.tenant.id, "running");
  const ok = await updateMissionState(parent.id, auth.tenant.id, "partial");
  expect(ok.ok).toBe(true);
  return { auth, parent };
}

/** Reproduit la chaîne service du POST T007 (sans HTTP) — même logique, mêmes garanties. */
async function acceptContinuation(auth: AuthContext, parentId: string) {
  const mission = await getOrchestratedMission(parentId, auth.tenant.id);
  const journal = await listStepJournal(parentId, auth.tenant.id);
  const proposal = computeContinuationProposal(
    { id: mission.id, state: mission.state, declaration: mission.declaration },
    journal.map((r) => ({ stepId: r.stepId, state: r.state })),
    { s2: { tool: "system.info", args: {} } },
  );
  if (!proposal.eligible) {
    throw KernelError.conflict(`Reprise refusée (${proposal.reason})`, { reason: proposal.reason });
  }
  const key = `continuation:${parentId}`;
  const existing = await findByIdempotencyKey(auth.tenant.id, key);
  if (existing) return { child: existing, proposal, alreadyExisting: true };
  const conversationId = mission.conversationId ?? crypto.randomUUID();
  if (!mission.conversationId) await stampConversation(parentId, auth, conversationId);
  const def = continuationMissionDefFrom(proposal, mission.goal);
  const child = await submitOrchestratedMission(auth, "corr-c", def, key, {
    parentMissionId: parentId,
    conversationId,
  });
  return { child, proposal, alreadyExisting: false };
}

describe("Feature 004 T008 — chaîne service (mémoire)", () => {
  it("parent `partial` → proposition éligible : réutilise s1 (preuve journal), rejoue s2", async () => {
    const { auth, parent } = await seededPartialParent("t008-prop");
    const mission = await getOrchestratedMission(parent.id, auth.tenant.id);
    const journal = await listStepJournal(parent.id, auth.tenant.id);
    const p = computeContinuationProposal(
      { id: mission.id, state: mission.state, declaration: mission.declaration },
      journal.map((r) => ({ stepId: r.stepId, state: r.state })),
    );
    expect(p.eligible).toBe(true);
    expect(p.reusedStepIds).toEqual(["s1"]);
    expect(p.replaySteps.map((s) => s.id)).toEqual(["s2"]);
  });

  it("acceptation → mission enfant `pending` avec lignée (parent + conversation) et parent filé", async () => {
    const { auth, parent } = await seededPartialParent("t008-accept");
    const { child, proposal } = await acceptContinuation(auth, parent.id);
    expect(child.state).toBe("pending");
    expect(child.parentMissionId).toBe(parent.id);
    expect(child.conversationId).not.toBeNull();
    expect(proposal.reusedStepIds).toEqual(["s1"]);
    const parentReread = await getOrchestratedMission(parent.id, auth.tenant.id);
    expect(parentReread.conversationId).toBe(child.conversationId);
    expect(parentReread.parentMissionId).toBeNull(); // le parent n'est jamais re-filié
  });

  it("seconde acceptation → MÊME enfant (clé `continuation:<parentId>`), rien de re-créé", async () => {
    const { auth, parent } = await seededPartialParent("t008-idem");
    const first = await acceptContinuation(auth, parent.id);
    const second = await acceptContinuation(auth, parent.id);
    expect(second.child.id).toBe(first.child.id);
    expect(second.alreadyExisting).toBe(true);
  });

  it("parent `succeeded` → inéligible (`already_succeeded`), aucune mission enfant créée", async () => {
    const auth = makeAuth("t008-done");
    const def = PARTIAL_DEF("Parent réussi");
    const parent = await createOrchestratedMission(auth, "corr-ok", def);
    await updateMissionState(parent.id, auth.tenant.id, "running");
    await updateMissionState(parent.id, auth.tenant.id, "succeeded");
    await expect(acceptContinuation(auth, parent.id)).rejects.toMatchObject({
      code: "conflict",
      details: { reason: "already_succeeded" },
    });
    await expect(findByIdempotencyKey(auth.tenant.id, `continuation:${parent.id}`)).resolves.toBeNull();
  });

  it("parent non terminal (`running`) → inéligible `not_terminal` — jamais une relance automatique", async () => {
    const auth = makeAuth("t008-running");
    const parent = await createOrchestratedMission(auth, "corr-r", PARTIAL_DEF("En cours"));
    await updateMissionState(parent.id, auth.tenant.id, "running");
    await expect(acceptContinuation(auth, parent.id)).rejects.toMatchObject({
      details: { reason: "not_terminal" },
    });
  });

  it("stampConversation : atomique nulle-if-set — un second fil ne réécrit jamais la conversation", async () => {
    const { auth, parent } = await seededPartialParent("t008-stamp");
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    expect(await stampConversation(parent.id, auth, first)).toBe(true);
    expect(await stampConversation(parent.id, auth, second)).toBe(false);
    const reloaded = await getOrchestratedMission(parent.id, auth.tenant.id);
    expect(reloaded.conversationId).toBe(first);
  });

  it("lignée absente (mission ordinaire) → comportement identique au LOT 12 (non-régression)", async () => {
    const auth = makeAuth("t008-plain");
    const lineage: MissionLineage | undefined = undefined;
    const m = await submitOrchestratedMission(auth, "corr-plain", PARTIAL_DEF("Ordinaire"), undefined, lineage);
    expect(m.parentMissionId).toBeNull();
    expect(m.conversationId).toBeNull();
  });
});
