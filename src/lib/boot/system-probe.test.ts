import { describe, it, expect } from "vitest";
import {
  formatGo,
  parseNvidiaSmi,
  voiceStateToDiag,
  collectSystemDiagnostics,
} from "./system-probe";
import type { VoiceProbeResult } from "@/lib/voice/probe";

describe("formatGo", () => {
  it("formate Go et Mio lisiblement", () => {
    expect(formatGo(32 * 1024 ** 3)).toBe("32 Go");
    expect(formatGo(512 * 1024 ** 2)).toBe("512 Mio");
    expect(formatGo(1.5 * 1024 ** 3)).toBe("1.5 Go");
  });
});

describe("parseNvidiaSmi", () => {
  it("parse une ligne CSV nominal", () => {
    const g = parseNvidiaSmi("Quadro P2000, 3188, 5120, 13\n");
    expect(g).toEqual({ name: "Quadro P2000", usedMiB: 3188, totalMiB: 5120, utilPct: 13 });
  });
  it("rejette les sorties vides ou inexploitables", () => {
    expect(parseNvidiaSmi("")).toBeNull();
    expect(parseNvidiaSmi("no devices\n")).toBeNull();
    expect(parseNvidiaSmi("GPU,, , \n")).toBeNull();
  });
  it("prend la première ligne GPU si plusieurs", () => {
    const g = parseNvidiaSmi("A100, 1000, 40000, 5\nH100, 2000, 80000, 7\n");
    expect(g?.name).toBe("A100");
  });
});

describe("voiceStateToDiag", () => {
  const mk = (state: VoiceProbeResult["state"]): VoiceProbeResult => ({ state, detail: "x" });
  it("connected → ok, auth-required → warn, sinon unavailable", () => {
    expect(voiceStateToDiag(mk("connected"))).toBe("ok");
    expect(voiceStateToDiag(mk("auth-required"))).toBe("warn");
    expect(voiceStateToDiag(mk("unavailable"))).toBe("unavailable");
    expect(voiceStateToDiag(mk("declared"))).toBe("unavailable");
  });
});

describe("collectSystemDiagnostics", () => {
  const fakeOs = {
    platform: () => "win32",
    arch: () => "x64",
    release: () => "10.0.22631",
    cpus: () => [{ model: "Intel(R) Core(TM) i7" }],
    totalmem: () => 16 * 1024 ** 3,
    freemem: () => 8 * 1024 ** 3,
  } as unknown as typeof import("node:os");

  it("mesure OS/CPU/RAM réels et VRAM via nvidia-smi injecté", async () => {
    const diags = await collectSystemDiagnostics({
      osImpl: fakeOs,
      execImpl: async () => "Quadro P2000, 3188, 5120, 13\n",
    });
    const byId = new Map(diags.map((d) => [d.id, d]));
    expect(byId.get("sys:os")?.value).toBe("Windows");
    expect(byId.get("sys:cpu")?.detail).toContain("i7");
    expect(byId.get("sys:ram")?.value).toContain("8 Go");
    expect(byId.get("sys:ram")?.detail).toContain("50 %");
    expect(byId.get("sys:vram")?.status).toBe("ok");
    expect(byId.get("sys:vram")?.value).toContain("3188");
  });

  it("nvidia-smi absent → VRAM unavailable, jamais inventée", async () => {
    const diags = await collectSystemDiagnostics({
      osImpl: fakeOs,
      execImpl: async () => { throw new Error("ENOENT"); },
    });
    expect(diags.find((d) => d.id === "sys:vram")?.status).toBe("unavailable");
  });
});
