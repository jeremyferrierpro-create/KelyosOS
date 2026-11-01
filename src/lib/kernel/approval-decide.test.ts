/**
 * Feature 008 (#09) — décision humaine + reprise MANUELLE (T020).
 *
 * Le décideur humain est modélisé par `approvals.decide` (le corps de la route de
 * décision) puis, pour `deny`, la clôture de mission par `recordTerminal` (comme la
 * route). La reprise n'est JAMAIS automatique : c'est un NOUVEL appel à
 * `executeMission` (membre humain ultérieur) qui franchit la garde si l'approbation
 * est valide. Outil high à echo d'args → empreinte liée à l'invocation exacte.
 */
import { describe, it, expect, afterAll } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { createMission, getMission, recordTerminal } from "@/lib/kernel/operator";
import { executeMission } from "@/lib/kernel/execution";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "@/lib/kernel/tools";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

const CORR = "corr-decide-0001";

function auth(tenantId = "tA", principalId = "pA", scopes: string[] = [SCOPE.toolExecute]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: tenantId, isDemo: true, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function registryWith(tool: ToolDefinition): ToolRegistry {
  const r = buildDefaultRegistry();
  r.set(tool.id, tool);
  return r;
}

/** Écriture high-risk qui ECHO les args (empreinte liée à l'invocation) + compteur d'exécution. */
function echoWriteTool(ran: { count: number }): ToolDefinition {
  return {
    id: "test.write",
    description: "Écriture de test à risque élevé (echo args).",
    inputSchema: { safeParse: (d: unknown) => ({ success: true, data: d ?? {} }) } as never,
    permissions: [],
    risk: "high",
    readOnly: false,
    real: true,
    async run(args) {
      ran.count += 1;
      return { wrote: (args as { subpath?: string }).subpath ?? "?" };
    },
  };
}

async function blockFirst(store: InMemoryMissionStore, approvals: InMemoryApprovalStore, a: AuthContext, missionId: string, args: unknown) {
  return executeMission({
    store,
    registry: registryWith(echoWriteTool({ count: 0 })),
    auth: a,
    correlationId: CORR,
    missionId,
    input: { tool: "test.write", args },
    root: TMP_ROOT,
    approvals,
  });
}

describe("US2 · approve → reprise manuelle franchit la garde (exécution UNE fois)", () => {
  it("block → approve → re-execute → outil invoqué UNE fois, mission completed", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "écrire" });
    const args = { subpath: "out/a.txt" };

    const blocked = await executeMission({
      store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
      missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
    });
    expect(blocked.outcome).toBe("awaiting_approval");
    expect(ran.count).toBe(0);

    // Décision humaine = approbation (corps de la route). La route n'EXÉCUTE pas ici.
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });
    expect(ran.count).toBe(0); // aucune exécution automatique

    // Reprise MANUELLE : nouvel appel d'exécution → garde franchie, outil exécuté une fois.
    const resumed = await executeMission({
      store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
      missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
    });
    expect(resumed.outcome).toBe("completed");
    expect(ran.count).toBe(1);
    expect((await getMission(store, a, m.id)).state).toBe("completed");
  });

  it("deny → mission failed (humaine) ; re-execute → conflit, outil JAMAIS exécuté", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "écrire" });
    const args = { subpath: "out/a.txt" };

    await executeMission({
      store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
      missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
    });
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "deny", decidedBy: "pDec", now: new Date() });
    // Comme la route de décision : le refus clôture la mission.
    await recordTerminal(store, a, CORR, m.id, { state: "failed", error: { code: "denied", message: "refusé" } });
    expect(ran.count).toBe(0);

    await expect(
      executeMission({
        store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
        missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
      }),
    ).rejects.toThrow();
    expect(ran.count).toBe(0);
    expect((await getMission(store, a, m.id)).state).toBe("failed");
  });

  it("seconde décision contraire → conflict (première fait foi)", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await blockFirst(store, approvals, a, m.id, { subpath: "out/a.txt" });
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "approve", decidedBy: "p1", now: new Date() });
    try {
      await approvals.decide({ id: pending.id, tenantId: "tA", decision: "deny", decidedBy: "p2", now: new Date() });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(KernelError);
      expect((err as KernelError).code).toBe("conflict");
    }
  });
});

// garde l'helper utilisé (évite avertis "unused" si les branches évoluent)
void blockFirst;
