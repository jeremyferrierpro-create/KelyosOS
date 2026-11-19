/**
 * KelyOS — bridge WebSocket vocal (spec 060, T014).
 *
 * Next.js ne peut PAS terminer un upgrade WebSocket dans un route handler
 * (docs officielles : pas d'accès au socket brut) — le transport WS vit donc
 * dans ce sidecar `scripts/voice-bridge.ts`, séparé de Next, et c'est ICI que
 * la gouvernance est appliquée :
 *
 *   navigateur ──WS──▶ bridge (127.0.0.1:3778) ──WS──▶ llama-server :8080
 *                        │
 *                        └─ 1. handshake : ?session=<id> + cookie kelyos_session
 *                        └─ 2. validation : GET /api/voice/session?id=… sur Kelyos
 *                           (la route résout l'AuthContext et vérifie
 *                           tenant+principal — le bridge ne décide JAMAIS)
 *                        └─ 3. relais bidirectionnel borné + filtre de messages
 *
 * Filtre client→serveur (allowlist) : seules les classes d'événements
 * OpenAI Realtime utiles au tour vocal passent. `session.update` est
 * ASSAINI : `tools` est réduit aux seules déclarations du catalogue vocal
 * fermé (phase 2 — le modèle peut émettre des function_call, re-validés
 * par toolcall-bridge côté client et par decideToolCall) ; `tool_choice`
 * est RETIRÉ (jamais de forçage d'appel). Taille de message bornée ;
 * JSON invalide fermé.
 */
import { WebSocketServer, WebSocket } from "ws";
import { VOICE_CATALOGUE, voiceCallName } from "./catalog-voice";

export const VOICE_BRIDGE_DEFAULT_PORT = 3778;
export const SESSION_COOKIE = "kelyos_session";

const MAX_MESSAGE_BYTES = 512 * 1024; // ~200 ms PCM16 base64 ≈ 9 Ko ; marge large
const UPSTREAM_OPEN_TIMEOUT_MS = 10_000;

/** Événements client→serveur autorisés (schema OpenAI Realtime, phase 1). */
const ALLOWED_CLIENT_EVENTS = new Set([
  "session.update",
  "input_audio_buffer.append",
  "input_audio_buffer.commit",
  "input_audio_buffer.clear",
  "conversation.item.create",
  "response.create",
  "response.cancel",
]);

/** Événements serveur→client autorisés (tout le flux de réponse + erreurs). */
const ALLOWED_SERVER_EVENTS = new Set([
  "session.created",
  "session.updated",
  "input_audio_buffer.committed",
  "conversation.item.added",
  "conversation.item.done",
  "conversation.item.input_audio_transcription.delta",
  "conversation.item.input_audio_transcription.completed",
  "response.created",
  "response.output_item.added",
  "response.content_part.added",
  "response.output_text.delta",
  "response.output_text.done",
  "response.output_audio.delta",
  "response.output_audio.done",
  "response.content_part.done",
  "response.output_item.done",
  "response.done",
  "response.function_call_arguments.delta",
  "response.function_call_arguments.done",
  "error",
]);

/**
 * Filtre un message client→serveur. Retourne le texte à relayer, ou null
 * pour refuser (message hors allowlist, trop gros, JSON cassé, ou charge
 * interdite). `session.update` est nettoyé de `tools`/`tool_choice`.
 */
export function filterClientMessage(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_MESSAGE_BYTES) return null;
  let ev: { type?: unknown; session?: Record<string, unknown> };
  try {
    ev = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof ev.type !== "string" || !ALLOWED_CLIENT_EVENTS.has(ev.type)) return null;
  if (ev.type === "session.update" && ev.session && typeof ev.session === "object") {
    const clean = { ...ev.session };
    // `tools` : on ne conserve QUE les function dont le nom appartient au
    // catalogue vocal fermé — tout outil inventé par le client est retiré.
    // `tool_choice` : supprimé — le modèle garde le choix automatique.
    if (Array.isArray(clean.tools)) {
      const allowed = new Set(VOICE_CATALOGUE.map((t) => voiceCallName(t.id)));
      clean.tools = (clean.tools as unknown[]).filter((tool) => {
        const t = tool as { type?: unknown; name?: unknown };
        return t && t.type === "function" && typeof t.name === "string" && allowed.has(t.name);
      });
    } else {
      delete clean.tools;
    }
    delete clean.tool_choice;
    return JSON.stringify({ type: ev.type, session: clean });
  }
  return raw;
}

/** Filtre un message serveur→client (allowlist ; jamais de blob inconnu). */
export function filterServerMessage(raw: string): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_MESSAGE_BYTES * 4) return null;
  try {
    const ev = JSON.parse(raw) as { type?: unknown };
    if (typeof ev.type !== "string" || !ALLOWED_SERVER_EVENTS.has(ev.type)) return null;
  } catch {
    return null;
  }
  return raw;
}

/** Extrait `?session=<id>` de l'URL de upgrade. */
export function parseSessionId(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url, "http://127.0.0.1");
    const id = u.searchParams.get("session");
    return id && /^[0-9a-fA-F-]{36}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Extrait le cookie de session du header Cookie du handshake. */
export function parseSessionCookie(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=") || null;
  }
  return null;
}

export interface BridgeConfig {
  port: number;
  /** URL Kelyos (API) servant /api/voice/session — validation du jeton. */
  kelyosUrl: string;
  /** URL amont llama-server /v1/realtime. */
  upstreamUrl: string;
}

export function defaultBridgeConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  return {
    port: parseInt(env.KELYOS_VOICE_BRIDGE_PORT ?? String(VOICE_BRIDGE_DEFAULT_PORT), 10),
    kelyosUrl: (env.KELYOS_APP_URL ?? "http://127.0.0.1:3777").replace(/\/$/, ""),
    upstreamUrl: env.LLAMA_REALTIME_URL ?? "ws://127.0.0.1:8080/v1/realtime",
  };
}

/**
 * Valide une session vocale auprès de Kelyos : le cookie de session kernel
 * est retransmis tel quel à `/api/voice/session?id=` — la route fait foi
 * (resolveAuth + scope + appartenance tenant/principal). Le bridge ne détient
 * AUCUN secret et ne prend AUCUNE décision d'autorisation.
 */
export async function validateVoiceSession(
  cfg: BridgeConfig,
  sessionId: string,
  sessionCookie: string,
): Promise<boolean> {
  try {
    const res = await fetch(`${cfg.kelyosUrl}/api/voice/session?id=${encodeURIComponent(sessionId)}`, {
      headers: { cookie: `${SESSION_COOKIE}=${sessionCookie}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { ok?: boolean };
    return body.ok === true;
  } catch {
    return false;
  }
}

export interface VoiceBridge {
  /** Ferme le serveur et toutes les connexions. */
  close(): Promise<void>;
  port: number;
}

/**
 * Démarre le bridge WS. `httpServer` optionnel : si fourni, le WS se rattache
 * à son événement `upgrade` (chemin `/voice` seulement) — sinon un serveur
 * HTTP dédié est créé (healthcheck `/health`).
 */
export async function startVoiceBridge(cfg: BridgeConfig): Promise<VoiceBridge> {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const connections = new Set<WebSocket>();
  // Une session vocale = UNE connexion amont : deux onglets sur le même
  // `?session=` doubleraient le flux audio vers llama-server — refus 409.
  const activeSessions = new Set<string>();
  const sessionOf = new Map<WebSocket, string>();

  const handleUpgrade = (req: import("node:http").IncomingMessage, socket: import("node:net").Socket, head: Buffer) => {
    const url = req.url ?? "";
    if (!url.startsWith("/voice")) {
      socket.destroy();
      return;
    }
    const sessionId = parseSessionId(url);
    const cookie = parseSessionCookie(req.headers.cookie);
    if (!sessionId || !cookie) {
      console.log(`[voice-bridge] refus upgrade : sessionId=${sessionId ? "ok" : "absent"} cookie=${cookie ? "ok" : "absent"} url=${url.slice(0, 60)}`);
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    void (async () => {
      const valid = await validateVoiceSession(cfg, sessionId, cookie);
      if (!valid) {
        console.log(`[voice-bridge] session refusée par Kelyos : ${sessionId.slice(0, 8)}… (kelyosUrl=${cfg.kelyosUrl})`);
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      if (activeSessions.has(sessionId)) {
        console.log(`[voice-bridge] session déjà active : ${sessionId.slice(0, 8)}…`);
        socket.write("HTTP/1.1 409 Conflict\r\n\r\n");
        socket.destroy();
        return;
      }
      console.log(`[voice-bridge] session validée : ${sessionId.slice(0, 8)}…`);
      activeSessions.add(sessionId);
      wss.handleUpgrade(req, socket, head, (ws) => {
        sessionOf.set(ws, sessionId);
        wss.emit("connection", ws, req);
      });
    })();
  };

  wss.on("connection", (client) => {
    connections.add(client);
    let upstream: WebSocket | null = null;
    let upstreamOpen = false;

    const failClient = (reason: string) => {
      try {
        client.send(JSON.stringify({ type: "error", error: { message: reason } }));
      } catch { /* socket peut être déjà mort */ }
      client.close(1011, reason);
    };

    let c2s = 0;
    let s2c = 0;
    const seenTypes = new Set<string>();
    let appends = 0;
    upstream = new WebSocket(cfg.upstreamUrl, { handshakeTimeout: UPSTREAM_OPEN_TIMEOUT_MS });
    upstream.on("open", () => {
      upstreamOpen = true;
      console.log(`[voice-bridge] amont connecté (${sessionOf.get(client)?.slice(0, 8) ?? "?"}…)`);
    });
    upstream.on("message", (data) => {
      const text = filterServerMessage(data.toString());
      s2c += 1;
      try {
        const parsed = JSON.parse(data.toString()) as { type?: string; error?: { message?: string } };
        const t = parsed.type;
        // Les `error` amont sont rares et critiques (ex. « conversation
        // does not fit in the context ») : on journalise le MESSAGE une
        // fois par valeur distincte — sans ça la session muette est
        // indiagnostiquable depuis les logs.
        if (t === "error") {
          const key = `srv:error:${parsed.error?.message ?? ""}`;
          if (!seenTypes.has(key)) {
            seenTypes.add(key);
            console.log(`[voice-bridge] ← error: ${String(parsed.error?.message ?? "?").slice(0, 200)}`);
          }
        } else if (t && !seenTypes.has(`srv:${t}`)) {
          seenTypes.add(`srv:${t}`);
          console.log(`[voice-bridge] ← ${t}`);
        }
      } catch { /* noop */ }
      if (text !== null && client.readyState === WebSocket.OPEN) client.send(text);
    });
    upstream.on("close", (code) => {
      console.log(`[voice-bridge] amont fermé code=${code} session=${sessionOf.get(client)?.slice(0, 8) ?? "?"}… c2s=${c2s} s2c=${s2c}`);
      if (client.readyState === WebSocket.OPEN) client.close(1000, "upstream closed");
    });
    upstream.on("error", (err) => {
      console.log(`[voice-bridge] amont en erreur : ${String(err).slice(0, 120)}`);
      failClient("moteur vocal injoignable");
    });

    client.on("message", (data) => {
      const text = filterClientMessage(data.toString());
      c2s += 1;
      try {
        const raw = JSON.parse(data.toString()) as { type?: string };
        const t = raw.type ?? "?";
        if (t === "input_audio_buffer.append") {
          appends += 1;
          if (appends === 1 || appends % 50 === 0) console.log(`[voice-bridge] → append #${appends}`);
        } else if (!seenTypes.has(`cli:${t}`)) {
          seenTypes.add(`cli:${t}`);
          console.log(`[voice-bridge] → ${t}`);
        }
      } catch { /* noop */ }
      if (text === null) return; // refus silencieux : hors allowlist ou trop gros
      if (!upstreamOpen || !upstream || upstream.readyState !== WebSocket.OPEN) {
        failClient("amont non prêt");
        return;
      }
      upstream.send(text);
    });
    const releaseSession = () => {
      const sid = sessionOf.get(client);
      if (sid) {
        activeSessions.delete(sid);
        sessionOf.delete(client);
      }
    };
    client.on("close", () => {
      console.log(`[voice-bridge] client fermé session=${sessionOf.get(client)?.slice(0, 8) ?? "?"}… c2s=${c2s} s2c=${s2c}`);
      connections.delete(client);
      releaseSession();
      try { upstream?.close(); } catch { /* noop */ }
    });
    client.on("error", () => {
      connections.delete(client);
      releaseSession();
      try { upstream?.close(); } catch { /* noop */ }
    });
  });

  // Serveur HTTP dédié (healthcheck) + upgrade WS — aucune dépendance à Next.
  // DEUX listeners loopback : `localhost` résout en ::1 en priorité sur la
  // plupart des systèmes, et le cookie de session est scopé par hostname —
  // l'URL ws fournie par /api/voice/session suit l'hôte de la page, donc le
  // bridge doit répondre sur 127.0.0.1 ET ::1 (loopback only, jamais LAN).
  const { createServer } = await import("node:http");
  const onRequest = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      // kelyosUrl/upstreamUrl exposés SANS secret : launch.ts s'en sert pour
      // détecter un bridge périmé (mauvaise URL applicative) et le relancer.
      res.end(JSON.stringify({
        ok: true,
        service: "kelyos-voice-bridge",
        kelyosUrl: cfg.kelyosUrl,
        upstreamUrl: cfg.upstreamUrl,
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  };
  const servers: import("node:http").Server[] = [];
  for (const host of ["127.0.0.1", "::1"] as const) {
    const s = createServer(onRequest);
    s.on("upgrade", handleUpgrade);
    try {
      await new Promise<void>((resolve, reject) => {
        s.once("error", reject);
        s.listen(cfg.port, host, () => resolve());
      });
      servers.push(s);
    } catch (err) {
      // ::1 peut être indisponible (IPv6 désactivé) — 127.0.0.1 suffit alors.
      if (host === "127.0.0.1") throw err;
      console.warn(`[voice-bridge] listener ${host} indisponible — loopback IPv4 seul.`);
      s.close();
    }
  }
  if (servers.length === 0) throw new Error("aucun listener loopback disponible");

  return {
    port: cfg.port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of connections) c.terminate();
        wss.close();
        let pending = servers.length;
        for (const s of servers) s.close(() => { if (--pending === 0) resolve(); });
      }),
  };
}
