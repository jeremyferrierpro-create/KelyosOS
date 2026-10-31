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
