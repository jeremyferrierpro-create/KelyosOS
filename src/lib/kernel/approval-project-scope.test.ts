/**
 * Feature 039 (C-118) — T008 : liaison de l'approbation d'écriture AU PROJET (FR-009).
 *
 * Preuve d'intégration (au-delà du module pur) : l'empreinte d'un `file.write` porte
 * le `projectId`. Donc une approbation **d'un autre projet**, ou **sans projet**, ne
 * franchit **pas** la garde → nouvelle demande, AUCUNE exécution. La reprise sur le
 * MÊME projet, mêmes args, franchit la garde (empreinte identique).
 *
 * Outil **factice** high-risk d'id `file.write` : la garde d'approbation ne dépend que
 * de `tool.id` + args + scope, pas d'un vrai disque. `root` = racine temporaire (T006).
 */
import { describe, it, expect, afterAll } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { createMission } from "@/lib/kernel/operator";
import { executeMission } from "@/lib/kernel/execution";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "@/lib/kernel/tools";
import { SCOPE, type AuthContext } from "@/lib/kernel/types";
import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

const CORR = "corr-proj-scope-001";
const PROJECT_A = "aaaaaaaa-0000-0000-0000-000000000000";
const PROJECT_B = "bbbbbbbb-0000-0000-0000-000000000000";
const ARGS = { subpath: "a.txt", content: "x", createOnly: false };

function auth(): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: "tA", slug: "tA", name: "tA", isDemo: true, createdAt: now },
    principal: { id: "pA", tenantId: "tA", label: "op", kind: "human", scopes: [SCOPE.toolExecute, SCOPE.missionWrite] },
    session: { id: "s1", principalId: "pA", tenantId: "tA", tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Factice high-risk d'id `file.write` : compteur d'appels, n'écrit rien. */
function fakeFileWrite(ran: { count: number }): ToolDefinition {
  return {
    id: "file.write",
    description: "Écriture high-risk (factice, empreinte scopée projet).",
    inputSchema: { safeParse: (d: unknown) => ({ success: true, data: d ?? {} }) } as never,
    permissions: [SCOPE.missionWrite],
    risk: "high",
    readOnly: false,
    real: true,
    async run(args) {
      ran.count += 1;
      return { wrote: (args as { subpath?: string }).subpath };
    },
  };
}

function registryWith(tool: ToolDefinition): ToolRegistry {
  const r = buildDefaultRegistry();
  r.set(tool.id, tool);
  return r;
}

async function setup() {
  const store = new InMemoryMissionStore();
  const approvals = new InMemoryApprovalStore();
  const ran = { count: 0 };
  const a = auth();
  const m = await createMission(store, a, CORR, { request: "ecris a.txt" });
  const deps = (projectId?: string) => ({
    store,
    registry: registryWith(fakeFileWrite(ran)),
    auth: a,
    correlationId: CORR,
    missionId: m.id,
    input: { tool: "file.write", args: ARGS },
    root: TMP_ROOT,
    approvals,
    projectId,
  });
  return { store, approvals, ran, a, m, deps };
}

describe("039 T008 — l'approbation file.write est liée au projet", () => {
  it("approuvée pour projet A → reprise projet A, mêmes args → garde franchie (exécute)", async () => {
    const { approvals, ran, a, m, deps } = await setup();
    const blocked = await executeMission(deps(PROJECT_A));
    expect(blocked.outcome).toBe("awaiting_approval");
    expect(ran.count).toBe(0);
    const pending = (await approvals.listForMission(a.tenant.id, m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: a.tenant.id, decision: "approve", decidedBy: "pDec", now: new Date() });

    const resumed = await executeMission(deps(PROJECT_A));
    expect(resumed.outcome).toBe("completed");
    expect(ran.count).toBe(1);
  });

  it("approuvée pour projet A → re-invoquée pour projet B → empreinte différente → garde NON franchie, 0 écriture", async () => {
    const { approvals, ran, a, m, deps } = await setup();
    await executeMission(deps(PROJECT_A));
    const pending = (await approvals.listForMission(a.tenant.id, m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: a.tenant.id, decision: "approve", decidedBy: "pDec", now: new Date() });

    const otherProject = await executeMission(deps(PROJECT_B));
    expect(otherProject.outcome).toBe("awaiting_approval");
    expect(ran.count).toBe(0); // aucune écriture sur le projet B
    const rows = await approvals.listForMission(a.tenant.id, m.id);
    expect(rows).toHaveLength(2); // une demande par empreinte (par projet)
  });

  it("approuvée pour projet A → re-invoquée SANS projet → empreinte différente → refus, 0 écriture", async () => {
    const { approvals, ran, a, m, deps } = await setup();
    await executeMission(deps(PROJECT_A));
    const pending = (await approvals.listForMission(a.tenant.id, m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: a.tenant.id, decision: "approve", decidedBy: "pDec", now: new Date() });

    const noProject = await executeMission(deps(undefined));
    expect(noProject.outcome).toBe("awaiting_approval");
    expect(ran.count).toBe(0);
  });

  it("rétro-compat : un file.write invoqué SANS projectId garde l'empreinte historique (preuves 008/055 non touchées)", async () => {
    const { approvals, ran, a, m, deps } = await setup();
    await executeMission(deps(undefined)); // empreinte sans scope
    const pending = (await approvals.listForMission(a.tenant.id, m.id))[0];
    await approvals.decide({ id: pending.id, tenantId: a.tenant.id, decision: "approve", decidedBy: "pDec", now: new Date() });

    const resumed = await executeMission(deps(undefined)); // même empreinte sans scope → franchie
    expect(resumed.outcome).toBe("completed");
    expect(ran.count).toBe(1);
  });
});
