import { NextRequest, NextResponse } from "next/server";
import { baseContext, runGuarded } from "@/lib/kernel/http";
import { ok, fail, statusOf } from "@/lib/kernel/envelope";
import { KernelError } from "@/lib/kernel/errors";
import {
  CORRELATION_HEADER,
  demoEnabled,
  demoSessionTtlMs,
  isAuthConfigured,
} from "@/lib/kernel/config";
import {
  DEMO_PRINCIPAL_LABEL,
  ensureDemoIdentity,
  issueDemoSession,
  revokeDemoSession,
} from "@/lib/kernel/session";
import {
  assertTrustedOrigin,
  clearSessionCookie,
  isSecureRequest,
  sessionBearer,
  sessionToken,
  setSessionCookie,
  assertDemoReachable,
} from "@/lib/kernel/cookies";
import { resolveAuth } from "@/lib/kernel/auth";
import { defaultStore } from "@/lib/kernel/store";
import { isDatabaseConfigured } from "@/lib/db";
import {
  anonymousSession,
  capabilitiesFor,
  projectSessionState,
  reasonOfAuthenticationFailure,
  type CapabilityFacts,
} from "@/lib/session/session-state";

export const dynamic = "force-dynamic";

/**
 * GET /api/session — LECTURE d'état de session (Feature 013 / P048).
 *
 * Répond **toujours 200** avec une vue ASSAINIE : ni jeton, ni hachage, ni mot de
 * passe, ni identifiant interne. Une absence de session n'est PAS une erreur : c'est
 * une réponse légitime (« je ne suis pas connecté, et voici pourquoi, et voici ce qui
 * est disponible pour entrer »). C'est précisément ce qui manquait à l'interface, qui
 * ne découvrait son état qu'en essuyant un 401 sur une route métier.
 *
 * GARDE ANTI-RÉGRESSION (FR-004) : ce handler est STRICTEMENT en lecture seule. Il ne
 * doit JAMAIS appeler `ensureDemoIdentity`, `issueDemoSession`, `revokeSession` ni
 * `renewSession` — aucune émission, aucun rafraîchissement, aucune révocation. Les
 * chemins d'écriture restent POST (démo) et DELETE (démo) ci-dessous, inchangés.
 */
export async function GET(req: NextRequest) {
  const ctx = baseContext(req);
  return runGuarded(ctx, async (c) => {
    // 1. Capacités d'entrée dérivées de faits serveur — lues SANS jamais lever :
    //    une démo indisponible est un ÉTAT à expliquer, pas une erreur à propager.
    let demoReachable = true;
    let demoUnreachableReason: string | null = null;
    try {
      assertDemoReachable(req);
    } catch (err) {
      demoReachable = false;
      demoUnreachableReason = err instanceof Error ? err.message : null;
    }

    const facts: CapabilityFacts = {
      authConfigured: isAuthConfigured(),
      dbConfigured: isDatabaseConfigured(),
      demoFlag: demoEnabled(),
      demoReachable,
      demoUnreachableReason,
    };
    const capabilities = capabilitiesFor(facts);
    const observedAt = new Date().toISOString();

    // 2. Aucun cookie → anonyme explicite (motif fermé, jamais un 401).
    const bearer = sessionBearer(req);
    if (!bearer) return anonymousSession(capabilities, "no_cookie", observedAt);

    // 3. Cookie présent → résolution réelle. Un échec (expirée, révoquée, inconnue,
    //    identité irrésolue, persistance absente) DÉGRADE en anonyme motivé : la
    //    lecture d'état ne fabrique jamais d'acteur et ne renvoie jamais 401.
    try {
      const auth = await resolveAuth(bearer, defaultStore());
      c.auth = auth;
      return projectSessionState(auth, capabilities, observedAt);
    } catch (err) {
      const message = err instanceof Error ? err.message : null;
      return anonymousSession(capabilities, reasonOfAuthenticationFailure(message), observedAt);
    }
  });
}

/**
 * /api/session — isolated DEMO browser session (Phase 4).
 *
 * POST   → mint a short-lived demo session for the server-fixed `cockpit-demo`
 *          identity and set it as an HttpOnly cookie. Fail-closed: refuses when the
 *          demo mode is disabled or in production, on a cross-origin request, or if
 *          the secret/DB prerequisite is missing. The raw bearer is written ONLY to
 *          the Set-Cookie header — never to the JSON body, logs, or errors.
 * DELETE → revoke the caller's persisted session and clear the cookie. Idempotent;
 *          never claims revocation if the persistent write failed.
 *
 * The identity (principal/tenant/scopes) is decided entirely server-side; the client
 * supplies NOTHING that could widen it.
 */
export async function POST(req: NextRequest) {
  const ctx = baseContext(req);
  try {
    if (!demoEnabled()) {
      throw KernelError.forbidden("Mode démonstration désactivé (KELYOS_DEMO_ENABLED requis, hors production).");
    }
    assertDemoReachable(req);
    assertTrustedOrigin(req);

    const identity = await ensureDemoIdentity();
    const ttlMs = demoSessionTtlMs();
    // Order matters: mint in the DB FIRST; only then set the cookie. A failure here
    // (missing secret, DB down) throws and NO cookie is written.
    const issued = await issueDemoSession(identity, ttlMs);

    const res = NextResponse.json(
      ok(ctx, {
        mode: "demo",
        principal: DEMO_PRINCIPAL_LABEL,
        expiresAt: issued.expiresAt,
        authenticated: true,
      }),
      { status: 200, headers: { [CORRELATION_HEADER]: ctx.correlationId } },
    );
    setSessionCookie(res, issued.token, Math.floor(ttlMs / 1000), isSecureRequest(req));
    return res;
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}

export async function DELETE(req: NextRequest) {
  const ctx = baseContext(req);
  try {
    assertTrustedOrigin(req);
    const token = sessionToken(req);
    if (token) {
      // Propagates a fail-closed 503 if the persistent revoke cannot be performed —
      // we never report success on an unrecorded revocation.
      await revokeDemoSession(token);
    }
    const res = NextResponse.json(ok(ctx, { revoked: true, authenticated: false }), {
      status: 200,
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
    clearSessionCookie(res, isSecureRequest(req));
    return res;
  } catch (err) {
    return NextResponse.json(fail(ctx, err), {
      status: err instanceof KernelError ? err.status : statusOf(err),
      headers: { [CORRELATION_HEADER]: ctx.correlationId },
    });
  }
}
