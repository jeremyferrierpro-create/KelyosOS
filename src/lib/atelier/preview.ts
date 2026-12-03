/**
 * specs/082 T005-T009 — PreviewManager : lance le projet généré dans un
 * navigateur embarqué.
 *
 * - Matérialisation : fichiers `prd_project_files` écrits tels quels dans
 *   `tmpdir/kelyos-preview-<tenant8>-<project8>` (chemins
 *   déjà relatifs à la racine : package.json, src/…).
 * - `npm install --no-audit --no-fund` borné, puis `npm run dev -p <port>`.
 * - État RÉEL : `running` exige processus vivant ET sonde HTTP `/` réussie ;
 *   toute anomalie → `error` + raison nommée (jamais d'état inventé).
 * - Registre en mémoire : un redémarrage serveur = `stopped`, la vérité.
 * - Tout est injectable (spawn/fetch/fs/store) pour les tests.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";

import { KernelError } from "@/lib/kernel/errors";
import { getFile, getProjectRow, listFilesMeta } from "./store";
import { findSecretLike } from "./secrets";

export type PreviewState = "stopped" | "installing" | "starting" | "running" | "error";

export interface PreviewBudget {
  installTimeoutMs: number;
  devReadyTimeoutMs: number;
  statusTimeoutMs: number;
  maxNodeModulesBytes: number;
  maxConcurrent: number;
  portMin: number;
  portMax: number;
  maxOutputChars: number;
  stopGraceMs: number;
}

export const PREVIEW_BUDGET: PreviewBudget = {
  installTimeoutMs: 240_000,
  devReadyTimeoutMs: 60_000,
  statusTimeoutMs: 5_000,
  maxNodeModulesBytes: 400 * 1024 * 1024,
  maxConcurrent: 3,
  portMin: 4100,
  portMax: 4199,
  maxOutputChars: 64_000,
  stopGraceMs: 5_000,
};

export interface PreviewStatus {
  state: PreviewState;
  port: number | null;
  detail: string | null;
  url: string | null;
  installMs: number | null;
}

interface PreviewSession {
  key: string;
  projectId: string;
  dir: string;
  state: PreviewState;
  port: number | null;
  pid: number | null;
  detail: string | null;
  startedAt: string;
  installMs: number | null;
  child: ChildProcess | null;
  installing: Promise<void> | null;
}

export interface PreviewDeps {
  mkdtempFn?: (prefix: string) => string;
  mkdirFn?: (p: string) => void;
  writeFileFn?: (p: string, content: string) => void;
  existsFn?: (p: string) => boolean;
  rmFn?: (p: string, opts?: { recursive?: boolean; force?: boolean }) => void;
  spawnFn?: typeof spawn;
  fetchFn?: typeof fetch;
  listFilesMetaFn?: typeof listFilesMeta;
  getFileFn?: typeof getFile;
  getProjectRowFn?: typeof getProjectRow;
  portProbeFn?: (port: number) => Promise<boolean>;
  /** Taille d'un répertoire en octets (arrêt anticipé au-delà de `cap`). */
  dirSizeFn?: (dir: string, capBytes: number) => number;
  budget?: Partial<PreviewBudget>;
  nowFn?: () => number;
}

const SAFE_PATH = /^[A-Za-z0-9_./@-]+$/;

function assertSafeRelPath(p: string): void {
  if (
    !p || p.length > 300 || p.includes("..") || p.startsWith("/") ||
    p.includes("\\") || /^[A-Za-z]:/.test(p) || !SAFE_PATH.test(p)
  ) {
    throw KernelError.unprocessable(`Chemin de fichier refusé pour la preview : « ${p.slice(0, 60)} »`, {
      reason: "unsafe_path",
    });
  }
}

// npm.cmd exige shell:true sous Windows (Node refuse EINVAL sinon) ;
// sur POSIX, shell reste false — argv passé tel quel, pas d'injection.
const NPM_SHELL = process.platform === "win32";

export class PreviewManager {
  private sessions = new Map<string, PreviewSession>();
  private readonly deps: PreviewDeps;
  private readonly budget: PreviewBudget;

  constructor(deps: PreviewDeps = {}) {
    this.deps = deps;
    this.budget = { ...PREVIEW_BUDGET, ...(deps.budget ?? {}) };
  }

  private key(tenantId: string, principalId: string, projectId: string): string {
    return `${tenantId}:${principalId}:${projectId}`;
  }

  private session(k: string): PreviewSession | undefined {
    return this.sessions.get(k);
  }

  private activeCount(): number {
    return [...this.sessions.values()].filter((s) => s.state !== "stopped" && s.state !== "error").length;
  }

  /** État courant — sonde HTTP réelle quand `running` est revendiqué. */
  async status(k: string): Promise<PreviewStatus> {
    const s = this.session(k);
    if (!s || s.state === "stopped") return { state: "stopped", port: null, detail: null, url: null, installMs: null };
    if (s.state === "running" && s.port) {
      const alive = await this.probe(s.port);
      if (!alive) {
        // Le processus est peut-être mort sans événement capturé — on revérifie.
        if (!s.child || s.child.exitCode !== null || s.child.killed) {
          s.state = "error";
          s.detail = "dev_server_exited";
          return this.snapshot(s);
        }
        // Processus vivant mais HTTP muet : running reste provisoire honnête ?
        // Non — FR-002 : jamais running sans sonde. On dégrade en starting.
        s.state = "starting";
        s.detail = "http_probe_pending";
        return this.snapshot(s);
      }
      return this.snapshot(s);
    }
    return this.snapshot(s);
  }

  private snapshot(s: PreviewSession): PreviewStatus {
    return {
      state: s.state,
      port: s.port,
      detail: s.detail,
      url: s.state === "running" && s.port ? `http://127.0.0.1:${s.port}` : null,
      installMs: s.installMs,
    };
  }

  private async probe(port: number): Promise<boolean> {
    const fetchFn = this.deps.fetchFn ?? fetch;
    try {
      const res = await fetchFn(`http://127.0.0.1:${port}/`, {
        signal: AbortSignal.timeout(this.budget.statusTimeoutMs),
        redirect: "manual",
      });
      return res.status < 500;
    } catch {
      return false;
    }
  }

  /** Port libre dans la plage dédiée — sonde TCP réelle. */
  private async allocatePort(): Promise<number> {
    const probe = this.deps.portProbeFn ?? ((port: number) => new Promise<boolean>((resolve) => {
      const srv = net.createServer();
      srv.once("error", () => resolve(false));
      srv.once("listening", () => srv.close(() => resolve(true)));
      srv.listen(port, "127.0.0.1");
    }));
    for (let p = this.budget.portMin; p <= this.budget.portMax; p += 1) {
      if (await probe(p)) return p;
    }
    throw KernelError.unavailable("Aucun port de preview disponible (plage 4100-4199 occupée).", { reason: "no_port" });
  }

  /** Écrit l'arbre du projet dans le répertoire de preview. */
  private async materialize(s: PreviewSession, tenantId: string, principalId: string): Promise<void> {
    const listFn = this.deps.listFilesMetaFn ?? listFilesMeta;
    const getFn = this.deps.getFileFn ?? getFile;
    const metas = await listFn(tenantId, principalId, s.projectId);
    const mkdir = this.deps.mkdirFn ?? ((p: string) => mkdirSync(p, { recursive: true }));
    const write = this.deps.writeFileFn ?? ((p: string, c: string) => writeFileSync(p, c, "utf8"));
    let count = 0;
    for (const meta of metas) {
      assertSafeRelPath(meta.path);
      const file = await getFn(tenantId, principalId, s.projectId, meta.path);
      if (findSecretLike(file.content)) {
        throw KernelError.unprocessable(`Fichier « ${meta.path} » refusé pour la preview : forme de secret.`, { reason: "secret_detected" });
      }
      const target = path.join(s.dir, meta.path);
      mkdir(path.dirname(target));
      write(target, file.content);
      count += 1;
    }
    if (count === 0) {
      throw KernelError.conflict("Projet sans fichiers générés — lancez d'abord l'étape generate.", { reason: "empty_project" });
    }
    const exists = this.deps.existsFn ?? ((p: string) => existsSync(p));
    if (!exists(path.join(s.dir, "package.json"))) {
      throw KernelError.unprocessable("package.json absent du projet — la preview exige un projet Next.js généré.", { reason: "no_package_json" });
    }
  }

  private tail(text: string): string {
    const clean = findSecretLike(text) ? "[sortie masquée : forme de secret]" : text;
    return clean.slice(-this.budget.maxOutputChars).slice(-500);
  }

  /** npm install borné — état `installing` pendant la promesse. */
  private async install(s: PreviewSession): Promise<void> {
    const spawnFn = this.deps.spawnFn ?? spawn;
    const started = this.deps.nowFn?.() ?? Date.now();
    await new Promise<void>((resolve, reject) => {
      const child = spawnFn(NPM_SHELL ? "npm.cmd" : "npm", ["install", "--no-audit", "--no-fund"], {
        cwd: s.dir,
        env: { ...process.env, CI: "1" },
        shell: NPM_SHELL,
        windowsHide: true,
      });
      let out = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(KernelError.unprocessable("Installation des dépendances expirée (240 s).", { reason: "install_timeout" }));
      }, this.budget.installTimeoutMs);
      child.stdout?.on("data", (d: Buffer) => { out = (out + d.toString()).slice(-this.budget.maxOutputChars); });
      child.stderr?.on("data", (d: Buffer) => { out = (out + d.toString()).slice(-this.budget.maxOutputChars); });
      child.on("error", (e) => { clearTimeout(timer); reject(KernelError.unavailable(`npm introuvable : ${e.message.slice(0, 120)}`, { reason: "spawn_failed" })); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(KernelError.unprocessable(`npm install échoué (code ${code}) : ${this.tail(out)}`, { reason: "install_failed" }));
      });
    });
    s.installMs = (this.deps.nowFn?.() ?? Date.now()) - started;
    // Budget disque (FR-004) : node_modules mesuré, dépassement → erreur nommée.
    const size = this.dirSize(path.join(s.dir, "node_modules"), this.budget.maxNodeModulesBytes + 1);
    if (size > this.budget.maxNodeModulesBytes) {
      throw KernelError.unprocessable(
        `node_modules trop volumineux (${Math.round(size / 1024 / 1024)} Mo > ${Math.round(this.budget.maxNodeModulesBytes / 1024 / 1024)} Mo).`,
        { reason: "node_modules_too_large" },
      );
    }
  }

  /** Parcours borné : s'arrête dès que `capBytes` est dépassé. */
  private dirSize(dir: string, capBytes: number): number {
    const measure = this.deps.dirSizeFn;
    if (measure) return measure(dir, capBytes);
    let total = 0;
    const walk = (d: string): void => {
      if (total > capBytes || !existsSync(d)) return;
      for (const entry of readdirSync(d, { withFileTypes: true })) {
        if (total > capBytes) return;
        const p = path.join(d, entry.name);
        try {
          if (entry.isDirectory()) walk(p);
          else if (entry.isFile()) total += statSync(p).size;
        } catch { /* fichier parti en cours d'écriture — ignoré */ }
      }
    };
    walk(dir);
    return total;
  }

  /** npm run dev sur port dédié — sonde HTTP ≤ devReadyTimeoutMs. */
  private async startDev(s: PreviewSession): Promise<void> {
    if (!s.port) s.port = await this.allocatePort();
    const spawnFn = this.deps.spawnFn ?? spawn;
    const child = spawnFn(NPM_SHELL ? "npm.cmd" : "npm", ["run", "dev", "--", "-p", String(s.port)], {
      cwd: s.dir,
      env: { ...process.env, PORT: String(s.port), BROWSER: "none" },
      shell: NPM_SHELL,
      windowsHide: true,
    });
    s.child = child;
    s.pid = child.pid ?? null;
    let out = "";
    child.stdout?.on("data", (d: Buffer) => { out = (out + d.toString()).slice(-this.budget.maxOutputChars); });
    child.stderr?.on("data", (d: Buffer) => { out = (out + d.toString()).slice(-this.budget.maxOutputChars); });
    child.on("error", () => { /* géré par la sonde */ });
    child.on("exit", (code) => {
      if (s.state === "running" || s.state === "starting") {
        s.state = "error";
        s.detail = `dev_server_exited:${code ?? "?"}`;
        s.child = null;
      }
    });

    // Sonde de readiness bornée.
    const deadline = (this.deps.nowFn?.() ?? Date.now()) + this.budget.devReadyTimeoutMs;
    while ((this.deps.nowFn?.() ?? Date.now()) < deadline) {
      if (child.exitCode !== null) {
        throw KernelError.unprocessable(`Serveur de dev mort au démarrage : ${this.tail(out)}`, { reason: "dev_crashed" });
      }
      if (await this.probe(s.port)) {
        s.state = "running";
        s.detail = null;
        return;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw KernelError.unprocessable(`Serveur de dev muet après ${this.budget.devReadyTimeoutMs / 1000} s : ${this.tail(out)}`, { reason: "dev_timeout" });
  }

  /** Démarre materialize→install→dev. Réponse immédiate ; le client poll status(). */
  async start(k: string, projectId: string, tenantId: string, principalId: string): Promise<PreviewStatus> {
    const existing = this.session(k);
    if (existing && (existing.state === "installing" || existing.state === "starting" || existing.state === "running")) {
      throw KernelError.conflict(`Preview déjà ${existing.state} sur le port ${existing.port ?? "?"}.`, { reason: "preview_busy" });
    }
    if (this.activeCount() >= this.budget.maxConcurrent) {
      throw KernelError.conflict(`Limite de previews simultanées atteinte (${this.budget.maxConcurrent}).`, { reason: "preview_limit" });
    }

    const rowFn = this.deps.getProjectRowFn ?? getProjectRow;
    await rowFn(tenantId, principalId, projectId); // 404 cross-tenant

    const dir = this.deps.mkdtempFn
      ? this.deps.mkdtempFn(path.join(tmpdir(), "kelyos-preview-"))
      : mkdtempSync(path.join(tmpdir(), `kelyos-preview-${tenantId.slice(0, 8)}-${projectId.slice(0, 8)}-`));
    const s: PreviewSession = {
      key: k, projectId, dir, state: "installing", port: null, pid: null,
      detail: null, startedAt: new Date().toISOString(), installMs: null, child: null, installing: null,
    };
    this.sessions.set(k, s);

    // La chaîne tourne en arrière-plan ; status() reflète l'état réel.
    s.installing = (async () => {
      try {
        await this.materialize(s, tenantId, principalId);
        await this.install(s);
        s.state = "starting";
        s.detail = null;
        await this.startDev(s);
      } catch (e) {
        s.state = "error";
        s.detail = e instanceof KernelError
          ? String(e.publicMessage ?? e.message).slice(0, 300)
          : this.tail(`${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`).slice(0, 300) || "preview_failed";
        await this.killChild(s);
      }
    })();
    return this.snapshot(s);
  }

  private async killChild(s: PreviewSession): Promise<void> {
    const child = s.child;
    s.child = null;
    if (!child || child.exitCode !== null) return;
    const kill = () => {
      try {
        if (process.platform === "win32" && child.pid) {
          (this.deps.spawnFn ?? spawn)("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
        } else {
          child.kill("SIGTERM");
        }
      } catch { /* déjà mort */ }
    };
    kill();
    await new Promise((r) => setTimeout(r, this.budget.stopGraceMs));
    if (child.exitCode === null) {
      try { child.kill("SIGKILL"); } catch { /* noop */ }
    }
  }

  async stop(k: string): Promise<PreviewStatus> {
    const s = this.session(k);
    if (!s || s.state === "stopped") return { state: "stopped", port: null, detail: null, url: null, installMs: null };
    await s.installing?.catch(() => {});
    await this.killChild(s);
    s.state = "stopped";
    s.port = null;
    s.detail = null;
    // Répertoire conservé pour relance rapide — nettoyage paresseux hors scope.
    return this.snapshot(s);
  }

  async restart(k: string, projectId: string, tenantId: string, principalId: string): Promise<PreviewStatus> {
    await this.stop(k);
    this.sessions.delete(k);
    return this.start(k, projectId, tenantId, principalId);
  }

  async shutdownAll(): Promise<void> {
    for (const s of this.sessions.values()) {
      await s.installing?.catch(() => {});
      await this.killChild(s);
      s.state = "stopped";
    }
  }
}

/** Instance partagée des routes Next (même processus serveur). */
export const previewManager = new PreviewManager();
