/**
 * KelyOS kernel — tool registry (Phase 3 : premier moteur d'exécution réel).
 *
 * A tool is a REAL, server-side capability the execution engine may invoke inside a
 * mission. Phase 3 registers only local, read-only, verifiable tools so the first
 * end-to-end execution path is genuine without any network, paid service, or write
 * side effect. Nothing here fabricates success: each tool reads actual runtime/filesystem
 * state and throws on failure, which the execution loop records as a `failed` mission.
 *
 * Contract per tool (§5.2): stable id, description, validated input schema, permission
 * scopes, risk level, whether it mutates, whether the result is real, a max duration,
 * and cancellation honored via the AbortSignal passed to `run`.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { KernelError } from "./errors";
import { SCOPE } from "./types";
// LOT 4 / LOT 5 — enregistrements RÉELS. Import STATIQUE : sous ESM (Vitest, runtime Node
// sans `require`), le `require("./tools-dev")` levait une exception silencieusement avalée par
// le `catch` : le registre perdait 7 outils sans que rien ne le dise (constaté feature 017,
// `src/lib/catalogue/evidence.test.ts`). Un registre d'outils ne doit pas être optionnel.
import { DEV_TOOLS } from "./tools-dev";
import { SPECIALIZED_TOOLS } from "./tools-specialized";
import { MAIL_TOOLS } from "./tools-mail";
import { CRM_TOOLS } from "./tools-crm";

/** Server-provided context handed to every tool. `root` is never caller-controlled. */
export interface ToolRunContext {
  signal: AbortSignal;
  /** Read-only boundary for filesystem tools (the server repo root). */
  root: string;
}

export interface ToolDefinition<I = unknown> {
  id: string;
  description: string;
  inputSchema: z.ZodType<I>;
  /** Scopes the principal must hold (in addition to `tool:execute`). */
  permissions: string[];
  risk: "low" | "medium" | "high";
  /** True when the tool performs no writes/side effects. */
  readOnly: boolean;
  /** False only for explicitly-labeled demo tools (never presented as real). */
  real: boolean;
  /** Optional per-tool deadline override (ms); else the runtime default applies. */
  timeoutMs?: number;
  run(input: I, ctx: ToolRunContext): Promise<unknown>;
}

/** Registry is a plain map so tests can build isolated registries. */
export type ToolRegistry = Map<string, ToolDefinition>;

function throwInvalid(msg: string, details?: Record<string, unknown>): never {
  throw KernelError.invalidInput(msg, details);
}

/** Resolves `subpath` strictly inside `root`; rejects absolute/traversal escapes. */
function resolveWithinRoot(root: string, subpath: string): string {
  if (path.isAbsolute(subpath)) throwInvalid("Chemin absolu interdit.");
  const target = path.resolve(root, subpath.length ? subpath : ".");
  const rel = path.relative(root, target);
  if (rel === "") return target; // the root itself
  if (rel.startsWith("..") || path.isAbsolute(rel)) throwInvalid("Chemin hors du périmètre autorisé.");
  return target;
}

/* ────────────────────────────── project.analyze ────────────────────────────── */

const ProjectAnalyzeInput = z
  .object({
    subpath: z.string().max(200).default("").transform((s) => s.trim()),
    maxEntries: z.coerce.number().int().min(1).max(50_000).default(5_000),
  })
  .strict();
type ProjectAnalyzeInputT = z.infer<typeof ProjectAnalyzeInput>;

/**
 * Read-only analysis of the server repository. Walks `root`/`subpath` and returns
 * REAL counts derived from the actual filesystem: file totals, extension histogram,
 * byte volume, and whether canonical project markers are present. Deterministic
 * relative to the checked-out sources; throws if the target is missing/not a dir.
 */
const projectAnalyze: ToolDefinition<ProjectAnalyzeInputT> = {
  id: "project.analyze",
  description: "Analyse en lecture seule d'un répertoire du dépôt serveur (histogramme d'extensions, volume, marqueurs).",
  inputSchema: ProjectAnalyzeInput,
  permissions: [], // covered by tool:execute
  risk: "low",
  readOnly: true,
  real: true,
  async run(input, ctx) {
    const root = path.resolve(ctx.root);
    const target = resolveWithinRoot(root, input.subpath);
    if (!fs.existsSync(target)) throw KernelError.notFound(`Répertoire introuvable : ${input.subpath || "."}`);
    if (!fs.statSync(target).isDirectory()) throwInvalid("La cible n'est pas un répertoire.");

    const byExtension: Record<string, number> = {};
    let fileCount = 0;
    let dirCount = 0;
    let totalBytes = 0;
    let visited = 0;
    const markers: Record<string, boolean> = {
      packageJson: false,
      nextConfig: false,
      srcDir: false,
      readme: false,
    };

    const stack: string[] = [target];
    while (stack.length) {
      if (ctx.signal.aborted) throw KernelError.timeout("Analyse interrompue (délai dépassé).");
      const dir = stack.pop() as string;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue; // unreadable dir → skip (never crash the whole analysis)
      }
      for (const e of entries) {
        if (++visited > input.maxEntries) break;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (full === target && e.name === "src") markers.srcDir = true;
          stack.push(full);
          dirCount++;
        } else if (e.isFile()) {
          const ext = path.extname(e.name).toLowerCase() || "(aucune)";
          byExtension[ext] = (byExtension[ext] ?? 0) + 1;
          fileCount++;
          try {
            totalBytes += fs.statSync(full).size;
          } catch {
            /* size unknown → ignore */
          }
          if (dir === target) {
            if (e.name === "package.json") markers.packageJson = true;
            if (/^next\.config\.(js|mjs|ts)$/.test(e.name)) markers.nextConfig = true;
            if (/^readme(\.md)?$/i.test(e.name)) markers.readme = true;
          }
        }
      }
      if (visited > input.maxEntries) break;
    }

    return {
      tool: "project.analyze",
      real: true,
      rootScanned: target,
      fileCount,
      dirCount,
      totalBytes,
      byExtension,
      markers,
      truncated: visited > input.maxEntries,
      generatedAt: new Date().toISOString(),
    };
  },
};

/* ──────────────────────────────── system.info ──────────────────────────────── */

const SystemInfoInput = z.object({}).strict();

/** Real, read-only runtime facts (platform, node version, host, memory total). */
const systemInfo: ToolDefinition<z.infer<typeof SystemInfoInput>> = {
  id: "system.info",
  description: "Informations d'exécution réelles du serveur (plateforme, version Node, mémoire, uptime).",
  inputSchema: SystemInfoInput,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  async run(_input, ctx) {
    if (ctx.signal.aborted) throw KernelError.timeout("Interrompu (délai dépassé).");
    return {
      tool: "system.info",
      real: true,
      platform: os.platform(),
      arch: os.arch(),
      nodeVersion: process.version,
      cpus: os.cpus().length,
      totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
      freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
      processUptimeSec: Math.round(process.uptime()),
      generatedAt: new Date().toISOString(),
    };
  },
};

/** The production registry. */
export function buildDefaultRegistry(): ToolRegistry {
  const r: ToolRegistry = new Map();
  for (const t of [projectAnalyze, systemInfo] as ToolDefinition[]) r.set(t.id, t);
  // LOT 13: test.sleep gated to non-production
  if (process.env.NODE_ENV !== "production") {
    r.set(testSleep.id, testSleep);
  }
  // LOT 4 — développement (code.execute, test.run, file.write) et LOT 5 — spécialisés
  // (skill.load, doc.query, image.analyze, code.analyze). Aucun `try/catch` : si un module
  // manque, l'échec doit être bruyant, pas un registre amputé.
  for (const t of DEV_TOOLS as ToolDefinition[]) r.set(t.id, t);
  for (const t of SPECIALIZED_TOOLS as ToolDefinition[]) r.set(t.id, t);
  for (const t of MAIL_TOOLS as ToolDefinition[]) r.set(t.id, t);
  for (const t of CRM_TOOLS as ToolDefinition[]) r.set(t.id, t);
  return r;
}

/** Convenience: the tool:execute scope every execution requires, surfaced to callers. */
export const TOOL_EXECUTE_SCOPE = SCOPE.toolExecute;

/* ─────── LOT 12: test utility tool for async E2E ─────── */

const TestSleepInput = z.object({
  durationMs: z.number().int().min(100).max(60_000),
}).strict();

/** Sleeps for a given duration, respecting AbortSignal. For async cancel E2E testing. */
const testSleep: ToolDefinition<z.infer<typeof TestSleepInput>> = {
  id: "test.sleep",
  description: "Utilitaire de test : attend la durée spécifiée (interruptible).",
  inputSchema: TestSleepInput,
  permissions: [],
  risk: "low",
  readOnly: true,
  real: true,
  async run(input, ctx) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ tool: "test.sleep", sleptMs: input.durationMs }), input.durationMs);
      ctx.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(KernelError.timeout("Interrompu par annulation."));
      }, { once: true });
      if (ctx.signal.aborted) {
        clearTimeout(timer);
        reject(KernelError.timeout("Déjà annulé."));
      }
    });
  },
};
