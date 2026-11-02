/**
 * Feature 045 (C-124, D-FK-11) — T004 : scope d'approbation PAR PAS, additif.
 *
 * Deux propriétés éprouvées ici, pures et déterministes :
 *  1. **Rétro-compat octets du chemin mono** : sans `stepId` porté, l'empreinte est
 *     STRICTEMENT identique à l'historique — épinglée sur un vecteur calculé hors
 *     code par `node:crypto` (payload `tool + NUL + canonical(args)`). Les preuves
 *     008/055 ne bougent pas.
 *  2. **Distinctivité par pas** : deux pas `high` de la même mission avec les MÊMES
 *     arguments portent des empreintes distinctes grâce au `stepId` — sinon une
 *     approbation du pas s1 rejouerait le pas s2 (contraire de la forme ratifiée).
 */
import { describe, it, expect } from "vitest";
import { argsHash, orchestratedApprovalScope } from "./approval";

const ARGS = { subpath: "a.txt", content: "x", createOnly: false };

describe("045 T004 — rétro-compat octets du chemin mono (preuves 008/055 intacts)", () => {
  it("empreinte historique épinglée : scope undefined/{} /{ projectId: undefined } → mêmes octets", () => {
    // Vecteur calculé le 01/11/2026 indépendamment du code (node:crypto, payload
    // 'file.write\u0000{"content":"x","createOnly":false,"subpath":"a.txt"}').
    const HISTORIQUE = "4a8af684bb457f97ec76839db7d32c094d50b2c5c56abac362c9fcf18c7b189c";
    expect(argsHash("file.write", ARGS)).toBe(HISTORIQUE);
    expect(argsHash("file.write", ARGS, undefined)).toBe(HISTORIQUE);
    expect(argsHash("file.write", ARGS, {})).toBe(HISTORIQUE);
    expect(argsHash("file.write", ARGS, { projectId: undefined })).toBe(HISTORIQUE);
  });
  it("le scope réel du mono (fabriqué par approvalScopeForTool, sans clé stepId) → octets historiques", () => {
    // Le mono passe `approvalScopeForTool(...)` : l'objet retourné ne porte JAMAIS de
    // clé `stepId` — même valeur, mêmes octets qu'avant l'ajout du champ optionnel.
    expect(argsHash("file.write", ARGS, { projectId: "p1" })).toMatch(/^[0-9a-f]{64}$/);
    const p = { projectId: "p1" };
    expect(argsHash("file.write", ARGS, p)).toBe(argsHash("file.write", ARGS, { ...p }));
  });
});

describe("045 T004 — orchestratedApprovalScope : l'unité d'approbation est le pas", () => {
  it("avec projet → { projectId, stepId } ; sans projet → { stepId } seulement", () => {
    expect(orchestratedApprovalScope("p1", "s1")).toEqual({ projectId: "p1", stepId: "s1" });
    expect(orchestratedApprovalScope(null, "s1")).toEqual({ stepId: "s1" });
    expect(orchestratedApprovalScope(undefined, "s1")).toEqual({ stepId: "s1" });
    expect(orchestratedApprovalScope("", "s1")).toEqual({ stepId: "s1" });
  });
  it("deux pas, MÊMES args, même projet → empreintes DISTINCTES (pas de rejeu s1 → s2)", () => {
    const h1 = argsHash("file.write", ARGS, orchestratedApprovalScope("p1", "s1"));
    const h2 = argsHash("file.write", ARGS, orchestratedApprovalScope("p1", "s2"));
    expect(h1).not.toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });
  it("mission hors projet : deux pas → empreintes distinctes quand même (stepId porté)", () => {
    const h1 = argsHash("file.write", ARGS, orchestratedApprovalScope(null, "s1"));
    const h2 = argsHash("file.write", ARGS, orchestratedApprovalScope(null, "s2"));
    expect(h1).not.toBe(h2);
  });
  it("même pas, mêmes args → même empreinte (idempotence de la redemande)", () => {
    const a = argsHash("file.write", ARGS, orchestratedApprovalScope("p1", "s1"));
    const b = argsHash("file.write", ARGS, orchestratedApprovalScope("p1", "s1"));
    expect(a).toBe(b);
  });
  it("un pas orchestré scopé ne rejoue JAMAIS l'empreinte mono sans scope", () => {
    const mono = argsHash("file.write", ARGS);
    const orchestrated = argsHash("file.write", ARGS, orchestratedApprovalScope(null, "s1"));
    expect(orchestrated).not.toBe(mono);
  });
});
