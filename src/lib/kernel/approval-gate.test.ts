/**
 * Feature 008 (#09) — garde d'écriture par palier sur `executeMission` (T010).
 *
 * Hors base/réseau : InMemoryMissionStore + InMemoryApprovalStore + outils dédiés.
 * Prouve la POSTURE verrouillée « par palier de risque » : high → bloqué derrière
 * `awaiting_approval` (outil JAMAIS appelé) ; low/medium → exécution immédiate
 * (non-régression) ; refus pré-dispatch avant la garde ; fail-closed si le magasin
 * d'approbations est absent pour un high.
 */
import { describe, it, expect, afterAll } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import { InMemoryApprovalStore } from "@/lib/kernel/approvalstore";
import { createMission, getMission } from "@/lib/kernel/operator";
import { executeMission } from "@/lib/kernel/execution";
import { buildDefaultRegistry, type ToolDefinition, type ToolRegistry } from "@/lib/kernel/tools";
import { KernelError } from "@/lib/kernel/errors";
import { SCOPE } from "@/lib/kernel/types";
import type { AuthContext } from "@/lib/kernel/types";

import { makeTempRoot, removeTempRoot } from "./test-root";

// T006 — racine d'atelier temporaire, jamais le dépôt (cf. ./test-root).
const TMP_ROOT = makeTempRoot();
afterAll(() => removeTempRoot(TMP_ROOT));

const CORR = "corr-gate-0001";

function auth(tenantId = "tA", principalId = "pA", scopes: string[] = [SCOPE.toolExecute]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: tenantId, isDemo: true, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes },
    session: { id: "s1", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function registryWith(extra: ToolDefinition[]): ToolRegistry {
  const r = buildDefaultRegistry();
  for (const t of extra) r.set(t.id, t);
  return r;
}

/** Outil HIGH-RISK (écriture) qui pose un marqueur mémoire quand il est VRAIMENT exécuté. */
function highWriteTool(ran: { count: number }): ToolDefinition {
  return {
    id: "test.write",
    description: "Écriture de test à risque élevé.",
    inputSchema: { safeParse: () => ({ success: true, data: { subpath: "out/x.txt" } }) } as never,
    permissions: [],
    risk: "high",
    readOnly: false,
    real: true,
    async run() {
      ran.count += 1;
      return { wrote: "out/x.txt" };
    },
  };
}

/** Outil MEDIUM qui s'exécute sans approbation (lecture). */
function mediumReadTool(ran: { count: number }): ToolDefinition {
  return {
    id: "test.read",
    description: "Lecture de test (medium).",
    inputSchema: { safeParse: () => ({ success: true, data: {} }) } as never,
    permissions: [],
    risk: "medium",
    readOnly: true,
    real: true,
    async run() {
      ran.count += 1;
      return { ok: true };
    },
  };
}

describe("US1 · garde high-risk bloque l'écriture derrière awaiting_approval", () => {
  it("outil high sans approbation → outil NON invoqué, mission awaiting_approval, 1 demande pending", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "écrire un fichier" });

    const res = await executeMission({
      store,
      registry: registryWith([highWriteTool(ran)]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.write", args: { subpath: "out/x.txt" } },
      root: TMP_ROOT,
      approvals,
    });

    expect(res.outcome).toBe("awaiting_approval");
    expect(res.approvalRequired).toBe(true);
    expect(ran.count).toBe(0); // l'outil n'a JAMAIS été appelé
    expect((await getMission(store, a, m.id)).state).toBe("awaiting_approval");
    const pending = await approvals.listForMission("tA", m.id);
    expect(pending).toHaveLength(1);
    expect(pending[0].status).toBe("pending");
    expect(pending[0].tool).toBe("test.write");
    // Vue assainie : aucune empreinte ni contenu exposé.
    expect(res.approval && "argsHash" in res.approval).toBe(false);
  });

  it("re-appel tant que pending (pas d'approbation valide) → toujours bloqué, pas de doublon de demande", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const deps = {
      store,
      registry: registryWith([highWriteTool(ran)]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.write", args: { subpath: "out/x.txt" } },
      root: TMP_ROOT,
      approvals,
    };
    await executeMission(deps);
    const res = await executeMission(deps);
    expect(res.outcome).toBe("awaiting_approval");
    expect(ran.count).toBe(0);
    expect(await approvals.listForMission("tA", m.id)).toHaveLength(1);
  });

  it("high-risk SANS magasin d'approbations → fail-closed unavailable (aucune exécution)", async () => {
    const store = new InMemoryMissionStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    try {
      await executeMission({
        store,
        registry: registryWith([highWriteTool(ran)]),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "test.write", args: {} },
        root: TMP_ROOT,
        approvals: null,
      });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(KernelError);
      expect((err as KernelError).code).toBe("unavailable");
    }
    expect(ran.count).toBe(0);
    expect((await getMission(store, a, m.id)).state).toBe("queued");
  });
});

describe("US1 · non-régression low/medium (exécution immédiate)", () => {
  it("medium read → exécution immédiate, awaiting_approval jamais atteint", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const ran = { count: 0 };
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const { outcome } = await executeMission({
      store,
      registry: registryWith([mediumReadTool(ran)]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "test.read" },
      root: TMP_ROOT,
      approvals,
    });
    expect(outcome).toBe("completed");
    expect(ran.count).toBe(1);
    expect(await approvals.listForMission("tA", m.id)).toHaveLength(0);
  });

  it("low (system.info) → exécution immédiate sans porte d'approbation", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const { outcome } = await executeMission({
      store,
      registry: registryWith([]),
      auth: a,
      correlationId: CORR,
      missionId: m.id,
      input: { tool: "system.info" },
      root: TMP_ROOT,
      approvals,
    });
    expect(outcome).toBe("completed");
    expect(await approvals.listForMission("tA", m.id)).toHaveLength(0);
  });
});

describe("US1 · refus pré-dispatch AVANT la garde (aucune demande créée)", () => {
  it("outil inconnu → invalid_input, mission reste queued, aucune approbation", async () => {
    const store = new InMemoryMissionStore();
    const approvals = new InMemoryApprovalStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await expect(
      executeMission({
        store,
        registry: registryWith([]),
        auth: a,
        correlationId: CORR,
        missionId: m.id,
        input: { tool: "outil.fantome" },
        root: TMP_ROOT,
        approvals,
      }),
    ).rejects.toThrow();
    expect((await getMission(store, a, m.id)).state).toBe("queued");
    expect(await approvals.listForMission("tA", m.id)).toHaveLength(0);
  });
});
