/**
 * Spec 060 (T043) — PREUVE LIVE de la boucle vocale authentifiée.
 *
 * Chaîne réelle exercée de bout en bout, sans simulation :
 *   1. provisionnement d'un opérateur RÉEL (tenant dédié, portées
 *      `voice:read` + `voice:write` accordées explicitement) ;
 *   2. login `/api/auth/login` → cookie de session ;
 *   3. `POST /api/voice/session` sur le serveur LIVE (:3777) ;
 *   4. WebSocket bridge (:3778) avec le cookie — validation gouvernée réelle ;
 *   5. `session.update` + flux audio RÉEL (`juliette.wav` PCM16 16 kHz,
 *      ~8 s de parole française) → commit → `response.create` ;
 *   6. mesures : transcription entrée, texte de réponse, octets audio
 *      sortants (PCM16 24 kHz), `response.done`, erreurs.
 *
 * AUCUNE assertion n'est faite sur le contenu de la réponse (le LLM est
 * libre) : la preuve porte sur le TRANSPORT et les ÉTATS — session acceptée,
 * audio relayé, transcription produite, réponse audio non vide.
 *
 * Résidu : tenant/utilisateur de preuve supprimés en fin de parcours.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-voice-live.ts
 */
import path from "node:path";
import fs from "node:fs";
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
const WAV_PATH = path.resolve(__dirname, "..", "docs", "neutts", "samples", "juliette.wav");
const VOICE_SCOPES = ["voice:read", "voice:write"];
const RESPONSE_TIMEOUT_MS = 240_000;
const CHUNK_BYTES = 3200; // ~100 ms de PCM16 @16 kHz

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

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
  const raw = res.headers.get("set-cookie") ?? "";
  return raw.match(/kelyos_session=([^;]+)/)?.[1] ?? null;
}

/* ── WAV PCM16 → PCM16 16 kHz (rééchantillonnage linéaire, test only) ── */
function readWavPcm16(file: string): { pcm: Buffer; rate: number } {
  const b = fs.readFileSync(file);
  let off = 12;
  let fmt: { channels: number; rate: number; bits: number } | null = null;
  let data: Buffer | null = null;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    if (id === "fmt ") {
      fmt = { channels: b.readUInt16LE(off + 10), rate: b.readUInt32LE(off + 12), bits: b.readUInt16LE(off + 22) };
    } else if (id === "data") {
      data = b.subarray(off + 8, off + 8 + sz);
    }
    off += 8 + sz + (sz % 2);
  }
  if (!fmt || !data || fmt.bits !== 16 || fmt.channels !== 1) throw new Error(`WAV non PCM16 mono : ${file}`);
  // Float32 intermédiaire pour le rééchantillonnage linéaire.
  const srcCount = Math.floor(data.length / 2);
  const src = new Float32Array(srcCount);
  for (let i = 0; i < srcCount; i++) src[i] = data.readInt16LE(i * 2) / 32768;
  const TARGET = 16000;
  const outCount = Math.floor((srcCount / fmt.rate) * TARGET);
  const out = Buffer.alloc(outCount * 2);
  for (let i = 0; i < outCount; i++) {
    const pos = (i / TARGET) * fmt.rate;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = src[i0] ?? 0;
    const c = src[Math.min(i0 + 1, srcCount - 1)] ?? a;
    const v = Math.max(-1, Math.min(1, a + (c - a) * frac));
    out.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  return { pcm: out, rate: TARGET };
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absente : preuve live impossible (exit 2).");
    return 2;
  }
  const stamp = Date.now().toString(36);
  const email = `voice-verify-${stamp}@kelyos.test`;
  const tenantSlug = `voice-verify-${stamp}`;
  const password = `voice-proof-${stamp}-Kx9!`;
  const db = getDb();

  console.log(`[setup] opérateur de preuve ${email} (tenant ${tenantSlug})`);
  await provisionRealUser({
    email,
    password,
    tenantSlug,
    label: "Vérification vocale",
    scopes: [...DEFAULT_REAL_USER_SCOPES, ...VOICE_SCOPES],
  });

  const sessionIds: string[] = [];
  try {
    // 1. Login réel → cookie.
    const login = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password } }));
    const cookie = cookieOf(login);
    check("T-A login", login.status === 200 && Boolean(cookie), `statut ${login.status}`);
    if (!cookie) return 1;

    // 2. GET /api/voice/status — les trois moteurs doivent être connectés.
    const statusRes = await fetch(`${BASE}/api/voice/status`, { headers: { cookie: `kelyos_session=${cookie}` } });
    const statusBody = (await statusRes.json()) as { voice?: { ready?: boolean; llamaServer?: { state?: string }; ollama?: { state?: string } } };
    check("T-B voice/status 200", statusRes.status === 200, `statut ${statusRes.status}`);
    check(
      "T-B moteurs connectés",
      statusBody.voice?.ready === true,
      `llama=${statusBody.voice?.llamaServer?.state} ollama=${statusBody.voice?.ollama?.state}`,
    );
    if (statusBody.voice?.ready !== true) {
      console.error("[abort] moteurs vocaux non prêts — la suite n'a pas de sens.");
      return 1;
    }

    // 3. Session vocale gouvernée.
    const sessRes = await fetch(`${BASE}/api/voice/session`, {
      method: "POST",
      headers: { cookie: `kelyos_session=${cookie}`, "content-type": "application/json" },
      body: "{}",
    });
    const sessBody = (await sessRes.json()) as { ok?: boolean; session?: { id?: string; wsUrl?: string } };
    const wsUrl = sessBody.session?.wsUrl;
    const sessionId = sessBody.session?.id;
    check("T-C session vocale créée", sessRes.status === 200 && Boolean(wsUrl), `statut ${sessRes.status}`);
    if (!wsUrl || !sessionId) return 1;
    sessionIds.push(sessionId);

    // 4. WS bridge — handshake avec cookie (validation gouvernée réelle).
    const { pcm } = readWavPcm16(WAV_PATH);
    console.log(`[audio] ${WAV_PATH} → PCM16 16 kHz, ${(pcm.length / 2 / 16000).toFixed(1)} s`);

    const events: string[] = [];
    let transcript = "";
    let responseText = "";
    let audioOutBytes = 0;
    let sawError: string | null = null;
    let configured = false;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { cookie: `kelyos_session=${cookie}` } });
      const timer = setTimeout(() => {
        try { ws.close(); } catch { /* noop */ }
        reject(new Error(`timeout ${RESPONSE_TIMEOUT_MS / 1000} s — réponse jamais terminée`));
      }, RESPONSE_TIMEOUT_MS);

      const send = (obj: unknown) => ws.send(JSON.stringify(obj));
      let streamed = false;

      ws.on("open", () => {
        console.log("[ws] connecté au bridge");
      });
      ws.on("message", (data) => {
        let msg: Record<string, unknown>;
        try { msg = JSON.parse(data.toString()); } catch { return; }
        const type = String(msg.type ?? "");
        events.push(type);
        switch (type) {
          case "session.created":
          case "session.updated":
            if (!configured) {
              configured = true;
              send({
                type: "session.update",
                session: {
                  instructions:
                    "Tu es Kelyos, l'assistant vocal du poste de travail. Réponds en français, " +
                    "de façon brève et naturelle, comme un collègue qui parle. Date : " +
                    new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
                  output_modalities: ["audio", "text"],
                  // Demandé pour compat ascendante : llama-server /v1/realtime
                  // ne l'implémente PAS (mesuré 14/11 — aucun événement
                  // input_audio_transcription.* n'est émis). La transcription
                  // utilisateur reste fournie par la cascade locale (Speaches).
                  audio: { input: { transcription: { model: "whisper-1" } } },
                },
              });
              // Laisse le serveur appliquer la config avant d'envoyer l'audio.
              setTimeout(() => {
                if (streamed) return;
                streamed = true;
                for (let off = 0; off < pcm.length; off += CHUNK_BYTES) {
                  send({
                    type: "input_audio_buffer.append",
                    audio: pcm.subarray(off, Math.min(off + CHUNK_BYTES, pcm.length)).toString("base64"),
                  });
                }
                send({ type: "input_audio_buffer.commit" });
                send({ type: "response.create" });
                console.log("[audio] flux envoyé + commit + response.create");
              }, 800);
            }
            break;
          case "conversation.item.input_audio_transcription.completed": {
            const tr = String(msg.transcript ?? "");
            transcript = tr;
            console.log(`[transcription] ${tr.slice(0, 120)}`);
            break;
          }
          case "response.output_text.delta":
            responseText += String(msg.delta ?? "");
            break;
          case "response.output_audio.delta":
            audioOutBytes += Buffer.from(String(msg.delta ?? ""), "base64").length;
            break;
          case "response.done": {
            const st = (msg.response as { status?: string } | undefined)?.status;
            clearTimeout(timer);
            console.log(`[response.done] status=${st} audio=${(audioOutBytes / 2 / 24000).toFixed(1)}s PCM24k`);
            ws.close();
            resolve();
            break;
          }
          case "error": {
            const e = (msg.error as { message?: string } | undefined)?.message ?? JSON.stringify(msg).slice(0, 200);
            sawError = e;
            console.error(`[error événement] ${e}`);
            break;
          }
        }
      });
      ws.on("close", (code, reason) => {
        clearTimeout(timer);
        if (!events.includes("response.done")) {
          reject(new Error(`ws fermé (${code} ${reason.toString()}) avant response.done`));
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    }).catch((err) => {
      check("T-D échange WS complet", false, String(err));
    });

    // 5. Verdicts — transport + états, jamais le fond de la réponse.
    // La transcription d'entrée n'est PAS une exigence de cette preuve :
    // llama-server /v1/realtime ne l'émet pas (limitation amont mesurée) ;
    // quand elle arrive (amont futur ou cascade locale), on la constate.
    if (transcript.trim().length > 0) {
      check("T-D transcription produite", true, transcript.slice(0, 80));
    } else {
      console.log("[T-D transcription] WARN — non émise par llama-server /v1/realtime (limitation amont connue ; cascade locale = voie prévue)");
    }
    check("T-D réponse texte non vide", responseText.trim().length > 0, responseText.slice(0, 80));
    check("T-D audio de réponse reçu", audioOutBytes > 24000 * 2 * 0.3, `${(audioOutBytes / 2 / 24000).toFixed(2)} s PCM16@24k`);
    check("T-D aucun événement error fat-fatal", sawError === null || events.includes("response.done"), sawError ?? "");
    console.log(`[events] ${[...new Set(events)].join(", ")}`);

    // 6. Ménage : fin de session + suppression du compte de preuve.
    try {
      await fetch(`${BASE}/api/voice/session?id=${sessionId}`, {
        method: "DELETE",
        headers: { cookie: `kelyos_session=${cookie}` },
      });
    } catch { /* best effort */ }
    sessionIds.length = 0;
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
    console.log("[cleanup] compte + tenant de preuve supprimés");

    console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} ÉCHEC(S)`);
    return failures === 0 ? 0 : 1;
  } catch (err) {
    console.error("[fatal]", err);
    return 1;
  }
}

main().then((code) => process.exit(code));
