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
 * Exécute les tests Vitest du dépôt et rend la VRAIE sortie.
 *
 * Trois choses mesurées par la preuve live feature 020 (T-L) commandent ce code :
 *  1. `npx` est un shim `.cmd` sur Windows : l'invoquer directement en `execFile` y lève
 *     `ENOENT`, donc **un lanceur shell ne peut pas être le chemin gouverné** sur la machine
 *     du développeur. On
 *     relance le CLI Vitest **du dépôt** via le runtime Node déjà en vie
 *     (`process.execPath` + `node_modules/vitest/vitest.mjs`) — aucune dépendance au PATH,
 *     aucun shell, même discipline que `scripts/` et `package.json`.
 *  2. Un échec de **lancement** n'est pas un échec de **test** : l'ancienne version demandait
 *     si la propriété de sortie standard était « présente » sur l'objet erreur — toujours vrai sur
 *     `execFile` (tampons vides) — et
 *     publiait « 0 passed, 0 failed » pour un process jamais démarré — un faux chiffre présenté
 *     comme une mesure (mandat §11.3). La distinction est désormais faite sur la nature de
 *     l'erreur.
 *  3. Vitest écrit son résumé sur **stderr** en mode CI : les comptes se lisent donc sur la
 *     sortie **combinée** (celle qui est persistée et affichée), et une sortie sans ligne de
 *     résumé est dite « non mesurée » plutôt que convertie en zéros.
 *  4. Mesuré aussi : le lanceur **émet des codes d'échappement ANSI** même avec
 *     `FORCE_COLOR=0` dans l'environnement de l'enfant. Sans nettoyage, la ligne de résumé est
 *     illisible (`\u001b[2m Tests \u001b[22m …`) et le compte tombe en « non mesuré » ; ces codes
 *     sont donc ôtés **avant** la lecture et avant la persistance — le texte rendu reste le
 *     texte réel, moins de présentation.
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
    const runner = path.join(root, "node_modules", "vitest", "vitest.mjs");
    if (!fs.existsSync(runner)) {
      throw new KernelError(
        "unavailable",
        "Lanceur de tests local introuvable (node_modules/vitest/vitest.mjs) : aucun test n'a été exécuté.",
      );
    }
    const args = [runner, "run", "--reporter=verbose"];
    if (input.path) {
      // La VALIDATION de périmètre (anti-traversal, chemin absolu interdit) reste faite sur le
      // chemin résolu ; le FILTRE passé à Vitest est le chemin RELATIF en slashs POSIX : Vitest
      // filtre en regex sur des chemins relatifs à la racine, un absolu Windows à anti-obliques
      // ne rapproche rien et « 0 test trouvé » serait alors un faux négatif.
      resolveWithinRoot(root, input.path);
      args.push(input.path.replace(/\\/g, "/"));
    }
    if (input.testNamePattern) {
      args.push("-t", input.testNamePattern);
    }

    const t0 = Date.now();
    let stdout = "";
    let stderr = "";
    let exitCode = 0;
    try {
      const res = await execFileAsync(process.execPath, args, {
        cwd: root,
        timeout: input.timeoutMs,
        signal: ctx.signal,
        maxBuffer: 5 * 1024 * 1024,
        env: { ...process.env, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" },
      });
      stdout = res.stdout;
      stderr = res.stderr;
    } catch (err: unknown) {
      const e = err as {
        code?: unknown; killed?: unknown; signal?: unknown; stdout?: unknown; stderr?: unknown; message?: unknown;
      };
      if (ctx.signal.aborted) throw KernelError.timeout("Exécution de tests interrompue (annulation).");
      if (e.killed || typeof e.signal === "string") {
        throw KernelError.timeout("Exécution de tests interrompue (délai dépassé).");
      }
      // `ENOENT`, `EPERM`, `EACCES`… : le process n'a jamais démarré → échec de LANCEMENT,
      // rendu comme tel. Les tests n'ont pas été exécutés, aucun compte n'est publiable.
      if (typeof e.code === "string") {
        throw new KernelError(
          "unavailable",
          `Le lanceur de tests n'a pas pu démarrer (${String(e.code)}) : aucun test n'a été exécuté.`,
        );
      }
      // Vitest sort 1 quand des tests sont rouges : c'est un RÉSULTAT valide, pas une panne.
      stdout = typeof e.stdout === "string" ? e.stdout : "";
      stderr = typeof e.stderr === "string" ? e.stderr : "";
      exitCode = typeof e.code === "number" ? e.code : 1;
    }
    const durationMs = Date.now() - t0;
    // Codes d'échappement ôtés MESURÉS ici (cf. point 4 ci-dessus) : la lecture des comptes et
    // le texte persisté travaillent sur le même contenu, celui que l'humain relira.
    const output = stripAnsi(stdout + (stderr ? "\n" + stderr : ""));
    const verdict = summarizeVitestRun(output, exitCode);
    return {
      tool: "test.run",
      real: true,
      ok: verdict.ok,
      summary: verdict.summary,
      exitCode,
      countsRead: verdict.countsRead,
      durationMs,
      output: output.slice(-4_000),
    };
  },
};

/**
 * Résumé **pur** d'une exécution de Vitest, lu sur la sortie COMBINÉE (stdout + stderr) : le
 * même texte que celui persisté et affiché. Aucun compte n'est inventé — si la ligne de résumé
 * n'est pas là, le résultat le DIT (`countsRead: false`) au lieu de publier des zéros.
 *
 * Fonction exportée pour être testée sans lancer un process : la logique de lecture est pure,
 * seul le dispatch est I/O.
 */
export interface VitestRunSummary {
  ok: boolean;
  countsRead: boolean;
  summary: string;
}

/**
 * Séquences de contrôle ANSI (CSI/SGR et OSC) — la sortie d'un lanceur réel en charrie,
 * mesuré feature 020 (T-L). Fonction **pure** exportée : la lecture des comptes et le texte
 * persisté passent par le MÊME nettoyage, sinon « 0 test lu » serait un artefact de présentation.
 */
const ANSI_SEQUENCE = /\u001B\[[0-9;?!\/]*[ -\/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_SEQUENCE, "");
}

function countAfter(line: RegExp, output: string): number | null {
  const m = line.exec(output);
  return m ? Number(m[1]) : null;
}

/** Lit `N passed` / `N failed` SUR LA MÊME LIGNE de résumé (ordre d'affichage variable). */
function countsOnLine(label: string, output: string): { passed: number | null; failed: number | null } {
  const m = new RegExp(`^\\s*${label}\\s+(.+)$`, "m").exec(output);
  if (!m) return { passed: null, failed: null };
  const seg = m[1];
  const passed = countAfter(/(\d+) passed/, seg);
  const failed = countAfter(/(\d+) failed/, seg);
  return { passed: passed === null ? null : passed, failed };
}

export function summarizeVitestRun(output: string, exitCode: number): VitestRunSummary {
  const tests = countsOnLine("Tests", output);
  const files = countsOnLine("Test Files", output);
  const countsRead = tests.passed !== null || tests.failed !== null || files.passed !== null || files.failed !== null;
  if (!countsRead) {
    return {
      ok: false,
      countsRead: false,
      summary: `aucun résumé vitest relu (sortie ${output.length} octets, code ${exitCode}) — compte non mesuré`,
    };
  }
  const summary =
    `Tests ${tests.passed ?? 0} passed, ${tests.failed ?? 0} failed · ` +
    `Test Files ${files.passed ?? 0} passed, ${files.failed ?? 0} failed`;
  // Un succès affirmé exige : sortie 0, comptes lus, ZÉRO échoué lu, et aucun `FAIL` dans la
  // sortie (le reporter verbeux marque de ce mot les fichiers en échec).
  const ok =
    exitCode === 0 && (tests.failed ?? 0) === 0 && (files.failed ?? 0) === 0 && !output.includes("FAIL");
  return { ok, countsRead: true, summary };
}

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
 *
 * Ce qui est AFFIRMÉ dans le résultat a été MESURÉ avant l'écriture : `created`/`overwritten`
 * disent ce que le disque disait juste avant (`fs.existsSync`). L'ancien champ rendu était une
 * expression structurellement constante : invariablement vrai, donc menteur sur un écrasement
 * (défaut révélé par la preuve live feature 020, verrouillé depuis par invariant de source).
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

    // Existence jugée AVANT d'écrire : c'est la seule base honnête pour `created`/`overwritten`.
    const existedBefore = fs.existsSync(target);
    if (input.createOnly && existedBefore) {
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
      created: !existedBefore,
      overwritten: existedBefore,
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
