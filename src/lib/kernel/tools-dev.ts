/**
 * KelyOS kernel — LOT 4 · Moteurs de développement.
 *
 * Outils serveur gouvernés pour les capacités de construction logicielle :
 * - code.execute : évaluation JavaScript sandboxée (module `vm`, timeout strict)
 * - test.run     : exécution ciblée de vitest sur le dépôt
 * - file.write   : écriture contrôlée dans le périmètre autorisé (root-bounded)
 *
 * Chaque outil respecte le contrat kernel (ToolDefinition) : schéma d'entrée validé,
 * permission scope, niveau de risque, indicateur readOnly/real, timeout, annulation.
 *
 * SÉCURITÉ : aucun de ces outils n'est exposé sans `tool:execute` + les scopes
 * spécifiques déclarés. L'écriture fichier reste strictement confinée au root.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { KernelError } from "./errors";
import { SCOPE } from "./types";
import type { ToolDefinition, ToolRegistry, ToolRunContext } from "./tools";

const execFileAsync = promisify(execFile);

/* ─────────────────────────── code.execute ─────────────────────────── */

const CodeExecuteInput = z
  .object({
    code: z.string().min(1).max(10_000),
    language: z.enum(["javascript"]).default("javascript"),
    timeoutMs: z.coerce.number().int().min(100).max(30_000).default(5_000),
  })
  .strict();
type CodeExecuteInputT = z.infer<typeof CodeExecuteInput>;

/**
 * Évalue du code JavaScript dans un contexte VM isolé (serveur).
 * Pas d'accès réseau, fs, ou process. Timeout strict via vm.runInContext.
 * Retourne la valeur de retour et les logs console capturés.
 */
const codeExecute: ToolDefinition<CodeExecuteInputT> = {
  id: "code.execute",
  description:
    "Évalue du code JavaScript dans un contexte VM sandboxé (serveur). Pas d'accès fs/réseau. Timeout strict.",
  inputSchema: CodeExecuteInput,
  permissions: [SCOPE.toolExecute],
  risk: "medium",
  readOnly: true,
  real: true,
  timeoutMs: 35_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Exécution annulée.");

    const logs: string[] = [];
    const sandbox: Record<string, unknown> = {
      console: {
        log: (...args: unknown[]) => logs.push(args.map(String).join(" ")),
        info: (...args: unknown[]) => logs.push(args.map(String).join(" ")),
        warn: (...args: unknown[]) => logs.push("⚠ " + args.map(String).join(" ")),
        error: (...args: unknown[]) => logs.push("✗ " + args.map(String).join(" ")),
      },
      Math,
      JSON,
      Date,
      Array,
      Object,
      String,
      Number,
      Boolean,
      Map,
      Set,
      Promise,
      RegExp,
      Error,
      TypeError,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      encodeURIComponent,
      decodeURIComponent,
    };

    const context = vm.createContext(sandbox);
    const script = new vm.Script(input.code, { filename: "kelyos-eval.js" });

    const t0 = Date.now();
    try {
      const result = script.runInContext(context, {
        timeout: input.timeoutMs,
        displayErrors: true,
      });
      const durationMs = Date.now() - t0;
      return {
        tool: "code.execute",
        real: true,
        ok: true,
        output: logs.join("\n") || "(aucune sortie)",
        result: result !== undefined ? stringifySafe(result) : undefined,
        durationMs,
        language: input.language,
      };
    } catch (err: unknown) {
      const durationMs = Date.now() - t0;
      const message = err instanceof Error ? err.message : String(err);
      return {
        tool: "code.execute",
        real: true,
        ok: false,
        output: logs.join("\n"),
        error: message,
        durationMs,
        language: input.language,
      };
    }
  },
};

function stringifySafe(v: unknown): string {
  try {
    return typeof v === "object" && v !== null ? JSON.stringify(v, null, 2) : String(v);
  } catch {
    return "[unstringifiable]";
  }
}

/* ─────────────────────────── test.run ─────────────────────────── */

const TestRunInput = z
  .object({
    /** Pattern de fichiers test (relatif à root). Ex: "src/lib/catalogue" */
    path: z.string().max(200).default("").transform((s) => s.trim()),
    /** Filtrer par nom de test (vitest -t) */
    testNamePattern: z.string().max(200).optional(),
    /** Timeout global en ms */
    timeoutMs: z.coerce.number().int().min(5_000).max(120_000).default(60_000),
  })
  .strict();
type TestRunInputT = z.infer<typeof TestRunInput>;

/**
 * Exécute `npx vitest run` sur une cible du dépôt. Lit la VRAIE sortie des tests.
 * Ne fabrique aucun résultat. Échec de test = ok=false dans la sortie.
 */
const testRun: ToolDefinition<TestRunInputT> = {
  id: "test.run",
  description:
    "Exécute les tests Vitest sur le dépôt serveur. Retourne le résumé réel (passés, échoués, durée).",
  inputSchema: TestRunInput,
  permissions: [SCOPE.toolExecute],
  risk: "medium",
  readOnly: true,
  real: true,
  timeoutMs: 130_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Exécution de tests annulée.");

    const root = path.resolve(ctx.root);
    const args = ["vitest", "run", "--reporter=verbose"];
    if (input.path) {
      const target = resolveWithinRoot(root, input.path);
      args.push(target);
    }
    if (input.testNamePattern) {
      args.push("-t", input.testNamePattern);
    }

    const t0 = Date.now();
    try {
      const { stdout, stderr } = await execFileAsync("npx", args, {
        cwd: root,
        timeout: input.timeoutMs,
        signal: ctx.signal,
        maxBuffer: 5 * 1024 * 1024,
        env: { ...process.env, CI: "true", FORCE_COLOR: "0" },
      });
      const durationMs = Date.now() - t0;
      const output = stdout + (stderr ? "\n" + stderr : "");
      const passed = (stdout.match(/(\d+) passed/g) || []).pop() || "0 passed";
      const failed = (stdout.match(/(\d+) failed/g) || []).pop() || "0 failed";
      return {
        tool: "test.run",
        real: true,
        ok: !stdout.includes("FAIL"),
        summary: `${passed}, ${failed}`,
        durationMs,
        output: output.slice(-4_000),
      };
    } catch (err: unknown) {
      const durationMs = Date.now() - t0;
      // vitest exits 1 when tests fail — still a VALID result (not a tool error)
      if (err && typeof err === "object" && "stdout" in err) {
        const e = err as { stdout?: string; stderr?: string };
        const output = (e.stdout || "") + (e.stderr ? "\n" + e.stderr : "");
        const passed = (output.match(/(\d+) passed/g) || []).pop() || "0 passed";
        const failed = (output.match(/(\d+) failed/g) || []).pop() || "0 failed";
        return {
          tool: "test.run",
          real: true,
          ok: false,
          summary: `${passed}, ${failed}`,
          durationMs,
          output: output.slice(-4_000),
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new KernelError("internal", `Échec d'exécution des tests : ${message}`);
    }
  },
};

/* ─────────────────────────── file.write ─────────────────────────── */

const FileWriteInput = z
  .object({
    /** Chemin relatif depuis la racine autorisée */
    subpath: z.string().min(1).max(200),
    /** Contenu à écrire */
    content: z.string().max(500_000),
    /** true = uniquement si le fichier n'existe pas encore (sécurité anti-écrasement) */
    createOnly: z.boolean().default(false),
  })
  .strict();
type FileWriteInputT = z.infer<typeof FileWriteInput>;

/**
 * Écrit un fichier dans le périmètre autorisé (root-bounded).
 * createOnly=true refuse d'écraser un fichier existant.
 * Valide le chemin strictement contre traversal.
 */
const fileWrite: ToolDefinition<FileWriteInputT> = {
  id: "file.write",
  description:
    "Écrit un fichier dans le périmètre autorisé du dépôt. Mode createOnly pour ne jamais écraser.",
  inputSchema: FileWriteInput,
  permissions: [SCOPE.missionWrite],
  risk: "high",
  readOnly: false,
  real: true,
  timeoutMs: 10_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Écriture annulée.");

    const root = path.resolve(ctx.root);
    const target = resolveWithinRoot(root, input.subpath);

    // Refuse d'écrire dans des chemins critiques
    const rel = path.relative(root, target).replace(/\\/g, "/");
    if (rel.startsWith("node_modules") || rel.startsWith(".git")) {
      throw KernelError.forbidden("Écriture interdite dans node_modules/ ou .git/.");
    }

    if (input.createOnly && fs.existsSync(target)) {
      throw KernelError.conflict(`Le fichier existe déjà : ${input.subpath}`);
    }

    // Ensure parent directory exists
    const dir = path.dirname(target);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(target, input.content, "utf-8");
    const stat = fs.statSync(target);

    return {
      tool: "file.write",
      real: true,
      ok: true,
      subpath: input.subpath,
      bytesWritten: stat.size,
      created: !input.createOnly || true,
      generatedAt: new Date().toISOString(),
    };
  },
};

/* ─────────────────────────── Resolves path within root ─────────────────────────── */

function resolveWithinRoot(root: string, subpath: string): string {
  if (path.isAbsolute(subpath)) {
    throw KernelError.invalidInput("Chemin absolu interdit.");
  }
  const target = path.resolve(root, subpath.length ? subpath : ".");
  const rel = path.relative(root, target);
  if (rel === "") return target;
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw KernelError.invalidInput("Chemin hors du périmètre autorisé.");
  }
  return target;
}

/* ─────────────────────────── Dev registry ─────────────────────────── */

/** LOT 4 development tools to be merged into the main registry. */
export const DEV_TOOLS: ToolDefinition[] = [codeExecute, testRun, fileWrite];

/** Merges dev tools into an existing registry (called from buildDefaultRegistry or on-demand). */
export function registerDevTools(registry: ToolRegistry): ToolRegistry {
  for (const t of DEV_TOOLS) registry.set(t.id, t);
  return registry;
}
