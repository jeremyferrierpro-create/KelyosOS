/**
 * Feature 008 (#09) — liaison d'empreinte + non-élargissement de scope (T030).
 *
 * Prouve que l'approbation est liée à l'INVOCATION EXACTE (outil + args canoniques) :
 * changer un argument produit une empreinte différente → la garde N'EST PAS franchie
 * (nouvelle demande, aucune exécution). Et qu'approuver n'accorde AUCUN scope : un
 * principal sans `tool:execute` se heurte à `requireScope` AVANT la garde.
 */
import { describe, it, expect, afterAll } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { createMission } from "@/lib/kernel/operator";
import { executeMission } from "@/lib/kernel/execution";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "@/lib/kernel/tools";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

const CORR = "corr-bind-0001";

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
  r.set(tool.id, r.get(tool.id) ? tool : tool);
  return r;
}

function echoWriteTool(ran: { count: number }): ToolDefinition {
  return {
    id: "test.write",
    description: "Écriture high-risk (echo args).",
    inputSchema: { safeParse: (d: unknown) => ({ success: true, data: d ?? {} }) } as never,
    permissions: [],
    risk: "high",
    readOnly: false,
    real: true,
    async run(args) {
      ran.count += 1;
      return { wrote: (args as { subpath?: string }).subpath };
    },
  };
}

describe("US3 · empreinte liée à l'invocation exacte", () => {
  it("approuvé pour subpath=A puis re-execute subpath=B → empreinte différente → garde NON franchie", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const deps = (args: unknown) => ({
      store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
      missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
    });

    await executeMission(deps({ subpath: "A" }));
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });

    // Reprise avec un argument DIFFÉRENT → empreinte différente → bloquée à nouveau.
    const res = await executeMission(deps({ subpath: "B" }));
    expect(res.outcome).toBe("awaiting_approval");
    expect(ran.count).toBe(0); // AUCUNE écriture
    const rows = await approvals.listForMission("tA", m.id);
    expect(rows).toHaveLength(2); // une demande par empreinte
  });

  it("reprise avec la MÊME invocation → garde franchie (contrôle d'empreinte, pas de « mission approuvée »)", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const deps = (args: unknown) => ({
      store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
      missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
    });
    await executeMission(deps({ subpath: "A" }));
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });
    const res = await executeMission(deps({ subpath: "A" }));
    expect(res.outcome).toBe("completed");
    expect(ran.count).toBe(1);
  });
});

describe("US3 · traverser la garde n'élargit AUCUN scope", () => {
  it("approbation valide + principal sans scope requis à la reprise → refusé par requireScope (403)", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const noExec = auth("tA", "pNoScope", []); // même tenant, sans tool:execute
    const m = await createMission(store, a, CORR, { request: "x" });
    const args = { subpath: "A" };

    await executeMission({
      store, registry: registryWith(echoWriteTool(ran)), auth: a, correlationId: CORR,
      missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
    });
    const pending = (await approvals.listForMission("tA", m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: "tA", decision: "approve", decidedBy: "pDec", now: new Date() });

    // Reprise par un principal SANS scope → refusé par requireScope AVANT la garde.
    try {
      await executeMission({
        store, registry: registryWith(echoWriteTool(ran)), auth: noExec, correlationId: CORR,
        missionId: m.id, input: { tool: "test.write", args }, root: TMP_ROOT, approvals,
      });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(KernelError);
      expect((err as KernelError).code).toBe("forbidden");
    }
    expect(ran.count).toBe(0);
  });
});
