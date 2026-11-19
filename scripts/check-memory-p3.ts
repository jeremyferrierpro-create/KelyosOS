/**
 * specs/068 P3 (T011–T014) — PREUVE LIVE de la mémoire automatique complète.
 *
 * Serveur réel (:3777), Neon réel, Ollama réel — AUCUN mock.
 *
 *  1) SC-006 : une action #09 ABOUTIE (apply AIDF doc) génère un fait
 *     `source="action"` visible dans GET /api/voice/memory — la chaîne
 *     proposal → décision → apply → post-hook est jouée pour de vrai ;
 *  2) FR-008 : POST /api/voice/memory/extract → `stats.autoExtracted`
 *     persisté ≥ 1 (worker réel, compteur en base, pas en mémoire) ;
 *  3) FR-006 : consolidation live — variante fusionnée, fait mort > TTL
 *     révoqué, fait reconduit voit expires_at repoussé, compteur
 *     `consolidated` persisté et relu par la route ;
 *  4) FR-007 : GET memory expose source/trust/createdAt par fait.
 *
 * CHANGELOG.md est restauré octet pour octet en finally.
 * Usage : npx tsx scripts/check-memory-p3.ts
 */
import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq, and, isNull } from "drizzle-orm";
import { getDb, isDatabaseConfigured, voiceMemoryFacts } from "../src/lib/db";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { rememberFact } from "../src/lib/voice/memory-store";
import { runMemoryConsolidation } from "../src/lib/voice/memory-consolidation";
import { createOllamaProvider } from "../src/lib/planner/providers/ollama";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(p: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${p}`, {
    ...opts,
    headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) as any };
}
async function login(email: string, pw: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  return r.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
}

async function main() {
  if (!isDatabaseConfigured()) { console.error("✗ DATABASE_URL absent."); process.exit(1); }
  try {
    const probe = await createOllamaProvider().embed(["ping"]);
    if (!Array.isArray(probe?.[0]) || probe[0].length !== 768) { console.error("✗ Ollama indisponible."); process.exit(1); }
  } catch { console.error("✗ Ollama injoignable."); process.exit(1); }
  const up = await fetch(`${BASE}/`).then((r) => r.status).catch(() => 0);
  if (!up) { console.error(`✗ serveur ${BASE} injoignable.`); process.exit(1); }
  console.log("[GATE] serveur + Neon + Ollama OK");

  const stamp = Date.now().toString(36);
  const email = `memp3-${stamp}@kelyos.test`, pw = `pw-${stamp}-O!`;
  const user = await provisionRealUser({
    email, password: pw, tenantSlug: `memp3-${stamp}`, label: "P3",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write", "mission:write", "tool:execute", "aidf:read", "aidf:write", "project:read"],
  });
  const cookie = await login(email, pw);
  check("login", !!cookie);
  const db = getDb();

  const docFile = path.resolve(".aidf/docs/CHANGELOG.md");
  const originalDoc = readFileSync(docFile, "utf8");

  try {
    // ── 1. SC-006 : action #09 aboutie → fait source=action ────────────
    console.log("\n[1] SC-006 post-hook action gouvernée");
    const marker = `<!-- sonde-p3-${stamp} -->`;
    const body = `${originalDoc}\n${marker}\n`;
    const prop = await api("/api/aidf/docs/proposals", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body }) }, cookie);
    const p = prop.body?.data?.proposal ?? prop.body?.proposal;
    check("proposition aidf.doc.update créée", prop.status === 200 && !!p?.approvalId, `status=${prop.status}`);
    if (p) {
      await api(`/api/missions/${p.missionId}/approvals/${p.approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) }, cookie);
      const ex = await api("/api/aidf/docs/apply", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body, approvalId: p.approvalId }) }, cookie);
      check("apply #09 abouti", ex.status === 200 && ex.body?.ok === true, `status=${ex.status}`);
      // Le post-hook est fire-and-forget → polling borné du coffre.
      let found = false;
      for (let i = 0; i < 30 && !found; i++) {
        await sleep(1000);
        const mem = await api("/api/voice/memory", {}, cookie);
        const facts = mem.body?.data?.facts ?? mem.body?.facts ?? [];
        found = facts.some((f: any) => f.source === "action" && /CHANGELOG|aidf/i.test(f.fact));
      }
      check("fait source=action présent après apply (#09)", found);
    }
    writeFileSync(docFile, originalDoc, "utf8");

    // ── 2. FR-008 : autoExtracted persisté ─────────────────────────────
    console.log("\n[2] FR-008 compteur autoExtracted persisté");
    const exu = `mon projet s'appelle PhoenixP3${stamp.slice(-4)}`;
    await api("/api/voice/memory/extract", { method: "POST", body: JSON.stringify({ user: `rappelle-toi : ${exu}`, assistant: `noté, ${exu} est ton projet.` }) }, cookie);
    let auto = 0;
    for (let i = 0; i < 40 && auto === 0; i++) {
      await sleep(1500);
      const mem = await api("/api/voice/memory", {}, cookie);
      auto = mem.body?.data?.stats?.autoExtracted ?? mem.body?.stats?.autoExtracted ?? 0;
    }
    check("stats.autoExtracted ≥ 1 (persisté, relu par la route)", auto >= 1, `autoExtracted=${auto}`);

    // ── 3. FR-007 : provenance exposée par fait ────────────────────────
    console.log("\n[3] FR-007 provenance par fait");
    const mem = await api("/api/voice/memory", {}, cookie);
    const facts = mem.body?.data?.facts ?? mem.body?.facts ?? [];
    const withProv = facts.every((f: any) => typeof f.source === "string" && typeof f.trust === "string" && typeof f.createdAt === "string");
    check("chaque fait expose source/trust/createdAt", facts.length > 0 && withProv, `faits=${facts.length}`);

    // ── 4. FR-006 : consolidation live ─────────────────────────────────
    console.log("\n[4] FR-006 consolidation (variantes, morts > TTL, reconduction)");
    // 4a. variante : la forme courte est contenue dans la longue.
    await rememberFact(user.tenantId, user.principalId, { fact: "aime le café svp", category: "preference", source: "voice" });
    await rememberFact(user.tenantId, user.principalId, { fact: "aime le café", category: "preference", source: "voice" });
    // 4b. mort > TTL : expiré depuis 100 j, jamais révoqué.
    const old = new Date(Date.now() - 100 * 86400_000);
    const [deadRow] = await db.insert(voiceMemoryFacts).values({
      tenantId: user.tenantId, principalId: user.principalId, category: "fait",
      fact: `vieux souvenir ${stamp}`, source: "voice", trust: "trusted",
      expiresAt: old,
    }).returning();
    // 4c. reconduit : created il y a 100 j, retouché hier, expire dans 10 j.
    const [renewRow] = await db.insert(voiceMemoryFacts).values({
      tenantId: user.tenantId, principalId: user.principalId, category: "fait",
      fact: `souvenir reconduit ${stamp}`, source: "voice", trust: "trusted",
      expiresAt: new Date(Date.now() + 10 * 86400_000),
    }).returning();
    await db.update(voiceMemoryFacts)
      .set({ createdAt: old, updatedAt: new Date(Date.now() - 86400_000) })
      .where(eq(voiceMemoryFacts.id, renewRow.id));

    const cons = await runMemoryConsolidation();
    const mine = cons.results; // tous principals confondus — on vérifie les NOTRES en base
    void mine;

    const [vShort] = await db.select().from(voiceMemoryFacts)
      .where(and(eq(voiceMemoryFacts.fact, "aime le café"), eq(voiceMemoryFacts.principalId, user.principalId)));
    const [vLong] = await db.select().from(voiceMemoryFacts)
      .where(and(eq(voiceMemoryFacts.fact, "aime le café svp"), eq(voiceMemoryFacts.principalId, user.principalId)));
    check("variante courte révoquée, longue conservée",
      !!vShort?.revokedAt && !vLong?.revokedAt,
      `short.revoked=${!!vShort?.revokedAt} long.revoked=${!!vLong?.revokedAt}`);

    const [deadAfter] = await db.select().from(voiceMemoryFacts).where(eq(voiceMemoryFacts.id, deadRow.id));
    check("fait mort > TTL formellement révoqué", !!deadAfter?.revokedAt);

    const [renewAfter] = await db.select().from(voiceMemoryFacts).where(eq(voiceMemoryFacts.id, renewRow.id));
    const extended = renewAfter?.expiresAt && renewAfter.expiresAt.getTime() > Date.now() + 30 * 86400_000;
    check("expires_at reconduit (repoussé > 30 j)", !!extended, renewAfter?.expiresAt?.toISOString().slice(0, 10));

    // Compteur consolidé persisté et relu par la route.
    let consolidated = 0;
    for (let i = 0; i < 10 && consolidated === 0; i++) {
      await sleep(500);
      const m2 = await api("/api/voice/memory", {}, cookie);
      consolidated = m2.body?.data?.stats?.consolidated ?? m2.body?.stats?.consolidated ?? 0;
    }
    check("stats.consolidated ≥ 1 (persisté)", consolidated >= 1, `consolidated=${consolidated}`);
  } finally {
    writeFileSync(docFile, originalDoc, "utf8");
    // Nettoyage : faits du principal de test (cascade embeddings) puis tenant cascade.
    try {
      await db.delete(voiceMemoryFacts).where(eq(voiceMemoryFacts.principalId, user.principalId));
      console.log("\n· cleanup : faits du principal de test supprimés.");
    } catch (e) { console.error("· cleanup partiel :", e instanceof Error ? e.message : String(e)); }
  }

  console.log(`\n${fail === 0 ? "✅" : "❌"} PREUVE LIVE P3 — ${pass} PASS / ${fail} FAIL`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => { console.error("✗ échec inattendu :", err instanceof Error ? err.stack || err.message : String(err)); process.exit(1); });
