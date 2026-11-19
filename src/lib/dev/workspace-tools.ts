/**
 * KelyOS — outils dev bornés sur un workspace projet (specs/062 Phase 2).
 *
 * Tout part d'une racine DÉJÀ résolue par `resolveRootForMission`
 * (specs/039 : confinée sous l'atelier, jamais `process.cwd()`).
 * `git` = lecture seule (`status`, `log -1`) via execFile borné.
 * `db schema` = parse des fichiers `.sql` du workspace — aucune connexion
 * base, aucune exécution : on lit le DDL, on ne l'applique pas.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep, basename } from "node:path";
import vm from "node:vm";

const GIT_TIMEOUT_MS = 10_000;
const MAX_SQL_FILES = 40;
const MAX_SQL_BYTES = 512 * 1024;
const MAX_DEPTH = 4;

function runGit(root: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile("git", ["-C", root, ...args], { timeout: GIT_TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: stdout.trim(), err: String(stderr ?? "").trim() });
    });
  });
}

export interface GitStatusResult {
  ok: boolean;
  branch?: string;
  clean?: boolean;
  changed?: number;
  untracked?: number;
  lastCommit?: string;
  error?: string;
}

/** Statut git en lecture seule — `null` fields si pas un dépôt. */
export async function gitStatus(root: string): Promise<GitStatusResult> {
  const inside = await runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.out !== "true") return { ok: false, error: "pas un dépôt git" };
  const [branch, status, log] = await Promise.all([
    runGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
    runGit(root, ["status", "--porcelain=v1", "--branch"]),
    runGit(root, ["log", "-1", "--format=%h %s (%cr)"]),
  ]);
  const lines = status.out.split("\n").filter((l) => l && !l.startsWith("##"));
  return {
    ok: true,
    branch: branch.out || undefined,
    clean: lines.length === 0,
    changed: lines.filter((l) => !l.startsWith("??")).length,
    untracked: lines.filter((l) => l.startsWith("??")).length,
    lastCommit: log.out || undefined,
  };
}

export interface DbTableInfo { table: string; file: string; columns: number }

/** Inventaire des tables déclarées dans les .sql du workspace (lecture seule). */
export function dbSchema(root: string): { ok: boolean; tables: DbTableInfo[]; error?: string } {
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || files.length >= MAX_SQL_FILES) return;
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (files.length >= MAX_SQL_FILES) break;
      if (e.name === "node_modules" || e.name === ".git") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.sql$/i.test(e.name)) {
        try { if (statSync(p).size <= MAX_SQL_BYTES) files.push(p); } catch { /* skip */ }
      }
    }
  };
  walk(root, 0);
  const tables: DbTableInfo[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    let text: string;
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    const re = /create\s+table\s+(?:if\s+not\s+exists\s+)?["'`]?(?:public["'`]?\.)?["'`]?([a-zA-Z_][a-zA-Z0-9_]*)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const name = m[1].toLowerCase();
      if (seen.has(name)) continue;
      seen.add(name);
      // Compte approximatif de colonnes : lignes "col type," dans le corps CREATE TABLE.
      const start = m.index;
      const end = text.indexOf(";", start);
      const body = text.slice(start, end > start ? end : start + 4000);
      const cols = (body.match(/^\s*[a-zA-Z_][a-zA-Z0-9_]*\s+(?:uuid|varchar|text|integer|int|bigint|boolean|bool|timestamp|timestamptz|date|jsonb?|numeric|real|double|serial|vector|smallint|bytea|inet|cidr|macaddr|time|interval|xml|custom)\b/gim) ?? []).length;
      tables.push({ table: name, file: relative(root, f).split(sep).join("/"), columns: cols });
    }
  }
  return { ok: true, tables };
}

/* ─────────── Phase 3 : fichiers, environnements, bac à sable, ops ─────────── */

const MAX_FILE_BYTES = 256 * 1024;
const MAX_LIST_ENTRIES = 500;
const DOCKER_TIMEOUT_MS = 15_000;
const COMPOSE_NAMES = ["compose.yml", "compose.yaml", "docker-compose.yml", "docker-compose.yaml"];

/** Résout `sub` DANS root — refus net des traversées/absolus. */
export function resolveWithin(root: string, sub: string): string | null {
  if (sub.includes("..") || sub.includes("\0")) return null;
  const target = resolve(root, sub);
  const rel = relative(root, target);
  if (rel === "") return target;
  if (rel.startsWith("..") || rel.startsWith(sep) || /^[a-zA-Z]:/.test(rel)) return null;
  return target;
}

export interface FileEntry { name: string; kind: "file" | "dir"; size?: number }

/** Liste bornée d'un dossier du workspace (node_modules/.git exclus). */
export function listDir(root: string, sub = ""): { ok: boolean; entries?: FileEntry[]; error?: string } {
  const dir = resolveWithin(root, sub || ".");
  if (!dir) return { ok: false, error: "chemin hors workspace" };
  try {
    const ents = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.name !== "node_modules" && e.name !== ".git")
      .slice(0, MAX_LIST_ENTRIES)
      .map((e) => ({
        name: e.name,
        kind: (e.isDirectory() ? "dir" : "file") as "dir" | "file",
        size: e.isFile() ? statSync(join(dir, e.name)).size : undefined,
      }));
    return { ok: true, entries: ents };
  } catch {
    return { ok: false, error: "dossier illisible" };
  }
}

/** Lecture bornée d'un fichier texte du workspace. */
export function readTextFile(root: string, sub: string): { ok: boolean; path?: string; content?: string; truncated?: boolean; error?: string } {
  const file = resolveWithin(root, sub);
  if (!file) return { ok: false, error: "chemin hors workspace" };
  try {
    const st = statSync(file);
    if (!st.isFile()) return { ok: false, error: "pas un fichier" };
    if (st.size > MAX_FILE_BYTES) return { ok: false, error: `fichier trop volumineux (> ${MAX_FILE_BYTES / 1024} Ko)` };
    return { ok: true, path: relative(root, file).split(sep).join("/"), content: readFileSync(file, "utf8"), truncated: false };
  } catch {
    return { ok: false, error: "fichier illisible" };
  }
}

function runDocker(args: string[], cwd?: string): Promise<{ ok: boolean; out: string; err: string }> {
  return new Promise((resolveP) => {
    execFile("docker", args, { timeout: DOCKER_TIMEOUT_MS, windowsHide: true, cwd, env: process.env }, (err, stdout, stderr) => {
      resolveP({ ok: !err, out: String(stdout ?? "").trim(), err: String(stderr ?? "").trim() });
    });
  });
}

/** Fichiers compose présents à la racine du workspace. */
export function composeFiles(root: string): string[] {
  return COMPOSE_NAMES.filter((n) => {
    try { return statSync(join(root, n)).isFile(); } catch { return false; }
  });
}

export interface EnvsStatus {
  dockerAvailable: boolean;
  dockerVersion?: string;
  compose: string[];
  containers: { id: string; name: string; status: string; image: string }[];
  error?: string;
}

/** État des environnements : dispo docker + compose files + conteneurs (lecture seule). */
export async function envsStatus(root: string): Promise<EnvsStatus> {
  const version = await runDocker(["version", "--format", "{{.Server.Version}}"]);
  const dockerAvailable = version.ok && !!version.out;
  const containers: EnvsStatus["containers"] = [];
  if (dockerAvailable) {
    // Filtres : conteneurs « kelyos-* » OU projet compose = nom du dossier workspace.
    const ps = await runDocker(["ps", "-a", "--format", "{{.ID}}|{{.Names}}|{{.Status}}|{{.Image}}", "--filter", "name=kelyos", "--filter", `name=${basename(root)}`]);
    for (const line of ps.out.split("\n").filter(Boolean).slice(0, 50)) {
      const [id, name, status, image] = line.split("|");
      if (id) containers.push({ id, name, status, image });
    }
  }
  return {
    dockerAvailable,
    dockerVersion: dockerAvailable ? version.out : undefined,
    compose: composeFiles(root),
    containers,
    error: dockerAvailable ? undefined : (version.err || "docker indisponible"),
  };
}

export type EnvsAction = "up" | "down" | "restart";
const ENVS_ACTIONS: Record<EnvsAction, string[]> = {
  up: ["up", "-d"],
  down: ["down"],
  restart: ["restart"],
};

/**
 * Cycle de vie docker-compose borné : UNIQUEMENT un fichier compose
 * présent dans le workspace, cwd=root, arguments fixes — jamais de
 * commande arbitraire. Timeout 120 s.
 */
export async function envsAction(root: string, action: EnvsAction): Promise<{ ok: boolean; out: string; err?: string }> {
  const compose = composeFiles(root)[0];
  if (!compose) return { ok: false, out: "", err: "aucun fichier compose dans le workspace" };
  const args = ["compose", "-f", join(root, compose), ...ENVS_ACTIONS[action]];
  return new Promise((resolveP) => {
    execFile("docker", args, { timeout: 120_000, windowsHide: true, cwd: root, env: process.env, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolveP({ ok: !err, out: String(stdout ?? "").trim(), err: err ? String(stderr ?? err.message).trim() : undefined });
    });
  });
}

export interface SandboxResult { ok: boolean; output: string; result?: string; error?: string; durationMs: number }

/**
 * Bac à sable JS — même contrat que `code.execute` du kernel :
 * vm isolé, pas de fs/réseau/process, timeout strict.
 */
export function sandboxEval(code: string, timeoutMs = 5_000): SandboxResult {
  const t0 = Date.now();
  const logs: string[] = [];
  const push = (...a: unknown[]) => logs.push(a.map(String).join(" "));
  const sandbox: Record<string, unknown> = {
    console: { log: push, info: push, warn: (...a: unknown[]) => push("⚠", ...a), error: (...a: unknown[]) => push("✗", ...a) },
    Math, JSON, Date, Array, Object, String, Number, Boolean, Map, Set, Promise, RegExp, Error, TypeError,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
  };
  try {
    const script = new vm.Script(code, { filename: "kelyos-sandbox.js" });
    const result = script.runInContext(vm.createContext(sandbox), { timeout: timeoutMs, displayErrors: true });
    return { ok: true, output: logs.join("\n") || "(aucune sortie)", result: result !== undefined ? JSON.stringify(result) : undefined, durationMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, output: logs.join("\n"), error: e instanceof Error ? e.message : String(e), durationMs: Date.now() - t0 };
  }
}

export interface OpsStatus {
  git: GitStatusResult;
  files: number;
  bytes: number;
  compose: string[];
  dockerAvailable: boolean;
}

/** Diagnostic borné : git + stats workspace + compose + dispo docker. */
export async function opsStatus(root: string): Promise<OpsStatus> {
  let files = 0, bytes = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || files > 5000) return;
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else { files++; try { bytes += statSync(p).size; } catch { /* skip */ } }
    }
  };
  walk(root, 0);
  const version = await runDocker(["version", "--format", "{{.Server.Version}}"]);
  return { git: await gitStatus(root), files, bytes, compose: composeFiles(root), dockerAvailable: version.ok && !!version.out };
}
