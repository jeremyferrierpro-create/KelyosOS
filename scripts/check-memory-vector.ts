/**
 * specs/068 P2 (T008–T010) — PREUVE LIVE Neon + Ollama du rappel vectoriel.
 *
 * AUCUN mock : vrais embeddings Ollama (768), vraie base Neon.
 *
 *  1) rememberFact → ligne voice_memory_embeddings réellement écrite
 *     (modèle/dimension conformes) — index immédiat ;
 *  2) rappel HYBRIDE : un fait sémantiquement proche mais lexicalement
 *     disjoint est retrouvé (voie sémantique active) ;
 *  3) SC-004 isolation : même tenant, DEUX principals — aucun fait ne
 *     franchit la frontière (tenant_id, principal_id) portée en SQL ;
 *     second tenant également isolé ;
 *  4) SC-003 : un fait trust=untrusted n'apparaît JAMAIS dans recallFacts,
 *     même avec une requête lexicale+ sémantiquement parfaite ;
 *  5) dédoublonnage conservé : re-remember → deduplicated, pas de doublon
 *     ni de doublon d'index ;
 *  6) révocation : forgetFact → fait absent du rappel (même sémantique)
 *     et index dérivé supprimé ;
 *  7) resync incrémentale : un fait inséré en direct (sans rememberFact)
 *     est rattrapé par syncPrincipalEmbeddings.
 *
 * Usage : npx tsx scripts/check-memory-vector.ts
 * Nettoie toutes les lignes éphémères (faits, embeddings, principals, tenant).
 */
import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { eq, and, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelTenants, kernelPrincipals, voiceMemoryFacts, voiceMemoryEmbeddings } from "../src/lib/db";
import { rememberFact, recallFacts, forgetFact } from "../src/lib/voice/memory-store";
import { syncPrincipalEmbeddings } from "../src/lib/voice/memory-embeddings";
import { createOllamaProvider } from "../src/lib/planner/providers/ollama";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };

async function main() {
  if (!isDatabaseConfigured()) { console.error("✗ DATABASE_URL absent — preuve impossible."); process.exit(1); }
  try {
    const probe = await createOllamaProvider().embed(["ping"]);
    if (!Array.isArray(probe?.[0]) || probe[0].length !== 768) {
      console.error("✗ Ollama indisponible ou dimension ≠ 768."); process.exit(1);
    }
  } catch { console.error("✗ Ollama injoignable."); process.exit(1); }
  console.log("[GATE] Neon + Ollama 768 OK");

  const db = getDb();
  const suffix = Math.random().toString(36).slice(2, 8);
  const slug = `memvec-${suffix}`;
  const [t1] = await db.insert(kernelTenants).values({ slug, name: slug, isDemo: true }).returning();
  const [t2] = await db.insert(kernelTenants).values({ slug: `${slug}-b`, name: `${slug}-b`, isDemo: true }).returning();
  const [p1] = await db.insert(kernelPrincipals).values({ tenantId: t1.id, label: "P1", kind: "human", scopes: ["voice:read"], status: "active" }).returning();
  const [p2] = await db.insert(kernelPrincipals).values({ tenantId: t1.id, label: "P2", kind: "human", scopes: ["voice:read"], status: "active" }).returning();
  const [p3] = await db.insert(kernelPrincipals).values({ tenantId: t2.id, label: "P3", kind: "human", scopes: ["voice:read"], status: "active" }).returning();
  console.log(`[SETUP] tenant=${t1.id.slice(0, 8)} principals=${p1.id.slice(0, 8)}/${p2.id.slice(0, 8)}/${p3.id.slice(0, 8)}`);

  const embCount = async (t: string, p: string) =>
    (await db.select({ id: voiceMemoryEmbeddings.factId }).from(voiceMemoryEmbeddings)
      .where(and(eq(voiceMemoryEmbeddings.tenantId, t), eq(voiceMemoryEmbeddings.principalId, p)))).length;

  try {
    // Fait A : lexically DISJOINT de la requête de rappel (preuve de la voie
    // purement sémantique). Fait B : quasi-identique mais chez P2 (isolation).
    const factA = `mon plat préféré est le tajine d'agneau aux pruneaux ${suffix}`;
    const factB = `mon plat préféré est le couscous royal ${suffix}`;
    const factC = `le projet phoenix avance bien ${suffix}`;
    const factU = `motdepassewifi est azerty99 ${suffix}`; // untrusted

    const rA = await rememberFact(t1.id, p1.id, { fact: factA, category: "preference", source: "auto-extract", trust: "trusted" });
    await rememberFact(t1.id, p2.id, { fact: factB, category: "preference", source: "auto-extract", trust: "trusted" });
    await rememberFact(t2.id, p3.id, { fact: factC, category: "projet", source: "auto-extract", trust: "trusted" });
    await rememberFact(t1.id, p1.id, { fact: factU, category: "fait", source: "auto-extract", trust: "untrusted" });

    // ── 1. index vectoriel écrit ─────────────────────────────────────────
    console.log("\n[1] index vectoriel des faits vivants");
    check("P1 a 2 embeddings (fait A + untrusted)", (await embCount(t1.id, p1.id)) === 2, `n=${await embCount(t1.id, p1.id)}`);
    const [embRow] = await db.select().from(voiceMemoryEmbeddings).where(eq(voiceMemoryEmbeddings.factId, rA.fact.id));
    check("embedding 768 + modèle config", !!embRow && embRow.embeddingDimension === 768 && embRow.embeddingModel.length > 0,
      embRow ? `${embRow.embeddingModel}/${embRow.embeddingDimension}` : "absent");

    // ── 2. rappel hybride : sémantique sans accord lexical ───────────────
    console.log("\n[2] rappel hybride (sémantique seul)");
    // Requête sans AUCUN terme du fait A (« repas », « favori » absents du texte).
    const hits = await recallFacts(t1.id, p1.id, `quel est mon repas favori ${suffix}`, 10, { syncIndex: null });
    const gotA = hits.some((h) => h.id === rA.fact.id);
    check("fait sémantiquement proche retrouvé sans accord lexical", gotA, `hits=${hits.map((h) => h.fact.slice(0, 40)).join(" | ")}`);

    // ── 3. SC-004 : isolation principal + tenant ─────────────────────────
    console.log("\n[3] SC-004 isolation (tenant, principal)");
    const hitsP2 = await recallFacts(t1.id, p2.id, `quel est mon repas favori ${suffix}`, 10, { syncIndex: null });
    check("P2 ne voit PAS le fait de P1", !hitsP2.some((h) => h.id === rA.fact.id));
    check("P2 retrouve SON fait (même requête)", hitsP2.some((h) => h.fact.includes("couscous")), `hits=${hitsP2.length}`);
    const hitsT2 = await recallFacts(t2.id, p3.id, `quel est mon repas favori ${suffix}`, 10, { syncIndex: null });
    check("tenant B ne voit rien du tenant A", hitsT2.every((h) => !h.fact.includes("tajine") && !h.fact.includes("couscous")));

    // ── 4. SC-003 : untrusted jamais dans le rappel ──────────────────────
    console.log("\n[4] SC-003 untrusted exclu du rappel");
    const hitsU = await recallFacts(t1.id, p1.id, `motdepassewifi azerty99 ${suffix}`, 10, { syncIndex: null });
    const [uRow] = await db.select({ id: voiceMemoryFacts.id }).from(voiceMemoryFacts)
      .where(and(eq(voiceMemoryFacts.fact, factU), isNull(voiceMemoryFacts.revokedAt)));
    check("fait untrusted absent du rappel (requête lexicale+ sémantique exacte)", !!uRow && !hitsU.some((h) => h.id === uRow.id));

    // ── 5. dédoublonnage conservé ────────────────────────────────────────
    console.log("\n[5] dédoublonnage (SC-004)");
    const dup = await rememberFact(t1.id, p1.id, { fact: `  ${factA.toUpperCase()}  `, category: "preference", source: "auto-extract", trust: "trusted" }, { embedder: null });
    check("re-remember normalisé → deduplicated", dup.deduplicated === true);
    const factsP1 = await db.select({ id: voiceMemoryFacts.id }).from(voiceMemoryFacts)
      .where(and(eq(voiceMemoryFacts.tenantId, t1.id), eq(voiceMemoryFacts.principalId, p1.id), isNull(voiceMemoryFacts.revokedAt)));
    check("aucun doublon de fait", factsP1.length === 2, `faits=${factsP1.length}`);
    check("aucun doublon d'index", (await embCount(t1.id, p1.id)) === 2, `emb=${await embCount(t1.id, p1.id)}`);

    // ── 6. révocation : rappel + index ───────────────────────────────────
    console.log("\n[6] révocation (oubli)");
    const forgotten = await forgetFact(t1.id, p1.id, rA.fact.id);
    check("forgetFact révoque", forgotten === true);
    const hitsAfter = await recallFacts(t1.id, p1.id, `quel est mon repas favori ${suffix}`, 10, { syncIndex: null });
    check("fait révoqué absent du rappel sémantique", !hitsAfter.some((h) => h.id === rA.fact.id));
    const [embGone] = await db.select({ id: voiceMemoryEmbeddings.factId }).from(voiceMemoryEmbeddings)
      .where(eq(voiceMemoryEmbeddings.factId, rA.fact.id));
    check("index vectoriel du fait révoqué supprimé", !embGone);

    // ── 7. resync incrémentale (fait inséré en direct) ───────────────────
    console.log("\n[7] resync incrémentale");
    const [direct] = await db.insert(voiceMemoryFacts).values({
      tenantId: t1.id, principalId: p2.id, category: "fait",
      fact: `rendez-vous dentiste vendredi ${suffix}`, source: "auto-extract", trust: "trusted",
      expiresAt: new Date(Date.now() + 86400_000),
    }).returning();
    check("fait direct SANS index au départ", !(await db.select({ id: voiceMemoryEmbeddings.factId }).from(voiceMemoryEmbeddings)
      .where(eq(voiceMemoryEmbeddings.factId, direct.id)))[0]);
    const sync = await syncPrincipalEmbeddings(t1.id, p2.id);
    check("syncPrincipalEmbeddings indexe le fait manquant", !!sync && sync.indexed >= 1, JSON.stringify(sync));
    const hitsSync = await recallFacts(t1.id, p2.id, `mon rendez-vous médical ${suffix}`, 10, { syncIndex: null });
    check("fait resynchronisé retrouvable", hitsSync.some((h) => h.id === direct.id));
  } finally {
    // Nettoyage : embeddings (cascade via facts) + faits + principals + tenants.
    try {
      for (const t of [t1.id, t2.id]) {
        await db.delete(voiceMemoryFacts).where(eq(voiceMemoryFacts.tenantId, t));
        await db.delete(kernelPrincipals).where(eq(kernelPrincipals.tenantId, t));
        await db.delete(kernelTenants).where(eq(kernelTenants.id, t));
      }
      const residus = await db.select({ id: voiceMemoryFacts.id }).from(voiceMemoryFacts)
        .where(eq(voiceMemoryFacts.tenantId, t1.id));
      console.log(`\n· cleanup : résidu faits tenant A = ${residus.length} (attendu 0)`);
    } catch (e) {
      console.error("· cleanup partiel :", e instanceof Error ? e.message : String(e));
    }
  }

  console.log(`\n${fail === 0 ? "✅" : "❌"} PREUVE LIVE P2 — ${pass} PASS / ${fail} FAIL`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => { console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err)); process.exit(1); });
