/**
 * Phase 2 — Campagnes A & C : cycle de vie des missions (Operator Core).
 *
 * A : contrats + transitions métier autorisées/interdites + idempotence + états terminaux.
 * C : sécurité adversariale — accès inter-tenant, transitions illégales, store absent,
 *     garantie CAS (une seule mutation par transition).
 *
 * Déterministe et hors-ligne via InMemoryMissionStore. La preuve d'intégration réelle
 * (persistance Neon + HTTP) est apportée séparément (Campagne B, exécutée en direct).
 */
import { describe, it, expect } from "vitest";
import { InMemoryMissionStore } from "@/lib/kernel/missionstore";
import {
  createMission,
  startMission,
  cancelMission,
  recordTerminal,
  getMission,
  listMissions,
  getMissionHistory,
} from "@/lib/kernel/operator";
import { canTransition, assertTransition, isTerminal, MISSION_STATES } from "@/lib/kernel/mission";
import { KernelError } from "@/lib/kernel/errors";
import type { AuthContext } from "@/lib/kernel/types";
import type { MissionState } from "@/lib/kernel/mission";

const CORR = "corr-test-0001";

function auth(tenantId = "tA", principalId = "pA"): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: tenantId, isDemo: true, createdAt: now },
    principal: { id: principalId, tenantId, label: "op", kind: "human", scopes: [] },
    session: { id: "s1", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

async function expectErr(p: Promise<unknown>, code: string, status: number) {
  try {
    await p;
    throw new Error("should have thrown");
  } catch (err) {
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).code).toBe(code);
    expect((err as KernelError).status).toBe(status);
  }
}

// ---- Campagne A : fonctionnel ----------------------------------------------

describe("A · création + cycle de vie nominal", () => {
  it("crée une mission 'queued' avec corrélation et version de contrat", async () => {
    const store = new InMemoryMissionStore();
    const m = await createMission(store, auth(), CORR, { request: "  faire quelque chose  " });
    expect(m.state).toBe("queued");
    expect(m.request).toBe("faire quelque chose"); // trim
    expect(m.correlationId).toBe(CORR);
    expect(m.contractVersion).toBe(1);
    expect(m.startedAt).toBeNull();
    expect(m.finishedAt).toBeNull();
  });

  it("est idempotente par clé (pas de doublon, pas de doublon d'événement)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m1 = await createMission(store, a, CORR, { request: "une", idempotencyKey: "k1" });
    const m2 = await createMission(store, a, CORR, { request: "une", idempotencyKey: "k1" });
    expect(m2.id).toBe(m1.id);
    const list = await listMissions(store, a, 50);
    expect(list).toHaveLength(1);
    const history = await getMissionHistory(store, a, m1.id);
    expect(history.filter((e) => e.type === "created")).toHaveLength(1);
  });

  it("parcourt queued → running → completed avec historique d'événements", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    let m = await createMission(store, a, CORR, { request: "x" });
    m = await startMission(store, a, CORR, m.id);
    expect(m.state).toBe("running");
    expect(m.startedAt).not.toBeNull();
    m = await recordTerminal(store, a, CORR, m.id, { state: "completed", result: { ok: true } });
    expect(m.state).toBe("completed");
    expect(m.finishedAt).not.toBeNull();
    expect(m.result).toEqual({ ok: true });
    const history = await getMissionHistory(store, a, m.id);
    expect(history.map((e) => e.toState)).toEqual(expect.arrayContaining(["queued", "running", "completed"]));
  });

  it("marque une mission 'failed' avec erreur structurée, résultat nulle", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    let m = await createMission(store, a, CORR, { request: "x" });
    m = await startMission(store, a, CORR, m.id);
    m = await recordTerminal(store, a, CORR, m.id, { state: "failed", error: { code: "boom", message: "échec" } });
    expect(m.state).toBe("failed");
    expect(m.error).toEqual({ code: "boom", message: "échec" });
    expect(m.result).toBeNull();
  });

  it("annule une mission 'queued' (terminal)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    const c = await cancelMission(store, a, CORR, m.id);
    expect(c.state).toBe("cancelled");
    expect(isTerminal(c.state)).toBe(true);
  });
});

describe("A · machine à états (déterministe)", () => {
  it("autorise les transitions légales et interdit les illégales", () => {
    expect(canTransition("queued", "running")).toBe(true);
    expect(canTransition("running", "completed")).toBe(true);
    expect(canTransition("running", "cancelled")).toBe(true);
    expect(canTransition("queued", "completed")).toBe(false); // ne peut pas sauter running
    expect(canTransition("completed", "running")).toBe(false); // terminal figé
    expect(canTransition("cancelled", "queued")).toBe(false);
  });

  it("#09 — awaiting_approval additif : transitions légales et reprise humaine", () => {
    // non terminal
    expect(isTerminal("awaiting_approval")).toBe(false);
    // garde : queued → awaiting_approval
    expect(canTransition("queued", "awaiting_approval")).toBe(true);
    // reprise humaine : awaiting_approval → running | cancelled | failed
    expect(canTransition("awaiting_approval", "running")).toBe(true);
    expect(canTransition("awaiting_approval", "cancelled")).toBe(true);
    expect(canTransition("awaiting_approval", "failed")).toBe(true);
    // aucune sortie directe vers un succès ; le running reste requis
    expect(canTransition("awaiting_approval", "completed")).toBe(false);
    // aucune resurrection depuis un terminal
    expect(canTransition("completed", "awaiting_approval")).toBe(false);
    expect(canTransition("failed", "awaiting_approval")).toBe(false);
    // les transitions EXISTANTES restent inchangées (non-régression)
    expect(canTransition("queued", "running")).toBe(true);
    expect(canTransition("running", "completed")).toBe(true);
  });

  it("les états terminaux n'ont aucune transition sortante", () => {
    for (const s of MISSION_STATES) {
      if (isTerminal(s)) {
        for (const t of MISSION_STATES) expect(canTransition(s, t)).toBe(false);
      }
    }
  });

  it("assertTransition lève conflict (409) sur une transition interdite", () => {
    try {
      assertTransition("queued", "completed");
      throw new Error("should have thrown");
    } catch (err) {
      expect((err as KernelError).code).toBe("conflict");
      expect((err as KernelError).status).toBe(409);
    }
  });
});

// ---- Campagne C : sécurité / adversarial -----------------------------------

describe("C · isolation inter-tenant et transitions interdites", () => {
  it("404 · lecture d'une mission d'un autre tenant (existence non révélée)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth("tA", "pA");
    const b = auth("tB", "pB");
    const m = await createMission(store, a, CORR, { request: "privé A" });
    await expectErr(getMission(store, b, m.id), "not_found", 404);
  });

  it("404 · démarrage/annulation d'une mission d'un autre tenant", async () => {
    const store = new InMemoryMissionStore();
    const a = auth("tA", "pA");
    const b = auth("tB", "pB");
    const m = await createMission(store, a, CORR, { request: "privé A" });
    await expectErr(startMission(store, b, CORR, m.id), "not_found", 404);
    await expectErr(cancelMission(store, b, CORR, m.id), "not_found", 404);
  });

  it("409 · transition illégale via l'opérateur (completed → running)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    let m = await createMission(store, a, CORR, { request: "x" });
    m = await startMission(store, a, CORR, m.id);
    m = await recordTerminal(store, a, CORR, m.id, { state: "completed" });
    await expectErr(startMission(store, a, CORR, m.id), "conflict", 409);
    await expectErr(cancelMission(store, a, CORR, m.id), "conflict", 409);
  });

  it("409 · compléter sans démarrer (queued → completed interdit)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    await expectErr(recordTerminal(store, a, CORR, m.id, { state: "completed" }), "conflict", 409);
  });

  it("503 · store absent → échec fermé (création et lecture)", async () => {
    await expectErr(createMission(null, auth(), CORR, { request: "x" }), "unavailable", 503);
    await expectErr(getMission(null, auth(), "id"), "unavailable", 503);
  });

  it("CAS · une transition ne mute qu'une fois (fromState obsolète → null)", async () => {
    const store = new InMemoryMissionStore();
    const a = auth();
    const m = await createMission(store, a, CORR, { request: "x" });
    // fromState erroné (queued déjà la bonne valeur ; on tente running→? deux fois)
    const ok = await store.casState({ id: m.id, tenantId: a.tenant.id, fromState: "queued", toState: "running" });
    expect(ok).not.toBeNull();
    const again = await store.casState({ id: m.id, tenantId: a.tenant.id, fromState: "queued", toState: "running" });
    expect(again).toBeNull(); // plus en 'queued' → CAS nulle part → pas de double mutation/événement
  });
});
