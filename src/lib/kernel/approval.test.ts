/**
 * Feature 008 (#09) — tests unitaires du module PUR de classification/empreinte.
 * Sans base, sans réseau, sans LLM : déterminisme vérifié.
 */
import { describe, it, expect } from "vitest";
import {
  riskRequiresApproval,
  gateForTool,
  canonicalizeArgs,
  argsHash,
  approvalTtlMs,
  toolRequiresProjectScope,
  approvalScopeForTool,
} from "./approval";
import { KernelError } from "./errors";

describe("riskRequiresApproval — posture par palier", () => {
  it("low et medium → poursuite automatique", () => {
    expect(riskRequiresApproval("low")).toBe(false);
    expect(riskRequiresApproval("medium")).toBe(false);
  });
  it("high → approbation humaine requise", () => {
    expect(riskRequiresApproval("high")).toBe(true);
  });
});

describe("gateForTool — lit le risk du contrat (générique, pas d'id codé en dur)", () => {
  it("file.write (high, readOnly false) → require_approval", () => {
    const g = gateForTool({ id: "file.write", risk: "high", readOnly: false });
    expect(g.decision).toBe("require_approval");
  });
  it("code.execute (medium) et system.info (low) → auto", () => {
    expect(gateForTool({ id: "code.execute", risk: "medium", readOnly: true }).decision).toBe("auto");
    expect(gateForTool({ id: "system.info", risk: "low", readOnly: true }).decision).toBe("auto");
  });
});

describe("canonicalizeArgs — forme canonique déterministe", () => {
  it("ordre des clés neutre", () => {
    expect(canonicalizeArgs({ a: 1, b: 2 })).toBe(canonicalizeArgs({ b: 2, a: 1 }));
  });
  it("récursif (objets imbriqués triés)", () => {
    expect(canonicalizeArgs({ x: { b: 1, a: 2 }, y: [3, 1, 2] })).toBe(
      canonicalizeArgs({ y: [3, 1, 2], x: { a: 2, b: 1 } }),
    );
  });
  it("null/absent → objet vide", () => {
    expect(canonicalizeArgs(undefined)).toBe("{}");
    expect(canonicalizeArgs(null)).toBe("{}");
  });
  it("refus fail-closed sur structure cyclique", () => {
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    expect(() => canonicalizeArgs(cyc)).toThrow(KernelError);
  });
  it("refus sur arguments trop volumineux", () => {
    const big = { blob: "a".repeat(70 * 1024) };
    expect(() => canonicalizeArgs(big)).toThrow(/volumineux/);
  });
});

describe("argsHash — empreinte liant l'approbation à l'invocation exacte", () => {
  it("mêmes outil+args → même empreinte", () => {
    const h1 = argsHash("file.write", { subpath: "a.txt", content: "x", createOnly: false });
    const h2 = argsHash("file.write", { content: "x", createOnly: false, subpath: "a.txt" });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });
  it("args différents → empreinte différente", () => {
    const a = argsHash("file.write", { subpath: "A" });
    const b = argsHash("file.write", { subpath: "B" });
    expect(a).not.toBe(b);
  });
  it("outil différent, mêmes args → empreinte différente (salage par outil)", () => {
    expect(argsHash("file.write", { x: 1 })).not.toBe(argsHash("other.tool", { x: 1 }));
  });
});

describe("argsHash — scope de projet (039 FR-009, rétro-compatible)", () => {
  const ARGS = { subpath: "a.txt", content: "x", createOnly: false };
  it("SANS scope → empreinte STRICTEMENT identique à l'aujourd'hui (preuves 008/055)", () => {
    // La forme à 2 args est la référence historique : octets d'avant.
    expect(argsHash("file.write", ARGS, undefined)).toBe(argsHash("file.write", ARGS));
    // Un scope entièrement vide ne change PAS l'empreinte non plus.
    expect(argsHash("file.write", ARGS, {})).toBe(argsHash("file.write", ARGS));
    expect(argsHash("file.write", ARGS, { projectId: undefined })).toBe(argsHash("file.write", ARGS));
  });
  it("AVEC projectId → empreinte DIFFÉRENTE du sans-scope (une approbation sans projet ne rejoue pas)", () => {
    const withScope = argsHash("file.write", ARGS, { projectId: "11111111-1111-1111-1111-111111111111" });
    expect(withScope).not.toBe(argsHash("file.write", ARGS));
    expect(withScope).toMatch(/^[0-9a-f]{64}$/);
  });
  it("deux projets distincts, mêmes args → empreintes distinctes (cross-projet non rejouable)", () => {
    const a = argsHash("file.write", ARGS, { projectId: "aaaaaaaa-0000-0000-0000-000000000000" });
    const b = argsHash("file.write", ARGS, { projectId: "bbbbbbbb-0000-0000-0000-000000000000" });
    expect(a).not.toBe(b);
  });
  it("même projectId, mêmes args → même empreinte (déterminisme de la liaison)", () => {
    const p = { projectId: "cccccccc-0000-0000-0000-000000000000" };
    expect(argsHash("file.write", ARGS, p)).toBe(argsHash("file.write", ARGS, { ...p }));
  });
});

describe("approvalScopeForTool / toolRequiresProjectScope — la règle pure", () => {
  it("seul file.write exige le scope de projet", () => {
    expect(toolRequiresProjectScope("file.write")).toBe(true);
    expect(toolRequiresProjectScope("code.execute")).toBe(false);
    expect(toolRequiresProjectScope("system.info")).toBe(false);
  });
  it("file.write AVEC projectId → scope { projectId } ; SANS → undefined (rétro-compat)", () => {
    expect(approvalScopeForTool("file.write", "p1")).toEqual({ projectId: "p1" });
    expect(approvalScopeForTool("file.write", undefined)).toBeUndefined();
    expect(approvalScopeForTool("file.write", null)).toBeUndefined();
    expect(approvalScopeForTool("file.write", "")).toBeUndefined();
  });
  it("un outil hors projet n'a JAMAIS de scope, même avec un projectId", () => {
    expect(approvalScopeForTool("code.execute", "p1")).toBeUndefined();
    expect(approvalScopeForTool("test.write", "p1")).toBeUndefined();
  });
});

describe("approvalTtlMs — échéance fail-closed bornée", () => {
  it("défaut 15 min sans env", () => {
    delete process.env.APPROVAL_TTL_MS;
    expect(approvalTtlMs()).toBe(15 * 60 * 1000);
  });
  it("surcharge bornée à [1 min, 24 h]", () => {
    process.env.APPROVAL_TTL_MS = "5000"; // < 1 min → minoré
    expect(approvalTtlMs()).toBe(60 * 1000);
    process.env.APPROVAL_TTL_MS = "999999999999"; // > 24 h → plafonné
    expect(approvalTtlMs()).toBe(24 * 60 * 60 * 1000);
    process.env.APPROVAL_TTL_MS = "120000"; // 2 min → accepté
    expect(approvalTtlMs()).toBe(120000);
    delete process.env.APPROVAL_TTL_MS;
  });
  it("valeur invalide retombe sur le défaut", () => {
    process.env.APPROVAL_TTL_MS = "non-numeric";
    expect(approvalTtlMs()).toBe(15 * 60 * 1000);
    delete process.env.APPROVAL_TTL_MS;
  });
});
