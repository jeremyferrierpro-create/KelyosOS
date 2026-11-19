/**
 * Spec 060 / T040 — politique VRAM (module pur, zéro réseau).
 */
import { describe, it, expect } from "vitest";
import {
  VRAM_ROLE_POLICY,
  VRAM_PERMANENT_BUDGET_MIB,
  assessVram,
  keepAlivePayload,
  type VramRolePolicy,
} from "./vram-budget";

const GPU_TOTAL = 5120;

describe("vram-budget · politique des rôles", () => {
  it("voice/brain résidents GPU, memory CPU, code à la demande", () => {
    expect(VRAM_ROLE_POLICY.voice.residency).toBe("resident");
    expect(VRAM_ROLE_POLICY.voice.model).toBeNull(); // llama-server, pas Ollama
    expect(VRAM_ROLE_POLICY.brain.residency).toBe("resident");
    expect(VRAM_ROLE_POLICY.memory.cpuOnly).toBe(true);
    expect(VRAM_ROLE_POLICY.memory.estMiB).toBe(0); // 0 VRAM — tout en RAM
    expect(VRAM_ROLE_POLICY.code.residency).toBe("on-demand");
    expect(VRAM_ROLE_POLICY.code.keepAliveSec).toBeGreaterThan(0);
    expect(VRAM_ROLE_POLICY.code.keepAliveSec).toBeLessThan(3600);
  });

  it("l'empreinte permanente estimée reste ≤ budget 3,5 Gio", () => {
    const resident = Object.values(VRAM_ROLE_POLICY)
      .filter((p) => p.residency === "resident" && !p.cpuOnly)
      .reduce((s, p) => s + p.estMiB, 0);
    expect(resident).toBeLessThanOrEqual(VRAM_PERMANENT_BUDGET_MIB);
  });

  it("keepAlivePayload : résident = -1, CPU = num_gpu:0", () => {
    expect(keepAlivePayload(VRAM_ROLE_POLICY.brain).keep_alive).toBe("-1");
    const mem = keepAlivePayload(VRAM_ROLE_POLICY.memory);
    expect(mem.keep_alive).toBe("-1");
    expect(mem.options?.num_gpu).toBe(0);
    expect(keepAlivePayload(VRAM_ROLE_POLICY.code).keep_alive).toBe(300);
  });
});

describe("vram-budget · assessVram", () => {
  it("surveillance saine : pas de pression, pas d'éviction", () => {
    const a = assessVram({
      loaded: [], measuredUsedMiB: 3000, gpuTotalMiB: GPU_TOTAL,
    });
    expect(a.pressure).toBe("ok");
    expect(a.evictionOrder).toHaveLength(0);
  });

  it("modèle à la demande chargé → listé évictable, pression warn", () => {
    const a = assessVram({
      loaded: [{ name: "qwen2.5-coder:3b", sizeVramBytes: 1_900 * 1024 * 1024 }],
      measuredUsedMiB: 4500, gpuTotalMiB: GPU_TOTAL,
    });
    expect(a.evictionOrder).toEqual(["qwen2.5-coder:3b"]);
    expect(a.pressure).toBe("warn");
  });

  it("chargement code sans marge + modèle évictable → evict", () => {
    const a = assessVram({
      loaded: [{ name: "qwen2.5-coder:3b", sizeVramBytes: 1 }],
      measuredUsedMiB: 4800, gpuTotalMiB: GPU_TOTAL,
      requestedModel: "other:1b", requestedRole: "code",
    });
    expect(a.pressure).toBe("evict");
    expect(a.evictionOrder[0]).toBe("qwen2.5-coder:3b");
  });

  it("chargement code sans marge + RIEN d'évictable → blocked (jamais de swap silencieux)", () => {
    const a = assessVram({
      loaded: [], measuredUsedMiB: 5000, gpuTotalMiB: GPU_TOTAL,
      requestedModel: "qwen2.5-coder:3b", requestedRole: "code",
    });
    expect(a.pressure).toBe("blocked");
    expect(a.reason).toContain("refusé");
  });

  it("résident dans le budget → ok ; hors budget → warn", () => {
    const policies = {
      ...VRAM_ROLE_POLICY,
      brain: { ...VRAM_ROLE_POLICY.brain, estMiB: 4000 },
    } satisfies Record<string, VramRolePolicy> as never;
    const a = assessVram({
      loaded: [], measuredUsedMiB: 2000, gpuTotalMiB: GPU_TOTAL,
      requestedModel: "qwen3:1.7b", requestedRole: "brain", policies,
    });
    expect(a.pressure).toBe("warn");
    expect(a.reason).toContain("budget");
  });

  it("mesure indisponible → repli honnête sur estimations (ok, pas de crash)", () => {
    const a = assessVram({ loaded: [], measuredUsedMiB: null, gpuTotalMiB: GPU_TOTAL });
    expect(a.pressure).toBe("ok");
    expect(a.reason).toContain("nvidia-smi indisponible");
    expect(a.measuredUsedMiB).toBeNull();
  });

  it("un modèle inconnu chargé est évictable ; un résident ne l'est JAMAIS", () => {
    const a = assessVram({
      loaded: [
        { name: "qwen3:1.7b", sizeVramBytes: 10 },       // brain = résident
        { name: "modèle-inconnu:7b", sizeVramBytes: 20 }, // hors politique
        { name: "qwen2.5-coder:3b", sizeVramBytes: 30 },  // on-demand
      ],
      measuredUsedMiB: 4900, gpuTotalMiB: GPU_TOTAL,
    });
    expect(a.evictionOrder).not.toContain("qwen3:1.7b");
    expect(a.evictionOrder).toEqual(["qwen2.5-coder:3b", "modèle-inconnu:7b"]); // plus gros d'abord
  });
});
