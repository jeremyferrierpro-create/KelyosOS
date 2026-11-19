/**
 * Spec 060 (T022) — SONDE LIVE : le brief proactif est-il réellement PRONONCÉ ?
 *
 * Rejoue la chaîne authentifiée de `verify-voice-live.ts` (opérateur réel
 * provisionné + login + session gouvernée + WS bridge), puis au lieu d'envoyer
 * de l'audio :
 *   session.update → conversation.item.create (brief injecté, rôle testé)
 *   → response.create → on mesure si du TEXTE et de l'AUDIO reviennent.
 *
 * Deux rôles sont essayés dans DEUX sessions distinctes :
 *   1. `system` — le canal propre si llama-server le honore ;
 *   2. `user`   — repli : la directive est formulée comme une demande explicite.
 *
 * Le verdict est binaire et mesuré : audio sortant > 0,5 s = « parlé ».
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/probe-voice-brief.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import WebSocket from "ws";
import { eq } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelSessions,
  kernelTenants,
} from "../src/lib/db";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = process.env.KELYOS_BASE_URL ?? "http://127.0.0.1:3777";
const VOICE_SCOPES = ["voice:read", "voice:write"];
const TIMEOUT_MS = 120_000;

const BRIEF_TEXT =
  "Brief proactif : 2 points urgents. Facture FA-2026-0001 en retard de paiement. " +
  "Mission 1a2b3c4d attend une approbation. Énonce ce brief à voix haute, une seule fois, " +
  "puis attends la réponse de l'opérateur.";

function request(pathname: string, options: { method?: string; cookie?: string; body?: unknown } = {}): NextRequest {
  const headers: Record<string, string> = { host: "127.0.0.1:3777" };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

function cookieOf(res: Response): string | null {
  return res.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1] ?? null;
}

interface TurnResult {
  text: string;
  audioSec: number;
  done: boolean;
  errors: string[];
}

/** Un tour « brief » : item injecté puis response.create — mesure le parlé. */
function speakBrief(wsUrl: string, cookie: string, role: "system" | "user"): Promise<TurnResult> {
  return new Promise((resolve, reject) => {
    const res: TurnResult = { text: "", audioSec: 0, done: false, errors: [] };
    let audioBytes = 0;
    let configured = false;
    const ws = new WebSocket(wsUrl, { headers: { cookie: `kelyos_session=${cookie}` } });
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* noop */ }
      reject(new Error(`timeout ${TIMEOUT_MS / 1000}s rôle=${role}`));
    }, TIMEOUT_MS);

    ws.on("message", (data) => {
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      const type = String(msg.type ?? "");
      const send = (o: unknown) => ws.send(JSON.stringify(o));
      switch (type) {
        case "session.created":
        case "session.updated":
          if (!configured) {
            configured = true;
            send({
              type: "session.update",
              session: {
                instructions:
                  "Tu es Kelyos, l'assistant vocal. Réponds en français, bref et naturel.",
                output_modalities: ["audio", "text"],
              },
            });
            setTimeout(() => {
              send({
                type: "conversation.item.create",
                item: {
                  type: "message",
                  role,
                  content: [{ type: "input_text", text: BRIEF_TEXT }],
                },
              });
              send({ type: "response.create" });
            }, 800);
          }
          break;
        case "response.output_text.delta":
          res.text += String(msg.delta ?? "");
          break;
        case "response.output_audio.delta":
          audioBytes += Buffer.from(String(msg.delta ?? ""), "base64").length;
          break;
        case "response.done":
          res.audioSec = audioBytes / 2 / 24000;
          res.done = true;
          clearTimeout(timer);
          ws.close();
          resolve(res);
          break;
        case "error":
          res.errors.push(String((msg.error as { message?: string })?.message ?? msg).slice(0, 160));
          break;
      }
    });
    ws.on("error", (e) => { clearTimeout(timer); reject(e); });
    ws.on("close", () => { clearTimeout(timer); resolve(res); });
  });
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absente (exit 2).");
    return 2;
  }
  const stamp = Date.now().toString(36);
  const email = `brief-probe-${stamp}@kelyos.test`;
  const tenantSlug = `brief-probe-${stamp}`;
  const password = `brief-probe-${stamp}-Kx9!`;
  const db = getDb();

  await provisionRealUser({
    email,
    password,
    tenantSlug,
    label: "Sonde brief",
    scopes: [...DEFAULT_REAL_USER_SCOPES, ...VOICE_SCOPES],
  });

  try {
    const login = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password } }));
    const cookie = cookieOf(login);
    if (!cookie) { console.error("[fatal] login refusé"); return 1; }
    console.log("[login] OK");

    for (const role of ["system", "user"] as const) {
      const sessRes = await fetch(`${BASE}/api/voice/session`, {
        method: "POST",
        headers: { cookie: `kelyos_session=${cookie}`, "content-type": "application/json" },
        body: "{}",
      });
      const sessBody = (await sessRes.json()) as { session?: { id?: string; wsUrl?: string } };
      const sid = sessBody.session?.id;
      const wsUrl = sessBody.session?.wsUrl;
      if (!wsUrl || !sid) { console.error(`[${role}] session refusée`); continue; }
      try {
        const r = await speakBrief(wsUrl, cookie, role);
        console.log(
          `[rôle=${role}] done=${r.done} audio=${r.audioSec.toFixed(1)}s texte=${r.text.length}c ` +
          `« ${r.text.slice(0, 90).replace(/\n/g, " ")} » erreurs=${r.errors.length}`,
        );
        if (r.errors.length) console.log(`   erreurs: ${r.errors.join(" | ")}`);
      } catch (err) {
        console.log(`[rôle=${role}] ÉCHEC — ${String(err).slice(0, 140)}`);
      } finally {
        await fetch(`${BASE}/api/voice/session?id=${sid}`, { method: "DELETE", headers: { cookie: `kelyos_session=${cookie}` } }).catch(() => {});
      }
    }
  } finally {
    const [principal] = await db
      .select({ id: kernelPrincipals.id })
      .from(kernelPrincipals)
      .innerJoin(kernelIdentities, eq(kernelIdentities.principalId, kernelPrincipals.id))
      .where(eq(kernelIdentities.email, email))
      .limit(1);
    if (principal) {
      await db.delete(kernelSessions).where(eq(kernelSessions.principalId, principal.id));
      await db.delete(kernelCredentials).where(eq(kernelCredentials.principalId, principal.id));
      await db.delete(kernelIdentities).where(eq(kernelIdentities.principalId, principal.id));
      await db.delete(kernelPrincipals).where(eq(kernelPrincipals.id, principal.id));
    }
    await db.delete(kernelTenants).where(eq(kernelTenants.slug, tenantSlug));
    console.log("[cleanup] OK");
  }
  return 0;
}

main().then((c) => process.exit(c));
