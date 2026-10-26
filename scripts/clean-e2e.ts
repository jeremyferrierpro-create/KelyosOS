/**
 * Nettoie les lignes de test créées par scripts/e2e.mjs dans Neon.
 * Supprime les projets au slug `e2e%` (les artefacts/missions rattachés partent
 * en cascade FK) et les artefacts orphelins marqués « E2E ».
 *
 * Usage : npm run clean:e2e   (DATABASE_URL requis dans .env.local)
 */
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { like } from "drizzle-orm";
import { getDb, isDatabaseConfigured, projects, artifacts } from "../src/lib/db";

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL manquant dans .env.local — rien à nettoyer.");
    process.exit(1);
  }
  const db = getDb();

  // 1) projets e2e (cascade sur artifacts/missions via FK onDelete: cascade)
  const delProjects = await db
    .delete(projects)
    .where(like(projects.slug, "e2e%"))
    .returning({ id: projects.id });

  // 2) artefacts e2e restants (orceau de test du dernier run, title marqué)
  const delArtifacts = await db
    .delete(artifacts)
    .where(like(artifacts.title, "%E2E%"))
    .returning({ id: artifacts.id });

  console.log(`[clean:e2e] projets supprimés   : ${delProjects.length}`);
  console.log(`[clean:e2e] artefacts supprimés  : ${delArtifacts.length}`);

  if (delProjects.length === 0 && delArtifacts.length === 0) {
    console.log("[clean:e2e] rien à supprimer — base propre.");
  } else {
    console.log("[clean:e2e] OK ✅");
  }
}

main().catch((err) => {
  console.error("[clean:e2e] échec :", err instanceof Error ? err.message : err);
  process.exit(1);
});
