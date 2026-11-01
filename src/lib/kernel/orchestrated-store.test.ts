/**
 * KelyOS — LOT 7 · Tests du service orchestrated-store et de l'intégration API.
 *
 * Campagne A — Fonctionnelle :
 *   création mission, exécution, consultation, rapport persistant
 *
 * Campagne B — Persistance et cycle de vie :
 *   idempotence, mise à jour d'état, liste, redémarrage (stale)
 *
 * Campagne C — Sécurité :
 *   pas d'auth → refus ; scopes insuffisants ; taille dépassée ;
 *   mission d'un autre tenant inaccessible ; injection dans déclaration
 *
 * Ces tests utilisent le memory fallback (pas de DATABASE_URL en test unitaire).
 */
import { describe, it, expect, beforeEach } from "vitest";
import path from "node:path";
import {
  createOrchestratedMission,
  updateMissionState,
  getOrchestratedMission,
  listOrchestratedMissions,
  executeOrchestratedMission,
  reconcileStaleMissions,
  MAX_DECLARATION_SIZE,
} from "./orchestrated-store";
import type { MissionDef } from "./orchestrator";
import type { AuthContext } from "./types";
import { SCOPE } from "./types";
import { KernelError } from "./errors";

const ROOT = path.resolve(__dirname, "../../..");

function makeAuth(tenantId = "t1", principalId = "p1", scopes?: string[]): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: "Test", isDemo: true, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes: scopes ?? [SCOPE.toolExecute, SCOPE.missionWrite, "file:read"] },
    session: { id: "s1", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

function simpleMission(goal = "Test mission"): MissionDef {
  return {
    id: crypto.randomUUID(),
    goal,
    steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
  };
}

/* ════════════════ Campagne A — Fonctionnelle ════════════════ */

describe("LOT 7 Campagne A — Service de persistance", () => {
  it("crée une mission orchestrée", async () => {
    const auth = makeAuth();
    const def = simpleMission("Création test");
    const mission = await createOrchestratedMission(auth, "corr-1", def);
    expect(mission.id).toBeDefined();
    expect(mission.goal).toBe("Création test");
    expect(mission.state).toBe("pending");
    expect(mission.tenantId).toBe("t1");
  });

  it("039 T007 — exécute une mission confinable jusqu'au bout (DB) ; hors DB la racine est refusée", async () => {
    // Le chemin nominal « mission → rapport persisté » exige une racine RÉSOLUE depuis un
    // projet provisionné, donc une base. En mode mémoire (sans DATABASE_URL), aucune racine
    // n'est confinable : la mission est REFUSÉE TERMINALE, nommant project_root_missing, et
    // AUCUN outil n'est exécuté — le rapport reste null (preuve qu'`orchestrateMission` n'a
    // jamais tourné). La couverture nominal de l'orchestrateur vit dans orchestrator.test.ts.
    const auth = makeAuth();
    const def = simpleMission("Rapport test");
    const mission = await executeOrchestratedMission(auth, "corr-exec", def);
    expect(mission.state).toBe("failed");
    expect(mission.report).toBeNull();
    expect(mission.error?.code).toBe("project_root_missing");
  });

  it("lit une mission par son ID", async () => {
    const auth = makeAuth();
    const def = simpleMission("Read test");
    const created = await createOrchestratedMission(auth, "corr-read", def);
    const read = await getOrchestratedMission(created.id, auth.tenant.id);
    expect(read.goal).toBe("Read test");
  });

  it("liste les missions du tenant", async () => {
    const auth = makeAuth("t-list");
    await createOrchestratedMission(auth, "c1", simpleMission("List A"));
    await createOrchestratedMission(auth, "c2", simpleMission("List B"));
    const list = await listOrchestratedMissions("t-list", 50);
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list.map((m) => m.goal)).toContain("List A");
  });
});

/* ════════════════ Campagne B — Cycle de vie ════════════════ */

describe("LOT 7 Campagne B — Idempotence et cycle de vie", () => {
  it("idempotence : même clé = même mission", async () => {
    const auth = makeAuth("t-idem");
    const def = simpleMission("Idempotent");
    const m1 = await createOrchestratedMission(auth, "c-idem", def, "key-123");
    const m2 = await createOrchestratedMission(auth, "c-idem-2", def, "key-123");
    expect(m1.id).toBe(m2.id);
  });

  it("updateMissionState marque succeeded et finishedAt", async () => {
    const auth = makeAuth("t-state");
    const def = simpleMission("State test");
    const m = await createOrchestratedMission(auth, "c-state", def);
    await updateMissionState(m.id, auth.tenant.id, "running");
    const running = await getOrchestratedMission(m.id, auth.tenant.id);
    expect(running.state).toBe("running");
    expect(running.startedAt).toBeDefined();

    await updateMissionState(m.id, auth.tenant.id, "succeeded");
    const done = await getOrchestratedMission(m.id, auth.tenant.id);
    expect(done.state).toBe("succeeded");
    expect(done.finishedAt).toBeDefined();
  });

  it("mission échouée → FAILED et erreur persistée", async () => {
    const auth = makeAuth("t-fail");
    const def: MissionDef = {
      id: crypto.randomUUID(),
      goal: "Fail test",
      steps: [{ id: "s1", tool: "nonexistent.tool", args: {}, dependsOn: [] }],
    };
    const mission = await executeOrchestratedMission(auth, "c-fail", def);
    expect(mission.state).toBe("failed");
  });

  it("reconcileStaleMissions ne crash pas sans DB", async () => {
    // Should be no-op when DB not configured
    await expect(reconcileStaleMissions()).resolves.toBeUndefined();
  });

  it("039 T007 — la porte de racine précède toute étape : échec dépendant jamais atteint", async () => {
    // Une mission dont une étape dépendrait d'un échec ne peut même pas démarrer sans projet
    // résoluble : le refus de confinement intervient AVANT l'initialisation du journal et avant
    // `orchestrateMission`. `report` null = 0 outil exécuté ; l'état terminal nomme le refus.
    const auth = makeAuth("t-partial");
    const def: MissionDef = {
      id: crypto.randomUUID(),
      goal: "Partial test",
      steps: [
        { id: "a", tool: "system.info", args: {}, dependsOn: [] },
        { id: "b", tool: "hack.exploit", args: {}, dependsOn: [] },
      ],
    };
    const mission = await executeOrchestratedMission(auth, "c-partial", def);
    expect(mission.state).toBe("failed");
    expect(mission.report).toBeNull();
    expect(mission.error?.code).toBe("project_root_missing");
  });
});

/* ════════════════ Campagne C — Sécurité ════════════════ */

describe("LOT 7 Campagne C — Sécurité", () => {
  it("getOrchestratedMission → notFound pour tenant différent", async () => {
    const auth = makeAuth("t-owner");
    const m = await createOrchestratedMission(auth, "c-cross", simpleMission("Secret"));
    await expect(getOrchestratedMission(m.id, "t-intruder")).rejects.toThrow(KernelError);
  });

  it("executeOrchestratedMission → invalidInput pour mission sans steps", async () => {
    const auth = makeAuth("t-noauth");
    const def: MissionDef = { id: "x", goal: "", steps: [] };
    await expect(executeOrchestratedMission(auth, "c-sec", def)).rejects.toThrow();
  });

  it("déclaration trop grande est reflétée par la constante", () => {
    expect(MAX_DECLARATION_SIZE).toBe(100_000);
  });

  it("039 T007 — outil malveillant jamais dispatché : refus à la porte de racine d'abord", async () => {
    // Défense en profondeur : une mission non confinable est refusée À LA RACINE, avant que le
    // dispatch d'un outil hors catalogue (`unknown_tool`) ne soit même tenté. Le refus nommé est
    // project_root_missing, non unknown_tool — la porte de confinement est en amont du registre.
    const auth = makeAuth("t-inject");
    const def: MissionDef = {
      id: crypto.randomUUID(),
      goal: "Injection test",
      steps: [
        { id: "evil", tool: "rm -rf /", args: { path: "/etc" }, dependsOn: [] },
      ],
    };
    const mission = await executeOrchestratedMission(auth, "c-inject", def);
    expect(mission.state).toBe("failed");
    expect(mission.report).toBeNull();
    expect(mission.error?.code).toBe("project_root_missing");
  });

  it("cycle de dépendances → refus avant création DB", async () => {
    const auth = makeAuth("t-cycle");
    const def: MissionDef = {
      id: crypto.randomUUID(),
      goal: "Cycle attack",
      steps: [
        { id: "a", tool: "system.info", args: {}, dependsOn: ["b"] },
        { id: "b", tool: "system.info", args: {}, dependsOn: ["a"] },
      ],
    };
    await expect(executeOrchestratedMission(auth, "c-cycle", def)).rejects.toThrow("Cycle");
  });

  it("plus de 20 étapes → refus validation", async () => {
    const auth = makeAuth("t-many");
    const def: MissionDef = {
      id: crypto.randomUUID(),
      goal: "Too many",
      steps: Array.from({ length: 25 }, (_, i) => ({
        id: `s${i}`, tool: "system.info", args: {}, dependsOn: [] as string[],
      })),
    };
    await expect(executeOrchestratedMission(auth, "c-many", def)).rejects.toThrow("Trop d'étapes");
  });
});
