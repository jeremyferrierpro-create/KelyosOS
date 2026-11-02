/**
 * KelyOS — Feature 045 (C-124, D-FK-11) · Tests MAGASIN de la garde PAR PAS orchestrée.
 *
 * T009 : câblage de la garde dans `executeOrchestratedMission` — pause `awaiting_approval`,
 *   AUCUN rapport écrit en pause (C4/SM6), AUCUN effet d'outil sur la branche `awaiting`
 *   (C1), empreinte liée AU PAS, fail-closed sans persistance (D8), paliers bas inchangés (C8).
 * T010 : `resumeOrchestratedMission` — reprise qui alimente les `$ref` depuis le journal,
 *   pauses SÉQUENTIELLES (sémantique « par pas »), refus CAS d'une reprise hors attente,
 *   refus sans décision humaine.
 *
 * Ces tests tournent EN MODE MÉMOIRE (aucun DATABASE_URL) : la persistance d'approbation est
 * INJECTÉE via `InMemoryOrchestratedApprovalStore`. La racine d'atelier est simuulée vers
 * `os.tmpdir()` (patron `async-execution.test.ts`) pour que le chemin aille jusqu'à la garde
 * sans dépendre d'un projet provisionné. Les effets réels (`file.write`) sont mesurés sur disque.
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  executeOrchestratedMission,
  resumeOrchestratedMission,
} from "./orchestrated-store";
import { InMemoryOrchestratedApprovalStore } from "./orchestrated-approvalstore";
import type { MissionDef } from "./orchestrator";
import type { AuthContext } from "./types";
import { SCOPE } from "./types";
import { KernelError } from "./errors";

// Racine simulée : les outils d'écriture tombent dans os.tmpdir(), jamais le dépôt Kelyos.
vi.mock("@/lib/workspace/service", () => ({
  resolveRootForMission: async () => {
    const os = await import("node:os");
    return { ok: true, root: os.tmpdir(), relative: "." };
  },
}));

function makeAuth(tenantId = "t-045", principalId = "p-045"): AuthContext {
  const now = new Date().toISOString();
  return {
    tenant: { id: tenantId, slug: tenantId, name: "T", isDemo: true, createdAt: now },
    principal: {
      id: principalId,
      tenantId,
      label: "op",
      kind: "human",
      scopes: [SCOPE.toolExecute, SCOPE.missionWrite],
    } as unknown as AuthContext["principal"],
    session: { id: "s", principalId, tenantId, tokenHash: "h", createdAt: now, expiresAt: null, revokedAt: null },
  };
}

/** Écriture high-risk vers un sous-chemin unique (évite toute collision entre tests). */
function writeFileStep(stepId: string, subpath: string, content = "CONTENU", dependsOn: string[] = []) {
  return { id: stepId, tool: "file.write", args: { subpath, content, createOnly: true }, dependsOn };
}
function defOf(steps: MissionDef["steps"], goal = "045 store test"): MissionDef {
  return { id: crypto.randomUUID(), goal, projectId: "proj-045", steps };
}

/* ════════════════ T009 — garde PAR PAS dans le store ════════════════ */

describe("045 T009 — garde PAR PAS : pause, 0 effet, fail-closed", () => {
  it("pas `high` → pause `awaiting_approval`, AUCUN rapport, AUCUN effet disque, demande `pending` unique", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    const sub = `kelyos-045-pause-${crypto.randomUUID()}.txt`;
    const def = defOf([writeFileStep("s1", sub)]);

    const mission = await executeOrchestratedMission(auth, "corr-pause", def, undefined, undefined, store);

    expect(mission.state).toBe("awaiting_approval");
    expect(mission.report).toBeNull(); // C4 : la pause n'écrit aucun rapport (SM6)

    const rows = await store.listForMission(auth.tenant.id, mission.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("pending");
    expect(rows[0].stepId).toBe("s1");
    expect(rows[0].tool).toBe("file.write");
    expect(rows[0].risk).toBe("high");

    // C1 : l'outil n'a JAMAIS été appelé sur la branche `awaiting` → aucun octet écrit.
    expect(fs.existsSync(path.join(os.tmpdir(), sub))).toBe(false);
  });

  it("empreinte liée AU PAS : approuver s1 ne franchit jamais s2 (mêmes args, empreintes distinctes, pauses séquentielles)", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    const sub = `kelyos-045-perstep-${crypto.randomUUID()}.txt`;
    // Deux pas `high` sur le MÊME fichier (mêmes args) : seule l'empreinte scopée au pas les distingue.
    const def = defOf([writeFileStep("s1", sub, "A"), writeFileStep("s2", sub, "A", ["s1"])]);

    let mission = await executeOrchestratedMission(auth, "corr-perstep", def, undefined, undefined, store);
    expect(mission.state).toBe("awaiting_approval");
    let rows = await store.listForMission(auth.tenant.id, mission.id);
    expect(rows.filter((r) => r.status === "pending").map((r) => r.stepId)).toEqual(["s1"]);

    // Approbation de s1 seulement.
    const s1 = rows.find((r) => r.stepId === "s1")!;
    await store.decide({ id: s1.id, tenantId: auth.tenant.id, decision: "approve", decidedBy: "p2", now: new Date() });

    // Reprise : s1 passe (approuvé), s2 repause — l'approbation de s1 n'a PAS franchi s2.
    mission = await resumeOrchestratedMission(mission.id, auth, store);
    expect(mission.state).toBe("awaiting_approval");
    rows = await store.listForMission(auth.tenant.id, mission.id);
    const pending = rows.filter((r) => r.status === "pending");
    expect(pending).toHaveLength(1);
    expect(pending[0].stepId).toBe("s2");

    // Mêmes args, pas différents → empreintes DISTINCTES (preuve du scopage par pas).
    const h1 = rows.find((r) => r.stepId === "s1")!.argsHash;
    const h2 = rows.find((r) => r.stepId === "s2")!.argsHash;
    expect(h1).not.toBe(h2);
  });

  it("fail-closed (D8) : pas `high` sans persistance injectée (mode mémoire) → refus `unavailable`, la mission ne poursuit pas", async () => {
    const auth = makeAuth();
    const sub = `kelyos-045-failclosed-${crypto.randomUUID()}.txt`;
    const def = defOf([writeFileStep("s1", sub)]);
    // Aucune persistance injectée → `defaultOrchestratedApprovalStore()` = null en mémoire.
    await expect(executeOrchestratedMission(auth, "corr-failclosed", def)).rejects.toThrow(/indisponible/);
    // Le pas à effet n'a jamais été exécuté.
    expect(fs.existsSync(path.join(os.tmpdir(), sub))).toBe(false);
  });

  it("paliers bas inchangés (C8) : mission sans pas `high` s'exécute jusqu'au bout, 0 demande d'approbation", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    const def = defOf([{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }]);

    const mission = await executeOrchestratedMission(auth, "corr-low", def, undefined, undefined, store);
    expect(mission.state).toBe("succeeded");
    expect(mission.report).not.toBeNull();

    const rows = await store.listForMission(auth.tenant.id, mission.id);
    expect(rows).toHaveLength(0); // la garde ne sollicite jamais la base pour un pas `low`
  });
});

/* ════════════════ T010 — reprise après approbation ════════════════ */

describe("045 T010 — resumeOrchestratedMission : reprise, $ref, CAS", () => {
  it("reprise d'un pas approuvé → effet réel écrit, mission `succeeded` avec rapport", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    const sub = `kelyos-045-resume-${crypto.randomUUID()}.txt`;
    const def = defOf([writeFileStep("s1", sub, "OK")]);

    let mission = await executeOrchestratedMission(auth, "corr-resume", def, undefined, undefined, store);
    expect(mission.state).toBe("awaiting_approval");

    const rows = await store.listForMission(auth.tenant.id, mission.id);
    const open = rows.find((r) => r.status === "pending")!;
    await store.decide({ id: open.id, tenantId: auth.tenant.id, decision: "approve", decidedBy: "p2", now: new Date() });

    mission = await resumeOrchestratedMission(mission.id, auth, store);
    expect(mission.state).toBe("succeeded");
    expect(mission.report).not.toBeNull();
    // L'effet a été produit UNIQUEMENT après la décision humaine.
    expect(fs.existsSync(path.join(os.tmpdir(), sub))).toBe(true);
  });

  it("reprise alimente le `$ref` : le pas après pause résout depuis le résultat restauré du journal", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    // s1 = low (s'exécute tout de suite ; sortie `.tool` = "system.info").
    // s2 = high, son subpath vient de `$ref:s1.tool` → "system.info". Pause sur s2.
    const def = defOf([
      { id: "s1", tool: "system.info", args: {}, dependsOn: [] },
      writeFileStep("s2", "$ref:s1.tool", "REF", ["s1"]),
    ]);

    // Le nom attendu est FIXE par construction (c'est le TEST : le sous-chemin vient de la
    // sortie réelle de s1, pas d'une valeur inventée). `file.write` est `createOnly`, donc un
    // résidu d'une passe précédente ferait échouer l'écriture pour « existe déjà » — état
    // `partial`, faux négatif. Ardoire propre avant et après : la mesure dit la vérité sur
    // CE qui s'est passé dans CE test, jamais sur l'ordre de lancement (rejeu T020).
    const ecrit = path.join(os.tmpdir(), "system.info");
    fs.rmSync(ecrit, { force: true });
    try {
      let mission = await executeOrchestratedMission(auth, "corr-ref", def, undefined, undefined, store);
      expect(mission.state).toBe("awaiting_approval");
      const rows = await store.listForMission(auth.tenant.id, mission.id);
      const s2 = rows.find((r) => r.status === "pending")!;
      expect(s2.stepId).toBe("s2");
      await store.decide({ id: s2.id, tenantId: auth.tenant.id, decision: "approve", decidedBy: "p2", now: new Date() });

      // À la reprise, s1 est restauré depuis le journal (`priorResults`) : son `$ref` se résout
      // SANS réexécution. s2 écrit alors le fichier nommé d'après la sortie RÉELLE de s1.
      mission = await resumeOrchestratedMission(mission.id, auth, store);
      expect(mission.state).toBe("succeeded");
      expect(fs.existsSync(ecrit)).toBe(true);
    } finally {
      fs.rmSync(ecrit, { force: true });
    }
  });

  it("reprise refusée si la mission n'est PAS en attente (CAS — équivalent 409)", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    const def = defOf([{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }]);
    const mission = await executeOrchestratedMission(auth, "corr-notawait", def, undefined, undefined, store);
    expect(mission.state).toBe("succeeded"); // jamais mis en pause

    await expect(resumeOrchestratedMission(mission.id, auth, store)).rejects.toThrow(KernelError);
  });

  it("reprise refusée sans aucune décision humaine enregistrée", async () => {
    const auth = makeAuth();
    const store = new InMemoryOrchestratedApprovalStore();
    const sub = `kelyos-045-nogo-${crypto.randomUUID()}.txt`;
    const def = defOf([writeFileStep("s1", sub)]);
    const mission = await executeOrchestratedMission(auth, "corr-nogo", def, undefined, undefined, store);
    expect(mission.state).toBe("awaiting_approval");
    // Personne n'a approuvé : rien à reprendre.
    await expect(resumeOrchestratedMission(mission.id, auth, store)).rejects.toThrow(/approbation/);
    expect(fs.existsSync(path.join(os.tmpdir(), sub))).toBe(false);
  });
});
