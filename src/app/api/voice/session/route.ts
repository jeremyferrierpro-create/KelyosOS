/**
 * /api/voice/session — sessions vocales gouvernées (spec 060, US1/FR-002).
 *
 * POST   → crée une session vocale pour le principal authentifié
 *          (`voice:write`). Répond { sessionId, wsUrl, expiresAt } : le
 *          client ouvre ensuite le WebSocket du bridge avec `?session=`.
 * GET    → valide une session (?id=) POUR LE PRINCIPAL COURANT — c'est le
 *          point de contrôle appelé par le bridge WS avant de relayer vers
 *          llama-server. `voice:read`. Renvoie 404 si absente/expirée/
 *          terminée/étrangère (fail-closed, pas de distinction fuyarde).
 * DELETE → termine la session (?id=) — `voice:write`, idempotent.
 *
 * Aucune session n'est réutilisable après `endedAt` ni après `expiresAt`.
 */
import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { resolveAuth, requireScope } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { sessionBearer } from "@/lib/kernel/cookies";
import { SCOPE } from "@/lib/kernel/types";
import {
  createVoiceSession,
  endVoiceSession,
  findLiveSessionForPrincipal,
  getVoiceSession,
  voiceSessionBelongsTo,
} from "@/lib/voice/sessions";
import { KernelError } from "@/lib/kernel/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BRIDGE_PORT = process.env.KELYOS_VOICE_BRIDGE_PORT ?? "3778";

/**
 * Hôte du WebSocket bridge = celui de la REQUÊTE. Le cookie de session est
 * scopé par hostname : si l'app est servie sur `localhost`, un wsUrl en
 * `127.0.0.1` ne recevrait PAS le cookie → handshake 401 (bug réel du
 * 13/11). Allowlist loopback stricte — tout autre host retombe sur 127.0.0.1.
 */
function bridgeWsUrl(req: NextRequest, sessionId: string): string {
  const hostHeader = req.headers.get("host") ?? "";
  const hostname = hostHeader.split(":")[0] ?? "";
  const safe =
    hostname === "localhost" || hostname === "::1"
      ? hostname === "::1" ? "[::1]" : "localhost"
      : hostname === "127.0.0.1"
        ? "127.0.0.1"
        : "127.0.0.1";
  return `ws://${safe}:${BRIDGE_PORT}/voice?session=${sessionId}`;
}

export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    // Idempotent par principal : une session vivante est RÉUTILISÉE —
    // chaque POST ne doit pas consommer une place du registre borné.
    const existing = findLiveSessionForPrincipal(auth.tenant.id, auth.principal.id);
    const session =
      existing ??
      createVoiceSession({
        tenantId: auth.tenant.id,
        principalId: auth.principal.id,
      });
    if (!session) {
      throw KernelError.unavailable("Trop de sessions vocales actives — réessayez plus tard.");
    }
    return NextResponse.json({
      ok: true,
      session: {
        id: session.id,
        expiresAt: session.expiresAt,
        wsUrl: bridgeWsUrl(req, session.id),
      },
    });
  });
}

export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceRead);
    c.auth = auth;

    const id = req.nextUrl.searchParams.get("id");
    const session = id ? getVoiceSession(id) : null;
    // Fail-closed : session absente, expirée, terminée ou d'un autre
    // tenant/principal → même 404, aucune information de distinguishing.
    if (!session || !voiceSessionBelongsTo(session, auth.tenant.id, auth.principal.id)) {
      throw KernelError.notFound("Session vocale introuvable.");
    }
    return NextResponse.json({
      ok: true,
      session: { id: session.id, expiresAt: session.expiresAt },
    });
  });
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    const auth = await resolveAuth(sessionBearer(req), defaultStore());
    requireScope(auth.principal, SCOPE.voiceWrite);
    c.auth = auth;

    const id = req.nextUrl.searchParams.get("id");
    const session = id ? getVoiceSession(id) : null;
    if (!session || !voiceSessionBelongsTo(session, auth.tenant.id, auth.principal.id)) {
      throw KernelError.notFound("Session vocale introuvable.");
    }
    endVoiceSession(session.id);
    return NextResponse.json({ ok: true });
  });
}
