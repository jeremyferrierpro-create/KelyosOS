/**
 * KelyOS kernel — LOT 5 · Moteurs spécialisés.
 *
 * Capacités gouvernées additionnelles :
 * - skill.load    : chargement contrôlé d'un skill depuis la bibliothèque (moindre privilège)
 * - doc.query     : moteur documentaire DWWM (référentiel canonique + scan filesystem)
 * - image.analyze : inspection d'image (métadonnées, format, dimensions) — OCR/vision BLOCKED
 * - code.analyze  : analyse de code (imports, dépendances, structure) en lecture seule
 *
 * Chaque outil passe par le dispatcher gouverné. Les dépendances externes absentes
 * (modèles OCR, services vision) sont explicitement marquées comme indisponibles.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { KernelError } from "./errors";
import { SCOPE } from "./types";
import type { ToolDefinition, ToolRegistry, ToolRunContext } from "./tools";
import { getSkill } from "../catalogue/skills";
import { validateSkillLoad } from "../catalogue/execution";
import { queryDwwmKnowledge, BUILTIN_DWWM_COMPETENCIES } from "../dwwm/competencies";

/* ─────────────────────────── skill.load ─────────────────────────── */

const SkillLoadInput = z
  .object({
    skillId: z.string().min(1).max(100),
    /** L'ID du moteur qui demande le skill (pour le contrôle moindre-privilège). */
    engineId: z.string().min(1).max(100),
  })
  .strict();
type SkillLoadInputT = z.infer<typeof SkillLoadInput>;

/**
 * Charge un skill depuis .agent/skills/ en respectant le contrôle de moindre privilège :
 * le moteur demandeur doit référencer le skill dans le catalogue.
 */
const skillLoad: ToolDefinition<SkillLoadInputT> = {
  id: "skill.load",
  description:
    "Charge le contenu d'un skill depuis la bibliothèque, avec validation catalogue (moindre privilège).",
  inputSchema: SkillLoadInput,
  permissions: [SCOPE.toolExecute],
  risk: "low",
  readOnly: true,
  real: true,
  timeoutMs: 10_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Chargement skill annulé.");

    // 1) L'engineId doit exister dans le catalogue
    const skill = getSkill(input.skillId);
    if (!skill) {
      return {
        tool: "skill.load",
        ok: false,
        error: `Skill "${input.skillId}" introuvable dans l'inventaire catalogue.`,
        skillId: input.skillId,
      };
    }

    // 2) Vérifier que le moteur référence bien ce skill (moindre privilège)
    const isReferencedByEngine = skill.engineRefs.includes(input.engineId);
    const validation = validateSkillLoad(
      { skillId: input.skillId, engineId: input.engineId },
      true, // skill exists in catalogue
      skill.integrity, // VALID | INCOMPLETE | UNREADABLE
      isReferencedByEngine,
    );

    if (!validation.ok) {
      return {
        tool: "skill.load",
        ok: false,
        error: validation.error,
        skillId: input.skillId,
        engineId: input.engineId,
      };
    }

    // 3) Charger le contenu SKILL.md depuis le filesystem.
    // `.agent/skills` est la voie historique ; `.qoder/skills` est le
    // répertoire materialisé par l'adaptateur AIDF/Qoder (le lien
    // `.agent/skills` → `.qoder/skills` a été retiré car il dupliquait
    // chaque skill dans la découverte AIDF et bloquait tout le registre).
    const skillMdPath = [
      path.resolve(ctx.root, ".agent", "skills", input.skillId, "SKILL.md"),
      path.resolve(ctx.root, ".qoder", "skills", input.skillId, "SKILL.md"),
    ].find((p) => fs.existsSync(p));

    if (!skillMdPath) {
      return {
        tool: "skill.load",
        ok: false,
        error: `Fichier SKILL.md introuvable pour "${input.skillId}" (cherché dans .agent/skills/ et .qoder/skills/).`,
        skillId: input.skillId,
      };
    }

    const content = fs.readFileSync(skillMdPath, "utf-8");
    // Limite de sécurité : ne jamais charger plus de 500 KB
    if (content.length > 500_000) {
      throw KernelError.invalidInput(`Skill "${input.skillId}" trop volumineux (${content.length} octets).`);
    }

    return {
      tool: "skill.load",
      real: true,
      ok: true,
      skillId: input.skillId,
      engineId: input.engineId,
      category: skill.category,
      integrity: skill.integrity,
      contentLength: content.length,
      instructions: content.slice(0, 100_000), // Cap returned content at 100 KB
      generatedAt: new Date().toISOString(),
    };
  },
};

/* ─────────────────────────── doc.query ─────────────────────────── */

const DocQueryInput = z
  .object({
    /** Requête de recherche (mots-clés). */
    query: z.string().min(1).max(500),
    /** Filtrer par activité DWWM (optionnel). */
    activity: z.enum(["AT1_FRONT", "AT2_BACK", "METHODOLOGY"]).optional(),
    /** true = inclure le scan filesystem du répertoire source si accessible. */
    includeFileScan: z.boolean().default(false),
  })
  .strict();
type DocQueryInputT = z.infer<typeof DocQueryInput>;

/**
 * Moteur documentaire DWWM gouverné : recherche dans le référentiel canonique de
 * compétences et, si accessible, scanne le répertoire source pour les références.
 */
const docQuery: ToolDefinition<DocQueryInputT> = {
  id: "doc.query",
  description:
    "Moteur documentaire DWWM : recherche dans le référentiel canonique des compétences + scan sources.",
  inputSchema: DocQueryInput,
  permissions: [SCOPE.toolExecute],
  risk: "low",
  readOnly: true,
  real: true,
  timeoutMs: 15_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Requête documentaire annulée.");

    // Query the builtin competency reference
    let results = queryDwwmKnowledge(input.query);

    // Filter by activity if specified
    if (input.activity) {
      results = results.filter((c) => c.activity === input.activity);
    }

    const response: Record<string, unknown> = {
      tool: "doc.query",
      real: true,
      ok: true,
      query: input.query,
      matchedCompetencies: results,
      totalInReference: BUILTIN_DWWM_COMPETENCIES.length,
      matchCount: results.length,
      source: "BUILTIN_DWWM_COMPETENCIES",
    };

    // Optional file scan (only if path is configured and accessible)
    if (input.includeFileScan) {
      const dwwmPath = process.env.DWWM_FORMATION_PATH || "D:\\FORMATION\\";
      try {
        if (fs.existsSync(dwwmPath)) {
          // List relevant files (no content extraction — just paths and metadata)
          const files = listDocumentFiles(dwwmPath, 200);
          const matched = files.filter((f) => {
            const lower = f.toLowerCase();
            return input.query.split(/\s+/).some((kw) => lower.includes(kw.toLowerCase()));
          });
          response.fileScan = {
            directory: dwwmPath,
            accessible: true,
            totalFiles: files.length,
            matchedFiles: matched.slice(0, 20),
          };
        } else {
          response.fileScan = {
            directory: dwwmPath,
            accessible: false,
            note: "Répertoire source non accessible sur cet environnement.",
          };
        }
      } catch {
        response.fileScan = {
          directory: dwwmPath,
          accessible: false,
          error: "Erreur d'accès au répertoire source.",
        };
      }
    }

    // Explicit empty result
    if (results.length === 0) {
      response.note = "Aucune compétence ne correspond à la requête. Élargir les termes ou vérifier le référentiel.";
    }

    response.generatedAt = new Date().toISOString();
    return response;
  },
};

function listDocumentFiles(dir: string, maxFiles: number): string[] {
  const results: string[] = [];
  const allowedExts = [".md", ".txt", ".pdf", ".docx", ".json", ".html"];
  const stack = [dir];
  while (stack.length && results.length < maxFiles) {
    const d = stack.pop()!;
    try {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (allowedExts.includes(path.extname(entry.name).toLowerCase())) {
          results.push(full);
          if (results.length >= maxFiles) break;
        }
      }
    } catch {
      /* skip inaccessible dirs */
    }
  }
  return results;
}

/* ─────────────────────────── image.analyze ─────────────────────────── */

const ImageAnalyzeInput = z
  .object({
    /** Chemin relatif vers l'image dans le périmètre autorisé. */
    subpath: z.string().min(1).max(300),
    /** Opérations à effectuer. */
    // Geste E du 08/11/2026 — les deux capacités SÉMANTIQUES rejoignent la liste fermée de la chaîne vision
    // (`src/lib/vision/chain.ts`). Une capacité sans modèle est refusée NOMMÉMENT (`vision_model_unavailable`),
    // jamais rendue comme une métadonnée déguisée en analyse.
    operations: z.array(z.enum(["metadata", "dimensions", "format", "describe", "ocr"])).default(["metadata", "dimensions", "format"]),
  })
  .strict();
type ImageAnalyzeInputT = z.infer<typeof ImageAnalyzeInput>;

/**
 * Inspecte une image dans le périmètre autorisé : extrait les métadonnées réelles
 * (taille, format, dimensions via header parsing). L'analyse sémantique (OCR,
 * vision model) reste BLOCKED — aucun modèle local disponible.
 */
const imageAnalyze: ToolDefinition<ImageAnalyzeInputT> = {
  id: "image.analyze",
  description:
    "Inspection d'image : métadonnées, format, dimensions. Analyse sémantique (OCR, vision) = BLOCKED (modèle indisponible).",
  inputSchema: ImageAnalyzeInput,
  permissions: [SCOPE.toolExecute],
  risk: "low",
  readOnly: true,
  real: true,
  timeoutMs: 10_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Analyse image annulée.");

    const root = path.resolve(ctx.root);
    const target = resolveWithinRoot(root, input.subpath);

    if (!fs.existsSync(target)) {
      throw KernelError.notFound(`Image introuvable : ${input.subpath}`);
    }

    const stat = fs.statSync(target);
    if (!stat.isFile()) {
      throw KernelError.invalidInput("La cible n'est pas un fichier.");
    }

    // Limit file size to 20 MB
    if (stat.size > 20 * 1024 * 1024) {
      throw KernelError.invalidInput(`Fichier trop volumineux (${Math.round(stat.size / 1024 / 1024)} MB, max 20 MB).`);
    }

    const ext = path.extname(input.subpath).toLowerCase();
    const supportedFormats = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".bmp"];
    if (!supportedFormats.includes(ext)) {
      throw KernelError.invalidInput(`Format non supporté : "${ext}". Formats acceptés : ${supportedFormats.join(", ")}.`);
    }

    const result: Record<string, unknown> = {
      tool: "image.analyze",
      real: true,
      ok: true,
      subpath: input.subpath,
      sizeBytes: stat.size,
      format: ext.replace(".", ""),
      createdAt: stat.birthtime.toISOString(),
      modifiedAt: stat.mtime.toISOString(),
    };

    // Read header bytes to extract dimensions (PNG, JPEG, GIF, WebP, SVG)
    if (input.operations.includes("dimensions")) {
      const dims = extractDimensions(target, ext);
      if (dims) {
        result.width = dims.width;
        result.height = dims.height;
      } else {
        result.dimensionsNote = "Dimensions non extraites (format partiellement supporté).";
      }
    }

    // Chaîne vision DÉCLARÉE (moteur #11, geste E) : les capacités tenues par lecture d'en-tête le restent, et
    // les deux capacités sémantiques passent par le modèle local — ou rendent un refus NOMMÉ qui dit quoi faire.
    const { analyzeImage } = await import("@/lib/vision/service");
    const sémantiques = input.operations.filter((o) => o === "describe" || o === "ocr");
    const rapport = await analyzeImage(input.operations, {
      metadata: { sizeBytes: stat.size, createdAt: stat.birthtime.toISOString(), modifiedAt: stat.mtime.toISOString() },
      dimensions: result.width !== undefined ? { width: result.width, height: result.height } : null,
      format: ext.replace(".", ""),
      base64: sémantiques.length > 0 ? fs.readFileSync(target).toString("base64") : undefined,
    });
    result.capabilities = rapport.outcomes.map((o) =>
      o.status === "held"
        ? { capability: o.capability, status: "held" }
        : o.status === "unavailable"
          ? { capability: o.capability, status: "unavailable", code: o.code, message: o.message }
          : { capability: o.capability, status: "failed", message: o.message },
    );
    result.visionModel = rapport.model;
    // Compatibilité : `semanticAnalysis` reste rendu, mais il DIT la vérité mesurée au lieu d'un BLOCKED figé.
    result.semanticAnalysis = {
      status: sémantiques.length === 0 ? "not_requested" : rapport.model.ok ? "available" : "unavailable",
      model: rapport.model.model,
      reason: rapport.model.ok ? null : rapport.model.message,
      installCommand: rapport.model.installCommand,
    };

    result.generatedAt = new Date().toISOString();
    return result;
  },
};

/** Extracts image dimensions from file headers without external libraries. */
function extractDimensions(filePath: string, ext: string): { width: number; height: number } | null {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(32);
    fs.readSync(fd, buf, 0, 32, 0);

    // PNG: bytes 16-23 contain width/height
    if (ext === ".png" && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      const header = Buffer.alloc(24);
      fs.readSync(fd, header, 0, 24, 0);
      return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
    }

    // GIF: bytes 6-9 contain width/height (little-endian)
    if (ext === ".gif") {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }

    // BMP: bytes 18-25 contain width/height (little-endian)
    if (ext === ".bmp" && buf[0] === 0x42 && buf[1] === 0x4d) {
      return { width: buf.readInt32LE(18), height: Math.abs(buf.readInt32LE(22)) };
    }

    // SVG: parse from content (text-based)
    if (ext === ".svg") {
      fs.closeSync(fd);
      const content = fs.readFileSync(filePath, "utf-8").slice(0, 2000);
      const wMatch = content.match(/width=["'](\d+)/);
      const hMatch = content.match(/height=["'](\d+)/);
      if (wMatch && hMatch) return { width: parseInt(wMatch[1]), height: parseInt(hMatch[1]) };
      return null;
    }

    // JPEG: scan for SOFn marker
    if (ext === ".jpg" || ext === ".jpeg") {
      const data = fs.readFileSync(filePath);
      let i = 2; // skip SOI marker
      while (i < data.length - 9) {
        if (data[i] === 0xff && data[i + 1] >= 0xc0 && data[i + 1] <= 0xcf) {
          const marker = data[i + 1];
          if (marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) };
          }
        }
        i++;
      }
      return null;
    }

    // ICO: width/height at bytes 6-9 (uint16 LE, 0 means 256)
    if (ext === ".ico") {
      let w = buf.readUInt16LE(6);
      let h = buf.readUInt16LE(8);
      if (w === 0) w = 256;
      if (h === 0) h = 256;
      return { width: w, height: h };
    }

    return null;
  } finally {
    try { fs.closeSync(fd); } catch { /* already closed for SVG */ }
  }
}

/* ─────────────────────────── code.analyze ─────────────────────────── */

const CodeAnalyzeInput = z
  .object({
    /** Chemin relatif vers le fichier ou répertoire à analyser. */
    subpath: z.string().min(1).max(300),
    /** Type d'analyse. */
    analysis: z.enum(["imports", "structure", "complexity"]).default("imports"),
    /** Profondeur max de scan pour un répertoire. */
    maxDepth: z.coerce.number().int().min(1).max(10).default(3),
  })
  .strict();
type CodeAnalyzeInputT = z.infer<typeof CodeAnalyzeInput>;

/**
 * Analyse statique de code : imports, structure de modules, métriques de complexité.
 * Lecture seule, strictement dans le périmètre root.
 */
const codeAnalyze: ToolDefinition<CodeAnalyzeInputT> = {
  id: "code.analyze",
  description:
    "Analyse statique de code (imports, structure, complexité). Lecture seule, périmètre root.",
  inputSchema: CodeAnalyzeInput,
  permissions: [SCOPE.toolExecute],
  risk: "low",
  readOnly: true,
  real: true,
  timeoutMs: 15_000,
  async run(input, ctx: ToolRunContext) {
    if (ctx.signal.aborted) throw KernelError.timeout("Analyse code annulée.");

    const root = path.resolve(ctx.root);
    const target = resolveWithinRoot(root, input.subpath);

    if (!fs.existsSync(target)) {
      throw KernelError.notFound(`Chemin introuvable : ${input.subpath}`);
    }

    const codeExts = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

    if (input.analysis === "imports") {
      const isFile = fs.statSync(target).isFile();
      const files = isFile ? [target] : collectCodeFiles(target, codeExts, input.maxDepth);
      const importMap: Record<string, string[]> = {};
      for (const file of files.slice(0, 100)) {
        if (ctx.signal.aborted) break;
        const content = fs.readFileSync(file, "utf-8");
        const imports = extractImports(content);
        const rel = path.relative(root, file).replace(/\\/g, "/");
        importMap[rel] = imports;
      }
      return {
        tool: "code.analyze",
        analysis: "imports",
        real: true,
        ok: true,
        target: input.subpath,
        filesAnalyzed: Object.keys(importMap).length,
        imports: importMap,
        generatedAt: new Date().toISOString(),
      };
    }

    if (input.analysis === "structure") {
      const isFile = fs.statSync(target).isFile();
      const files = isFile ? [target] : collectCodeFiles(target, codeExts, input.maxDepth);
      const structure = files.slice(0, 200).map((f) => {
        const rel = path.relative(root, f).replace(/\\/g, "/");
        const stat = fs.statSync(f);
        const lines = fs.readFileSync(f, "utf-8").split("\n").length;
        return { path: rel, lines, bytes: stat.size };
      });
      return {
        tool: "code.analyze",
        analysis: "structure",
        real: true,
        ok: true,
        target: input.subpath,
        totalFiles: files.length,
        structure,
        generatedAt: new Date().toISOString(),
      };
    }

    // complexity
    const isFile = fs.statSync(target).isFile();
    const files = isFile ? [target] : collectCodeFiles(target, codeExts, input.maxDepth);
    let totalLines = 0;
    let totalFunctions = 0;
    let totalClasses = 0;
    let totalExports = 0;
    for (const f of files.slice(0, 100)) {
      if (ctx.signal.aborted) break;
      const content = fs.readFileSync(f, "utf-8");
      totalLines += content.split("\n").length;
      totalFunctions += (content.match(/\bfunction\b|\b=>\s/g) || []).length;
      totalClasses += (content.match(/\bclass\s+\w/g) || []).length;
      totalExports += (content.match(/\bexport\b/g) || []).length;
    }
    return {
      tool: "code.analyze",
      analysis: "complexity",
      real: true,
      ok: true,
      target: input.subpath,
      filesScanned: Math.min(files.length, 100),
      metrics: { totalLines, totalFunctions, totalClasses, totalExports },
      generatedAt: new Date().toISOString(),
    };
  },
};

function collectCodeFiles(dir: string, exts: string[], maxDepth: number, depth = 0): string[] {
  if (depth > maxDepth) return [];
  const results: string[] = [];
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") {
        results.push(...collectCodeFiles(full, exts, maxDepth, depth + 1));
      } else if (entry.isFile() && exts.includes(path.extname(entry.name).toLowerCase())) {
        results.push(full);
      }
    }
  } catch { /* skip */ }
  return results;
}

function extractImports(content: string): string[] {
  const imports: string[] = [];
  const patterns = [
    /import\s+.*?\s+from\s+["']([^"']+)["']/g,
    /require\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pat of patterns) {
    let m: RegExpExecArray | null;
    while ((m = pat.exec(content)) !== null) {
      imports.push(m[1]);
    }
  }
  return [...new Set(imports)].sort();
}

/* ─────────────────────────── Shared helper ─────────────────────────── */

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

/* ─────────────────────────── Exports ─────────────────────────── */

/** LOT 5 specialized tools. */
export { skillLoad, docQuery, imageAnalyze, codeAnalyze };
export const SPECIALIZED_TOOLS: ToolDefinition[] = [skillLoad, docQuery, imageAnalyze, codeAnalyze];

/** Registers specialized tools into an existing registry. */
export function registerSpecializedTools(registry: ToolRegistry): ToolRegistry {
  for (const t of SPECIALIZED_TOOLS) registry.set(t.id, t);
  return registry;
}
