import fs from "node:fs";
import path from "node:path";
import { DwwmCompetency, DwwmScanResult } from "./types";
import { getDb, isDatabaseConfigured, dwwmModules } from "@/lib/db";
import { eq } from "drizzle-orm";

// Référentiel canonique du Titre Professionnel Développeur Web et Web Mobile (DWWM)
export const BUILTIN_DWWM_COMPETENCIES: DwwmCompetency[] = [
  // Activité-type 1 : Développer la partie front-end d'une application web ou web mobile sécurisée
  {
    code: "AT1-C1",
    activity: "AT1_FRONT",
    title: "Installer et configurer son environnement de travail en fonction du projet web ou web mobile",
    description: "IDE, Git, Node.js, gestionnaires de paquets, linters, extensions et environnement local.",
    keywords: ["git", "environment", "node", "ide", "linter", "setup", "npm", "pnpm", "configuration"],
  },
  {
    code: "AT1-C2",
    activity: "AT1_FRONT",
    title: "Maquetter des interfaces utilisateur web ou web mobile",
    description: "Zoning, wireframes, maquettes interactives, personas, parcours utilisateur, charte graphique.",
    keywords: ["maquettage", "wireframe", "figma", "ui", "ux", "persona", "zoning", "charte"],
  },
  {
    code: "AT1-C3",
    activity: "AT1_FRONT",
    title: "Réaliser des interfaces utilisateur statiques et adaptables",
    description: "HTML5 sémantique, CSS3 moderne, responsive design, mobile-first, grid, flexbox, Tailwind.",
    keywords: ["html", "css", "responsive", "mobile-first", "tailwind", "flexbox", "grid", "integration"],
  },
  {
    code: "AT1-C4",
    activity: "AT1_FRONT",
    title: "Développer la partie dynamique des interfaces utilisateur web ou web mobile",
    description: "JavaScript ES6+, TypeScript, React, composants réactifs, manipulation DOM, requêtes asynchrones.",
    keywords: ["javascript", "typescript", "react", "dynamic", "spa", "state", "fetch", "dom", "async"],
  },
  {
    code: "AT1-C5",
    activity: "AT1_FRONT",
    title: "Optimiser les interfaces utilisateur selon les normes d'accessibilité (RGAA / WCAG) et de référencement (SEO)",
    description: "Accessibilité numérique, 106 critères RGAA, WCAG 2.2, contrastes, navigation clavier, sémantique SEO.",
    keywords: ["accessibilite", "rgaa", "wcag", "a11y", "seo", "contraste", "clavier", "aria", "balisage"],
  },

  // Activité-type 2 : Développer la partie back-end d'une application web ou web mobile sécurisée
  {
    code: "AT2-C1",
    activity: "AT2_BACK",
    title: "Mettre en place une base de données relationnelle ou non relationnelle",
    description: "Modélisation Merise (MCD, MLD, MPD), normalisation 3FN, PostgreSQL, migrations, indexation.",
    keywords: ["merise", "mcd", "mld", "sql", "postgresql", "base de donnees", "schema", "tables", "relations"],
  },
  {
    code: "AT2-C2",
    activity: "AT2_BACK",
    title: "Développer des composants d'accès aux données (ORM / Requêtes SQL)",
    description: "Drizzle ORM, Prisma, requêtes SQL préparées, jointures, transactions, pagination, intégrité.",
    keywords: ["drizzle", "prisma", "orm", "crud", "jointures", "transactions", "repository", "requetes"],
  },
  {
    code: "AT2-C3",
    activity: "AT2_BACK",
    title: "Développer la partie back-end des applications web ou web mobile",
    description: "Architecture d'API RESTful, Route Handlers Next.js, Express/Fastify, middleware, sécurité OWASP.",
    keywords: ["api", "rest", "backend", "routes", "middleware", "express", "nextjs", "server", "architecture"],
  },
  {
    code: "AT2-C4",
    activity: "AT2_BACK",
    title: "Élaborer et mettre en œuvre des composants dans une application de gestion de contenu ou e-commerce",
    description: "Gestion des utilisateurs, authentification, tokens JWT, sessions sécurisées, rôles (RBAC).",
    keywords: ["auth", "jwt", "session", "securite", "rbac", "login", "password", "hashing"],
  },
  {
    code: "AT2-C5",
    activity: "AT2_BACK",
    title: "Vérifier et documenter le code d'une application web ou web mobile",
    description: "Tests unitaires (Vitest/Jest), tests d'intégration, documentation d'API (OpenAPI/Swagger), TDD.",
    keywords: ["tests", "vitest", "tdd", "documentation", "swagger", "openapi", "qa", "couverture"],
  },

  // Méthodologie & Livrables Agence
  {
    code: "MET-C1",
    activity: "METHODOLOGY",
    title: "Cahier des charges, cadrage de projet agence et gestion agile",
    description: "Spécifications fonctionnelles, user stories, critères d'acceptation, chiffrage et planning.",
    keywords: ["cahier des charges", "spec", "agile", "scrum", "user story", "planning", "devis", "agence"],
  },
];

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
 * Recherche de règles ou de compétences DWWM pour guider un agent
 */
export function queryDwwmKnowledge(query: string): DwwmCompetency[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return BUILTIN_DWWM_COMPETENCIES;

  return BUILTIN_DWWM_COMPETENCIES.filter((comp) => {
    const text = `${comp.title} ${comp.description} ${comp.keywords.join(" ")}`.toLowerCase();
    return tokens.some((token) => text.includes(token));
  });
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
