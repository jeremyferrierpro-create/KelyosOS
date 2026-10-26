/**
 * Vérifie que pgvector est opérationnel sur Neon : insertion d'un chunk avec un
 * vecteur, recherche par similarité cosinus (<=>), puis suppression.
 * Usage : npm run verify:pgvector
 */
import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { getDb, isDatabaseConfigured, dwwmChunks } from "../src/lib/db";
import { sql, eq } from "drizzle-orm";

const dim = 1536;
const vec = (fill: number) => "[" + Array.from({ length: dim }, () => fill).join(",") + "]";

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL manquant — rien à vérifier.");
    process.exit(1);
  }
  const db = getDb();
  const marker = "_pgvector_verify";

  // nettoyage résiduel éventuel
  await db.delete(dwwmChunks).where(eq(dwwmChunks.sourcePath, marker));

  const embedding = sql`${vec(0.5)}::vector`;
  await db.insert(dwwmChunks).values({
    sourcePath: marker,
    chunkIndex: 0,
    chunkText: "sonde pgvector",
    tokenCount: 2,
    embedding,
  });
  console.log("[verify] insert vector(1536) OK");

  // recherche cosinus : le nearest neighbor de [0.5...] doit être notre sonde
  const rows = await db
    .select({ sourcePath: dwwmChunks.sourcePath, distance: sql<number>`embedding <=> ${sql`${vec(0.5)}::vector`}` })
    .from(dwwmChunks)
    .orderBy(sql`embedding <=> ${sql`${vec(0.5)}::vector`}`)
    .limit(1);

  if (rows.length === 0 || rows[0].sourcePath !== marker) {
    console.error("[verify] échec cosine search:", rows);
    await db.delete(dwwmChunks).where(eq(dwwmChunks.sourcePath, marker));
    process.exit(1);
  }
  console.log(`[verify] cosine search OK — distance=${rows[0].distance} (attendu ~0)`);

  await db.delete(dwwmChunks).where(eq(dwwmChunks.sourcePath, marker));
  console.log("[verify] cleanup OK — pgvector opérationnel ✅");
}

main().catch((err) => {
  console.error("[verify] échec :", err instanceof Error ? err.message : err);
  process.exit(1);
});
