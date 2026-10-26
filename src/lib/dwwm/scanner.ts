import fs from "node:fs";
import path from "node:path";
import { DwwmScanResult } from "./types";
import { getDb, isDatabaseConfigured, dwwmModules } from "../db";
import { eq } from "drizzle-orm";
import { BUILTIN_DWWM_COMPETENCIES, queryDwwmKnowledge } from "./competencies";

// Référentiel canonique + recherche pure ré-exportés depuis le module client-sûr
// (compétences & requêtes sont dans ./competencies.ts, sans dépendance Node).
export { BUILTIN_DWWM_COMPETENCIES, queryDwwmKnowledge };

/**
 * Scan du répertoire DWWM (ex: D:\FORMATION\)
 */
export async function scanDwwmDirectory(targetPath?: string): Promise<DwwmScanResult> {
  const dirPath = targetPath || process.env.DWWM_FORMATION_PATH || "D:\\FORMATION\\";
  let isAccessible = false;
  let fileList: string[] = [];

  try {
    if (fs.existsSync(dirPath)) {
      isAccessible = true;
      fileList = listFilesRecursively(dirPath, [".md", ".txt", ".pdf", ".docx", ".json", ".html"]);
    }
  } catch (err) {
    console.warn(`Scan DWWM notice: Répertoire ${dirPath} non accessible (${err}). Utilisation du référentiel canonique.`);
  }

  // Mapper les fichiers trouvés avec les compétences canoniques
  const indexed = BUILTIN_DWWM_COMPETENCIES.map((comp) => {
    const matchedFiles = fileList.filter((f) => {
      const lower = f.toLowerCase();
      return comp.keywords.some((kw) => lower.includes(kw));
    });

    return {
      ...comp,
      referencePaths: matchedFiles.slice(0, 5), // Les 5 premiers fichiers pertinents
    };
  });

  return {
    sourceDirectory: dirPath,
    isAccessible,
    totalFilesFound: fileList.length,
    indexedCompetencies: indexed,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * Synchronisation du référentiel DWWM avec la table Neon si configurée
 */
export async function syncDwwmToDatabase(): Promise<number> {
  if (!isDatabaseConfigured()) return 0;

  try {
    const db = getDb();
    let count = 0;

    for (const comp of BUILTIN_DWWM_COMPETENCIES) {
      const existing = await db.select().from(dwwmModules).where(eq(dwwmModules.code, comp.code)).limit(1);
      if (existing.length === 0) {
        await db.insert(dwwmModules).values({
          code: comp.code,
          activityType: comp.activity,
          title: comp.title,
          description: comp.description,
          criteria: comp.keywords.join(", "),
          references: comp.referencePaths || [],
        });
        count++;
      }
    }

    return count;
  } catch (error) {
    console.error("syncDwwmToDatabase error:", error);
    return 0;
  }
}

function listFilesRecursively(dir: string, allowedExts: string[]): string[] {
  let results: string[] = [];
  try {
    const list = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of list) {
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        results = results.concat(listFilesRecursively(fullPath, allowedExts));
      } else {
        const ext = path.extname(item.name).toLowerCase();
        if (allowedExts.includes(ext)) {
          results.push(fullPath);
        }
      }
    }
  } catch {
    // Ignore les dossiers protégés
  }
  return results;
}
