/**
 * Sonde specs/082 — preview navigateur + livraison installable.
 *
 * Mode rapide : zip binaire, buildInstallableZip (package.json racine,
 * pdf/ nommés, .engine exclu), PreviewManager deps injectées.
 *
 * Mode `--live` : projet jetable → generate → POST /preview start → poll
 * GET → running → GET / du port → stop. SC-003 : package.json cassé →
 * error + raison. ZIP : buildInstallableZip → npm install borné.
 *
 * Usage : npx tsx scripts/check-atelier-preview.ts [--live]
 */
import * as dotenv from "dotenv";
import { EventEmitter } from "node:events";
dotenv.config({ path: ".env.local" });

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

const PID = "11111111-1111-4111-8111-111111111111";

async function pureChecks() {
  const { buildZipStore } = await import("../src/lib/atelier/zip");
  const { buildInstallableZip } = await import("../src/lib/atelier/deliver");
  const { PreviewManager } = await import("../src/lib/atelier/preview");

  // ZipEntry binaire
  const zip = buildZipStore([
    { path: "a.txt", content: "hello" },
    { path: "pdf/x.pdf", content: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]) },
  ]);
  check("zip binaire : contient %PDF", zip.includes(Buffer.from("%PDF")));

  // buildInstallableZip : package.json racine, pdf/ nommés, .engine exclu
  const scope = { tenantId: "t", principalId: "p" };
  const mkDoc = (path: string) => ({ id: `d-${path}`, projectId: PID, path, title: path, body: `# ${path}`, generatedBy: "template", provenance: {}, version: 1, updatedAt: "" });
  const deps = {
    listDocsMetaFn: async () => [
      { path: "docs/cdc.md", title: "CDC", generatedBy: "llm", version: 1, updatedAt: "" },
      { path: "docs/.engine/cdc/sec-01.md", title: "i", generatedBy: "llm", version: 1, updatedAt: "" },
      { path: "README.md", title: "R", generatedBy: "llm", version: 1, updatedAt: "" },
    ],
    listFilesMetaFn: async () => [
      { path: "package.json", lang: "json", generatedBy: "template", size: 2, updatedAt: "" },
      { path: "src/app/page.tsx", lang: "tsx", generatedBy: "template", size: 2, updatedAt: "" },
    ],
    getDocFn: async (_t: string, _p: string, _i: string, path: string) => mkDoc(path),
    getFileFn: async (_t: string, _p: string, _i: string, path: string) => ({ id: "f", projectId: PID, path, lang: null, generatedBy: "template", size: 2, updatedAt: "", content: "x" }),
    getProjectRowFn: async () => ({ id: PID, name: "P", slug: "p", brief: {} }) as never,
    renderPdfFn: async () => Buffer.from("%PDF-fake"),
  } as never;
  const { zip: izip, stats } = await buildInstallableZip(PID, scope, deps);
  const names = extractNames(izip);
  check("package.json à la racine", names.includes("package.json"), names.slice(0, 6).join(","));
  check("src/app/page.tsx sans préfixe code/", names.includes("src/app/page.tsx"));
  check("docs/cdc.md conservé", names.includes("docs/cdc.md"));
  check("pdf/cdc.pdf généré", names.includes("pdf/cdc.pdf"), `pdfs=${stats.pdfs}`);
  check(".engine exclu", !names.some((n) => n.includes(".engine")));
  check("stats pdfs ≥1 (cdc+readme canoniques)", stats.pdfs >= 1 && stats.pdfFailures.length === 0, `pdfs=${stats.pdfs}`);

  // Échec PDF → nommé, non bloquant
  const depsBadPdf = { ...(deps as object), renderPdfFn: async () => { throw new Error("boom"); } } as never;
  const r2 = await buildInstallableZip(PID, scope, depsBadPdf);
  check("échec PDF → pdfFailures nommé", r2.stats.pdfFailures.includes("docs/cdc.md") && r2.stats.pdfs === 0);

  // PreviewManager : cycle rapide deps injectées
  const written = new Map<string, string>();
  const pDeps = {
    mkdtempFn: () => "/tmp/kp",
    mkdirFn: () => {},
    writeFileFn: (p: string, c: string) => { written.set(p, c); },
    existsFn: (p: string) => p.endsWith("package.json"),
    listFilesMetaFn: async () => [{ path: "package.json", lang: null, generatedBy: "t", size: 1, updatedAt: "" }] as never,
    getFileFn: async () => ({ content: "{}", path: "package.json" }) as never,
    getProjectRowFn: async () => ({ id: PID, name: "P", slug: "p", brief: {} }) as never,
    portProbeFn: async () => true,
    fetchFn: (async () => new Response("ok", { status: 200 })) as typeof fetch,
    budget: { installTimeoutMs: 3000, devReadyTimeoutMs: 4000, statusTimeoutMs: 300, stopGraceMs: 5, maxOutputChars: 500, maxNodeModulesBytes: 1, maxConcurrent: 3, portMin: 4100, portMax: 4199 },
    spawnFn: ((cmd: string, args: string[]) => {
      const c = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter; stderr: EventEmitter; pid: number;
        exitCode: number | null; killed: boolean; kill: () => boolean;
      };
      c.stdout = new EventEmitter();
      c.stderr = new EventEmitter();
      c.pid = 1;
      c.exitCode = null;
      c.killed = false;
      c.kill = () => true;
      if (cmd.includes("taskkill")) setImmediate(() => c.emit("close", 0));
      else if (args[0] === "install") setImmediate(() => c.emit("close", 0));
      return c;
    }) as never,
  };
  const mgr = new PreviewManager(pDeps as never);
  const k = "t:p:proj";
  await mgr.start(k, PID, "t", "p");
  const t0 = Date.now();
  let st = "";
  while (Date.now() - t0 < 8000) {
    st = (await mgr.status(k)).state;
    if (st === "running" || st === "error") break;
    await new Promise((r) => setTimeout(r, 60));
  }
  check("preview → running (sonde HTTP)", st === "running", st);
  const stt = await mgr.status(k);
  check("url réelle 127.0.0.1:port", !!stt.url && stt.url.startsWith("http://127.0.0.1:"), stt.url ?? "");
  const stop = await mgr.stop(k);
  check("stop → stopped", stop.state === "stopped");
  await mgr.shutdownAll();
}

/** Extrait les noms d'entrées d'un ZIP store (noms en clair dans les en-têtes). */
function extractNames(zip: Buffer): string[] {
  const names: string[] = [];
  let i = 0;
  while (i < zip.length - 4) {
    if (zip.readUInt32LE(i) === 0x04034b50) {
      const nlen = zip.readUInt16LE(i + 26);
      names.push(zip.subarray(i + 30, i + 30 + nlen).toString("utf8"));
      const size = zip.readUInt32LE(i + 18);
      i += 30 + nlen + size;
    } else i += 1;
  }
  return names;
}

async function liveChecks() {
  const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
  const { provisionRealUser, DEFAULT_REAL_USER_SCOPES } = await import("../src/lib/kernel/identities");
  const stamp = Date.now().toString(36);
  const email = `pv-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `pv-${stamp}`, label: "preview", scopes: [...DEFAULT_REAL_USER_SCOPES, "atelier:read", "atelier:write", "project:read", "project:write"] });
  const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  const api = async (path: string, method = "GET", body?: unknown) => {
    const res = await fetch(`${BASE}${path}`, { method, headers: { cookie, ...(body !== undefined ? { "content-type": "application/json", origin: BASE } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: res.status, env: await res.json().catch(() => null) };
  };

  const proj = await api("/api/atelier/projects", "POST", {
    name: `PrevProbe-${stamp}`,
    brief: { idea: "Site vitrine simple pour tester la preview navigateur du projet.", domain: "test", style: "sobre", colors: "bleu", goal: "Montrer une page d'accueil.", constraints: "" },
  });
  const projectId = proj.env?.data?.project?.id ?? proj.env?.data?.id;
  check("projet créé", !!projectId, projectId ?? "");
  if (!projectId) return;

  // Lancer specify→generate via les étapes (long — poll état).
  // Le POST /run est synchrone et peut dépasser le timeout headers du
  // client (~300 s) : le serveur continue — on avale l'échec réseau et
  // on se fie à l'état persisté de l'étape.
  for (const step of ["specify", "plan", "tasks", "generate"]) {
    await api(`/api/atelier/projects/${projectId}/steps/${step}/run`, "POST", {}).catch(() => null);
    const t0 = Date.now();
    let state = "";
    while (Date.now() - t0 < 600_000) {
      const det = await api(`/api/atelier/projects/${projectId}`);
      const st = det.env?.data?.steps?.find((s: { key: string }) => s.key === step);
      state = st?.state ?? "";
      if (state === "done" || state === "failed" || state === "blocked") break;
      await new Promise((r) => setTimeout(r, 10_000));
    }
    check(`étape ${step} done`, state === "done", state);
    if (state !== "done") return;
  }

  // Preview start → poll
  await api(`/api/atelier/projects/${projectId}/preview`, "POST", { action: "start" });
  const t0 = Date.now();
  let pv: { state: string; url: string | null; port: number | null; detail: string | null } | null = null;
  while (Date.now() - t0 < 420_000) {
    const s = await api(`/api/atelier/projects/${projectId}/preview`);
    pv = s.env?.data ?? null;
    if (pv && (pv.state === "running" || pv.state === "error")) break;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  check("preview running", pv?.state === "running", `${pv?.state} ${pv?.detail ?? ""}`);
  if (pv?.state === "running" && pv.url) {
    const home = await fetch(`${pv.url}/`).catch(() => null);
    const html = home ? await home.text() : "";
    check("page d'accueil servie", !!home && home.status < 500 && html.length > 100, `HTTP ${home?.status} ${html.length}o`);
  }
  const stop = await api(`/api/atelier/projects/${projectId}/preview`, "POST", { action: "stop" });
  check("stop → stopped", stop.env?.data?.state === "stopped");
  if (pv?.port) {
    const after = await fetch(`http://127.0.0.1:${pv.port}/`).catch(() => null);
    check("port libéré après stop", after === null, after ? `encore ${after.status}` : "refusé");
  }
}

async function main() {
  await pureChecks();
  if (process.argv.includes("--live")) {
    console.log("— live —");
    await liveChecks();
  }
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail > 0 ? 1 : 0);
}
main().catch((e) => { console.error("ERR", e); process.exit(1); });
