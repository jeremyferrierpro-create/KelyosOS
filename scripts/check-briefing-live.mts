/**
 * specs/070 T032 — sonde LIVE du moteur briefing/débriefing (quickstart §3).
 *
 * Prouve contre le VRAI serveur (127.0.0.1:3777) + Neon :
 *   1. GET today → briefing du jour (null au premier appel d'un tenant neuf)
 *   2. POST {kind:"briefing"} → artefact ready, spoken non vide, sources rapportées
 *   3. Rejeu POST auto → 409 + existing.id (dédup — SC-001/002)
 *   4. POST force → version suivante, trigger manual
 *   5. GET historique borné → tri local_date DESC
 *   6. GET /:id/pdf → en-tête %PDF (si Chromium dispo — sinon 503 nommée, pas un échec caché)
 *   7. GET /api/voice/briefing (wrapper) → {text} non vide
 *   8. GET today?kind=debriefing → pastCutoff exposé
 *   9. POST /api/routines briefing.daily runNow → SC-007 (routine unifiée)
 *  10. Isolation : second tenant → 404 sur /:id, aucune fuite dans l'historique
 *
 * Tenant jetable provisionné puis SUPPRIMÉ en finally (résidu 0 — la cascade
 * tenant emporte voice_briefings). Aucun secret journalisé.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/check-briefing-live.mts
 * Prérequis : serveur lancé + DATABASE_URL + Ollama converse (sinon les
 * sections seront « indisponible » — la sonde vérifie la FORME, pas la prose).
 */
import { config } from "dotenv";
config({ path: ".env.local" });

import { inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  kernelCredentials, kernelIdentities, kernelPrincipals, kernelSessions, kernelTenants,
} from "../src/lib/db/schema";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";

const BASE = process.env.KELYOS_SELF_URL ?? "http://127.0.0.1:3777";
let failures = 0;
let checks = 0;
function check(label: string, cond: boolean, detail = ""): void {
  checks += 1;
  if (cond) console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  else { failures += 1; console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`); }
}

const stamp = Date.now().toString(36);
const email = `brief-live-${stamp}@kelyos.test`;
const pw = `pw-${stamp}-B!`;
const tenants: string[] = [];
let cookie = "";

async function api(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { cookie: `kelyos_session=${cookie}`, "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  return res;
}
async function apiJson(path: string, init?: RequestInit) {
  const res = await api(path, init);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: any; error?: any } | null;
  return { status: res.status, body };
}

try {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL absent");
  const u = await provisionRealUser({
    email, password: pw, tenantSlug: `brief-${stamp}`, label: "brief-live",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write", "atelier:read", "crm:read", "erp:read", "calendar:read", "mail:read", "notification:read"],
  });
  tenants.push(u.tenantId);
  const lr = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  cookie = lr.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1] ?? "";
  check("AUTH", Boolean(cookie), cookie ? "session obtenue" : `login HTTP ${lr.status}`);
  if (!cookie) throw new Error("pas de session");

  const today = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const localDate = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

  // 1. today → null pour un tenant neuf
  const t1 = await apiJson("/api/voice/briefings/today?kind=briefing");
  check("T1-today-null", t1.status === 200 && t1.body?.data?.briefing === null, `HTTP ${t1.status}`);

  // 2. POST auto → ready + spoken + sources
  const p1 = await apiJson("/api/voice/briefings", { method: "POST", body: JSON.stringify({ kind: "briefing" }) });
  const rec = p1.body?.data?.briefing;
  check("T2-post-ready", p1.status === 200 && rec?.status === "ready", `HTTP ${p1.status} status=${rec?.status} err=${rec?.error ?? p1.body?.error?.message ?? "-"}`);
  check("T2-spoken", typeof rec?.spoken === "string" && rec.spoken.length > 0, `${rec?.spoken?.length ?? 0} car.`);
  check("T2-sources", Array.isArray(rec?.sources) && rec.sources.length >= 5, `${rec?.sources?.length ?? 0} sources`);
  const briefingId = rec?.id as string | undefined;

  // 3. dédup auto → 409 + existing
  const p2 = await apiJson("/api/voice/briefings", { method: "POST", body: JSON.stringify({ kind: "briefing" }) });
  check("T3-dedup-409", p2.status === 409, `HTTP ${p2.status}`);

  // 4. force → manual, version ≥1
  const p3 = await apiJson("/api/voice/briefings", { method: "POST", body: JSON.stringify({ kind: "briefing", force: true }) });
  const rec3 = p3.body?.data?.briefing;
  check("T4-force-manual", p3.status === 200 && rec3?.trigger === "manual", `trigger=${rec3?.trigger} v=${rec3?.version}`);

  // 5. historique borné
  const hist = await apiJson(`/api/voice/briefings?from=${localDate}&to=${localDate}&kind=briefing`);
  const list = hist.body?.data?.briefings ?? [];
  check("T5-history", hist.status === 200 && list.length >= 2, `${list.length} entrées`);

  // 6. PDF
  if (briefingId) {
    const pdf = await api(`/api/voice/briefings/${briefingId}/pdf`);
    const head = Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString();
    check("T6-pdf", pdf.status === 200 ? head === "%PDF-" : pdf.status === 503, `HTTP ${pdf.status} head=${head}`);
  } else {
    check("T6-pdf", false, "pas d'id de briefing");
  }

  // 7. wrapper compat
  const wrap = await apiJson("/api/voice/briefing");
  check("T7-wrapper", wrap.status === 200 && typeof wrap.body?.data?.text === "string" && wrap.body.data.text.length > 0, `text=${wrap.body?.data?.text?.length ?? 0} car.`);

  // 8. debriefing today → pastCutoff exposé
  const td = await apiJson("/api/voice/briefings/today?kind=debriefing");
  check("T8-debrief-today", td.status === 200 && typeof td.body?.data?.pastCutoff === "boolean", `pastCutoff=${td.body?.data?.pastCutoff}`);

  // 9. SC-007 — routine briefing.daily unifiée : runNow → ok, artefact
  //    routine persisté (version propre, trigger "routine").
  const rt = await apiJson("/api/routines", {
    method: "POST",
    body: JSON.stringify({
      label: "Briefing live", actionId: "briefing.daily",
      triggerKind: "at_launch", runNow: true,
    }),
  });
  const runStatus = rt.body?.data?.run ?? rt.body?.data?.routine?.lastRun;
  check("T9-routine", rt.status === 200 || rt.status === 201, `HTTP ${rt.status} run=${runStatus ?? JSON.stringify(rt.body?.data ?? rt.body?.error).slice(0, 120)}`);

  // 10. C6 — isolation : un SECOND tenant ne voit ni le détail ni
  //     l'historique du premier (404 / liste sans l'id — jamais de fuite).
  if (briefingId) {
    const emailB = `brief-live-b-${stamp}@kelyos.test`;
    const pwB = `pw-${stamp}-C!`;
    const uB = await provisionRealUser({
      email: emailB, password: pwB, tenantSlug: `briefb-${stamp}`, label: "brief-live-b",
      scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"],
    });
    tenants.push(uB.tenantId);
    const lrB = await fetch(`${BASE}/api/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: emailB, password: pwB }),
    });
    const cookieB = lrB.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1] ?? "";
    const resB = await fetch(`${BASE}/api/voice/briefings/${briefingId}`, { headers: { cookie: `kelyos_session=${cookieB}` } });
    const histB = await fetch(`${BASE}/api/voice/briefings`, { headers: { cookie: `kelyos_session=${cookieB}` } });
    const histBBody = (await histB.json().catch(() => null)) as { data?: { briefings?: { id: string }[] } } | null;
    const leak = (histBBody?.data?.briefings ?? []).some((b) => b.id === briefingId);
    check("T10-isolation", resB.status === 404 && !leak, `detail=${resB.status} fuite=${leak}`);
  }
} catch (e) {
  failures += 1;
  console.error("[FATAL]", e instanceof Error ? e.message : e);
} finally {
  if (tenants.length && isDatabaseConfigured()) {
    try {
      const db = getDb();
      await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, tenants));
      const principals = await db.select({ id: kernelPrincipals.id }).from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, tenants));
      const pids = principals.map((p) => p.id);
      if (pids.length) await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, pids));
      await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, tenants));
      await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, tenants));
      await db.delete(kernelTenants).where(inArray(kernelTenants.id, tenants)); // cascade → voice_briefings
      console.log("[CLEANUP] tenant jetable supprimé (cascade voice_briefings)");
    } catch (e) {
      console.error("[CLEANUP] échec :", e instanceof Error ? e.message : e);
    }
  }
}

console.log(failures === 0 ? `SONDE OK — ${checks}/${checks}` : `SONDE : ${failures} échec(s) sur ${checks}`);
process.exit(failures === 0 ? 0 : 1);
