/**
 * Feature 011 (#05) — PREUVE D'INTÉGRATION RÉELLE Neon + Ollama (T050–T051).
 *
 * Exerce la MÉMOIRE SÉMANTIQUE (couche #05) contre la base Neon de dev/test et le
 * cerveau local Ollama — AUCUN mock. La couche #05 **délègue intégralement au RAG #22**
 * : on prouve ici que l'abstraction « souvenir » est fidèle et réellement persistée.
 *
 *  1) `rememberMemory` A → fragments RÉELLEMENT vectorisés (768) + persistés dans
 *     `rag_chunks` (#22) ; `memoryId` = `stableDocumentId(tenant, source encodé)` ;
 *  2) IDEMPOTENCE : re-remember MÊME contenu → MÊME `memoryId`, `countDocumentChunks`
 *     STABLE (aucune duplication) ;
 *  3) `recallMemories` A (requête proche) → retrouve le souvenir, `kind`/`tags`
 *     RESTAURÉS depuis `source`, `score > 0` ;
 *  4) ISOLATION : `recallMemories` B ne voit PAS le souvenir de A ; même contenu en B
 *     → `memoryId` DISTINCT (documentId selé par tenant) ;
 *  5) ASSAINISSEMENT : aucune `embedding`/`tenantId`/secret dans la projection rendue.
 *
 * Utilisation : node --env-file=.env.local node_modules/tsx/dist/cli.mjs scripts/verify-memory-live.ts
 * (DATABASE_URL via .env.local ; jamais lu par l'agent). Nettoie les tenants éphémères (cascade rag_chunks).
 */
import { eq, sql } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelTenants, ragChunks } from "../src/lib/db";
import { rememberMemory, recallMemories } from "../src/lib/memory/memory-service";
import { stableDocumentId } from "../src/lib/rag/ingest";
import { countDocumentChunks } from "../src/lib/rag/store";
import { createOllamaProvider } from "../src/lib/planner/providers/ollama";
import { encodeMemorySource, deriveMemoryRef, sanitizeTags } from "../src/lib/memory/memory";

let passed = 0;
let failed = 0;
function ok(msg: string) {
  passed++;
  console.log(`  ✓ ${msg}`);
}
function bad(msg: string) {
  failed++;
  console.error(`  ✗ ${msg}`);
}

async function ensureTenant(db: ReturnType<typeof getDb>, slug: string) {
  const [row] = await db.insert(kernelTenants).values({ slug, name: slug, isDemo: true }).returning();
  return row;
}

async function main() {
  if (!isDatabaseConfigured()) {
    console.error("✗ DATABASE_URL absent/invalide — preuve live impossible.");
    process.exit(1);
  }
  // Gate cerveau : Ollama doit répondre en 768 (sinon la preuve vectorielle n'a pas de sens).
  try {
    const probe = await createOllamaProvider().embed(["ping"]);
    if (!Array.isArray(probe?.[0]) || probe[0].length !== 768) {
      console.error("✗ cerveau local indisponible ou dimension ≠ 768 — preuve live impossible.");
      process.exit(1);
    }
  } catch {
    console.error("✗ cerveau local (Ollama) injoignable — preuve live impossible.");
    process.exit(1);
  }

  const db = getDb();
  const suffix = Math.random().toString(36).slice(2, 8);
  const tA = await ensureTenant(db, `memory-proof-A-${suffix}`);
  const tB = await ensureTenant(db, `memory-proof-B-${suffix}`);

  const content = `La préférence boisson de l'utilisateur est : thé matcha, jamais café. [ref=${suffix}]`;
  const kind = "preference" as const;
  const tags = ["boisson", "matcha"];

  try {
    const expectedSource = encodeMemorySource({ kind, ref: deriveMemoryRef(content), tags: sanitizeTags(tags) });

    // ── PREUVE 1 : remember réellement vectorisé + persisté via #22 ───────────────
    console.log("\n[1] rememberMemory A → fragments vectorisés (768) + persistés dans rag_chunks");
    const r1 = await rememberMemory({ tenantId: tA.id, content, kind, tags });
    if (r1.chunksPersisted <= 0) bad(`chunksPersisted attendu > 0, reçu ${r1.chunksPersisted}`);
    else ok(`${r1.chunksPersisted} fragment(s) persisté(s) via #22`);
    if (r1.embeddingDimension !== 768) bad(`dimension attendue 768, reçu ${r1.embeddingDimension}`);
    else ok("dimension d'embedding réellement 768");
    if (r1.memoryId !== stableDocumentId(tA.id, expectedSource)) bad("memoryId ≠ stableDocumentId(tenant, source encodé) — source non conforme");
    else ok("memoryId = documentId #22 dérivé du `source` encodé (idempotent)");
    const cnt1 = await countDocumentChunks(tA.id, r1.memoryId);
    if (cnt1 !== r1.chunksPersisted) bad(`compte DB attendu ${r1.chunksPersisted}, reçu ${cnt1}`);
    else ok("fragments réellement présents en base (compte DB = chunksPersisted)");

    // ── PREUVE 2 : idempotence (aucune duplication) ───────────────────────────────
    console.log("\n[2] re-remember MÊME contenu → même memoryId, compte stable (pas de duplication)");
    const r2 = await rememberMemory({ tenantId: tA.id, content, kind, tags });
    if (r2.memoryId !== r1.memoryId) bad(`memoryId divergent entre deux appels (${r1.memoryId} vs ${r2.memoryId})`);
    else ok("memoryId identique (empreinte de contenu = clé d'idempotence)");
    const cnt2 = await countDocumentChunks(tA.id, r2.memoryId);
    if (cnt2 !== cnt1) bad(`compte de fragments a DOUBLÉ (${cnt1} → ${cnt2}) — duplication`);
    else ok(`compte de fragments stable (${cnt2}) — upsert #22 sans duplication`);

    // ── PREUVE 3 : recall sémantique fidèle, kind/tags restaurés ──────────────────
    console.log("\n[3] recallMemories A (requête proche) → souvenir retrouvé, métadonnées restaurées");
    const rec = await recallMemories({ tenantId: tA.id, query: "préférence de boisson de l'utilisateur" });
    if (rec.empty || rec.entries.length === 0) bad("rappel attendu non vide (le souvenir est en base)");
    else ok(`rappel : ${rec.entries.length} entrée(s)`);
    const mine = rec.entries.find((e) => e.documentId === r1.memoryId);
    if (!mine) bad("le souvenir mémorisé n'a pas été retrouvé par rappel sémantique");
    else ok("souvenir mémorisé retrouvé (similarité cosinus #22 en vif)");
    if (mine && (mine.kind !== "preference" || mine.tags.join(",") !== "boisson,matcha")) {
      bad(`métadonnées non restaurées (kind=${mine.kind}, tags=${JSON.stringify(mine.tags)})`);
    } else if (mine) ok("kind + tags RESTAURÉS depuis le `source` (projection #05)");
    if (mine && !(mine.score > 0)) bad("score attendu > 0");
    else if (mine) ok(`score de similarité cohérent (${mine.score.toFixed(4)})`);

    // ── PREUVE 4 : isolation tenant (B ne voit rien de A ; memoryId distinct) ──────
    console.log("\n[4] isolation : B ne voit pas le souvenir de A ; même contenu en B → memoryId distinct");
    const recB = await recallMemories({ tenantId: tB.id, query: "préférence de boisson de l'utilisateur" });
    if (recB.entries.some((e) => e.documentId === r1.memoryId)) bad("FUITE : B rappelle le souvenir de A");
    else ok("B ne rappelle AUCUN souvenir de A (filtre tenant SQL #22)");
    const rB = await rememberMemory({ tenantId: tB.id, content, kind, tags });
    if (rB.memoryId === r1.memoryId) bad("FUITE : memoryId identique entre tenants (documentId non salé)");
    else ok("même contenu en B → memoryId DISTINCT (documentId selé par tenant)");
    const [rowB] = await db.select({ n: sql<number>`count(*)::int` }).from(ragChunks).where(eq(ragChunks.tenantId, tB.id));
    if (Number(rowB.n) <= 0) bad("B devrait avoir ses propres fragments après remember");
    else ok("les fragments de B existent sous son seul tenant");

    // ── PREUVE 5 : assainissement de la projection rendue ─────────────────────────
    console.log("\n[5] assainissement : ni embedding, ni tenantId dans la projection");
    const json = JSON.stringify(rec);
    if (json.includes("embedding") || json.includes("tenantId")) bad("FUITE : la projection expose embedding/tenantId");
    else ok("projection mémoire assainie (aucun embedding ni tenantId)");
  } finally {
    try {
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tA.id));
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tB.id));
      const [res] = await db.select({ n: sql<number>`count(*)::int` }).from(ragChunks).where(eq(ragChunks.tenantId, tA.id));
      console.log(`\n· cleanup : tenants éphémères supprimés (cascade rag_chunks) ; résidu A = ${Number(res?.n ?? 0)}.`);
    } catch (e) {
      console.error("· cleanup partiel :", e instanceof Error ? e.message : String(e));
    }
  }

  console.log(`\n${failed === 0 ? "✅" : "❌"} PREUVE LIVE #05 — ${passed} PASS / ${failed} FAIL`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
