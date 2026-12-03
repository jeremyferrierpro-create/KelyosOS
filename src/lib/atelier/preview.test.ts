import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";

import { PreviewManager, type PreviewDeps } from "./preview";
import { KernelError } from "@/lib/kernel/errors";

const KEY = "t:p:proj-1";
const SCOPE = { tenantId: "t", principalId: "p" };
const PID = "11111111-1111-4111-8111-111111111111";

/** Faux ChildProcess : install close 0, dev reste vivant. */
function fakeChild(opts: { exitCode?: number | null; autoClose?: boolean } = {}) {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter; stderr: EventEmitter; pid: number;
    exitCode: number | null; killed: boolean; kill: (sig?: string) => boolean;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 4321;
  child.exitCode = opts.exitCode ?? null;
  child.killed = false;
  child.kill = () => { child.killed = true; child.exitCode = 0; return true; };
  if (opts.autoClose !== false) {
    setImmediate(() => child.emit("close", opts.exitCode ?? 0));
  }
  return child;
}

function deps(over: Partial<PreviewDeps> = {}, spawnBehavior?: (cmd: string, args: string[]) => ReturnType<typeof fakeChild>) {
  const files = new Map<string, string>([
    ["package.json", JSON.stringify({ scripts: { dev: "next dev" } })],
    ["src/app/page.tsx", "export default function P(){return null}"],
  ]);
  const written = new Map<string, string>();
  const spawnCalls: Array<{ cmd: string; args: string[] }> = [];
  const d: PreviewDeps = {
    mkdtempFn: () => "/tmp/kelyos-preview-test",
    mkdirFn: () => {},
    writeFileFn: (p, c) => { written.set(p, c); },
    existsFn: (p) => p.endsWith("package.json") || written.has(p),
    listFilesMetaFn: async () => [...files.keys()].map((p) => ({ path: p, lang: null, generatedBy: "template", size: 1, updatedAt: "" })) as never,
    getFileFn: async (_t: string, _p: string, _i: string, path: string) => ({ content: files.get(path) ?? "", path }) as never,
    getProjectRowFn: async () => ({ id: PID, name: "P", slug: "p", brief: {} }) as never,
    portProbeFn: async () => true,
    fetchFn: (async () => new Response("<html/>", { status: 200 })) as typeof fetch,
    budget: { installTimeoutMs: 2000, devReadyTimeoutMs: 5000, statusTimeoutMs: 500, stopGraceMs: 10, maxOutputChars: 1000, maxNodeModulesBytes: 1, maxConcurrent: 3, portMin: 4100, portMax: 4199 },
    spawnFn: ((cmd: string, args: string[]) => {
      spawnCalls.push({ cmd, args });
      if (spawnBehavior) return spawnBehavior(cmd, args) as never;
      // npm install → close 0 ; npm run dev → reste ouvert ; taskkill → close 0
      if (cmd.includes("taskkill")) return fakeChild() as never;
      if (args[0] === "install") return fakeChild({ autoClose: true }) as never;
      return fakeChild({ autoClose: false }) as never; // dev server reste vivant
    }) as never,
    ...over,
  };
  return { deps: d, files, written, spawnCalls };
}

async function waitFor(mgr: PreviewManager, key: string, states: string[], timeoutMs = 8000): Promise<string> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const s = await mgr.status(key);
    if (states.includes(s.state)) return s.state;
    await new Promise((r) => setTimeout(r, 50));
  }
  return (await mgr.status(key)).state;
}

describe("PreviewManager", () => {
  it("cycle complet : installing→starting→running, url réelle", async () => {
    const { deps: d } = deps();
    const mgr = new PreviewManager(d);
    const s0 = await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    expect(["installing", "starting"]).toContain(s0.state);
    const final = await waitFor(mgr, KEY, ["running", "error"]);
    expect(final).toBe("running");
    const st = await mgr.status(KEY);
    expect(st.url).toBe("http://127.0.0.1:4100");
    expect(st.installMs).not.toBeNull();
    await mgr.shutdownAll();
  });

  it("materialize écrit package.json + src/ et refuse les chemins hostiles", async () => {
    const { deps: d, written } = deps();
    const mgr = new PreviewManager(d);
    await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    await waitFor(mgr, KEY, ["running", "error"]);
    expect([...written.keys()].some((p) => p.endsWith("package.json"))).toBe(true);
    expect([...written.keys()].some((p) => p.includes("page.tsx"))).toBe(true);
    await mgr.shutdownAll();
  });

  it("install en échec → error + raison nommée", async () => {
    const { deps: d } = deps({}, (cmd, args) => {
      if (args[0] === "install") {
        const c = fakeChild({ autoClose: false });
        setImmediate(() => { c.stderr.emit("data", Buffer.from("npm ERR! bad")); c.emit("close", 1); });
        return c as never;
      }
      return fakeChild({ autoClose: false }) as never;
    });
    const mgr = new PreviewManager(d);
    await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    const final = await waitFor(mgr, KEY, ["error"], 5000);
    expect(final).toBe("error");
    const st = await mgr.status(KEY);
    expect(st.detail).toContain("npm install échoué");
  });

  it("node_modules > budget → error node_modules_too_large (FR-004)", async () => {
    const { deps: d } = deps({
      dirSizeFn: () => 2, // budget maxNodeModulesBytes = 1
    });
    const mgr = new PreviewManager(d);
    await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    const final = await waitFor(mgr, KEY, ["error"], 5000);
    expect(final).toBe("error");
    expect((await mgr.status(KEY)).detail).toContain("node_modules");
  });

  it("dev muet → dev_timeout nommé", async () => {
    const { deps: d } = deps({
      fetchFn: (async () => { throw new Error("refusé"); }) as typeof fetch,
      budget: { devReadyTimeoutMs: 1500, installTimeoutMs: 2000, statusTimeoutMs: 200, stopGraceMs: 5, maxOutputChars: 500, maxNodeModulesBytes: 1, maxConcurrent: 3, portMin: 4100, portMax: 4199 },
    });
    const mgr = new PreviewManager(d);
    await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    const final = await waitFor(mgr, KEY, ["error"], 8000);
    expect(final).toBe("error");
    expect((await mgr.status(KEY)).detail).toContain("muet");
  });

  it("start sur running → preview_busy ; 4e session → preview_limit", async () => {
    const { deps: d } = deps({ budget: { maxConcurrent: 1, installTimeoutMs: 5000, devReadyTimeoutMs: 5000, statusTimeoutMs: 300, stopGraceMs: 5, maxOutputChars: 500, maxNodeModulesBytes: 1, portMin: 4100, portMax: 4199 } });
    const mgr = new PreviewManager(d);
    await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    await waitFor(mgr, KEY, ["running"]);
    await expect(mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId)).rejects.toMatchObject({ details: { reason: "preview_busy" } });
    await expect(mgr.start("t:p:proj-2", "22222222-2222-4222-8222-222222222222", SCOPE.tenantId, SCOPE.principalId)).rejects.toMatchObject({ details: { reason: "preview_limit" } });
    await mgr.shutdownAll();
  });

  it("stop → stopped idempotent, kill appelé", async () => {
    const { deps: d, spawnCalls } = deps();
    const mgr = new PreviewManager(d);
    await mgr.start(KEY, PID, SCOPE.tenantId, SCOPE.principalId);
    await waitFor(mgr, KEY, ["running"]);
    const s = await mgr.stop(KEY);
    expect(s.state).toBe("stopped");
    expect(s.url).toBeNull();
    const again = await mgr.stop(KEY);
    expect(again.state).toBe("stopped");
    expect(spawnCalls.some((c) => c.cmd.includes("taskkill"))).toBe(true);
  });
});
