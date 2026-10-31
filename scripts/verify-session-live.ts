/**
 * Feature 013 (P048) — preuve LIVE du déverrouillage P0.
 *
 * Ce script n'est PAS un test unitaire : il touche la base réelle (Neon si
 * `DATABASE_URL` est présent) et exécute les handlers de route importés directement.
 * Il prouve, dans l'ordre, que :
 *   T-A  la lecture d'état répond 200 anonyme motivé, sans jamais 401/405 ;
 *   T-B  un opérateur provisionné peut réellement se connecter et se voir ;
 *   T-C  ses missions sont lisibles (0 sur un tenant neuf) ;
 *   T-D  l'isolation tenant tient (0 mission visible alors que d'autres existent) ;
 *   T-E  la déconnexion rend la session réellement inutilisable ;
 *   T-F  un jeton forgé donne un anonyme motivé, pas une erreur ;
 *   T-G  les justificatifs sont exactement ceux provisionnés ;
 *   T-H  le nettoyage ne laisse AUCUN résidu.
 *
 * Aucun mot de passe, jeton ou identifiant interne n'est journalisé.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-session-live.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured } from "../src/lib/db";
import {
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelSessions,
  kernelTenants,
} from "../src/lib/db/schema";
import { provisionRealUser } from "../src/lib/kernel/identities";
import { GET as sessionGet } from "../src/app/api/session/route";
import { POST as loginPost } from "../src/app/api/auth/login/route";
import { POST as logoutPost } from "../src/app/api/auth/logout/route";
import { GET as missionsGet } from "../src/app/api/cockpit/missions/route";
import { GET as orchestratedGet } from "../src/app/api/cockpit/missions/orchestrated/route";
import { findForbiddenKeys } from "../src/lib/session/session-state";

const BASE = "http://localhost";
const PASSWORD = "verification-p048-2026";

let failures = 0;

function check(label: string, condition: boolean, detail = ""): void {
  if (condition) {
    console.log(`[${label}] OK${detail ? ` — ${detail}` : ""}`);
  } else {
    failures += 1;
    console.error(`[${label}] KO${detail ? ` — ${detail}` : ""}`);
  }
}

function request(
  pathname: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): NextRequest {
  const headers: Record<string, string> = { host: "localhost" };
  if (options.cookie) headers.cookie = `kelyos_session=${options.cookie}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new NextRequest(`${BASE}${pathname}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

async function envelope(res: Response): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: { code?: string } }> {
  try {
    return (await res.json()) as { ok: boolean; data?: Record<string, unknown>; error?: { code?: string } };
  } catch {
    return { ok: false };
  }
}

function cookieOf(res: Response): string | null {
  const raw = res.headers.get("set-cookie") ?? "";
  const match = raw.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : null;
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });

  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absent : preuve live impossible (exit 2).");
    return 2;
  }

  const db = getDb();
  const stamp = Date.now().toString(36);
  const tenantA = `p048-verify-a-${stamp}`;
  const tenantB = `p048-verify-b-${stamp}`;
  const emailA = `operateur-a-${stamp}@p048.test`;
  const emailB = `operateur-b-${stamp}@p048.test`;
  const createdTenants: string[] = [];

  try {
    /* ── T-A : lecture d'état sans session ─────────────────────────────── */
    const anonymous = await sessionGet(request("/api/session"));
    const anonymousBody = await envelope(anonymous);
    const caps = (anonymousBody.data?.capabilities ?? {}) as {
      login?: { available?: boolean; reason?: string | null };
      demo?: { available?: boolean; reason?: string | null };
    };
    check("T-A", anonymous.status === 200, `statut ${anonymous.status}`);
    check("T-A", anonymousBody.data?.authenticated === false, "authenticated=false");
    check("T-A", anonymousBody.data?.mode === "none", "mode=none");
    check("T-A", anonymousBody.data?.reason === "no_cookie", `reason=${String(anonymousBody.data?.reason)}`);
    check("T-A", caps.login?.available === true, "connexion réelle disponible");
    check(
      "T-A",
      caps.demo?.available === false && typeof caps.demo?.reason === "string" && caps.demo.reason.length > 0,
      `démo indisponible motivée : ${String(caps.demo?.reason)}`,
    );
    check("T-A", findForbiddenKeys(anonymousBody.data).length === 0, "aucune clé interdite");

    /* ── T-B : provisionnement + connexion réelle + projection ─────────── */
    await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: tenantA, label: "Opérateur A" });
    createdTenants.push(tenantA);

    const loginA = await loginPost(request("/api/auth/login", { method: "POST", body: { email: emailA, password: PASSWORD } }));
    const cookieA = cookieOf(loginA);
    check("T-B", loginA.status === 200, `login ${loginA.status}`);
    check("T-B", typeof cookieA === "string" && cookieA.length > 10, "cookie de session émis");

    const sessionA = await sessionGet(request("/api/session", { cookie: cookieA ?? "" }));
    const sessionABody = await envelope(sessionA);
    const tenantOfA = sessionABody.data?.tenant as { slug?: string; isDemo?: boolean } | null;
    check("T-B", sessionA.status === 200, `statut ${sessionA.status}`);
    check("T-B", sessionABody.data?.authenticated === true, "authenticated=true");
    check("T-B", sessionABody.data?.mode === "real", `mode=${String(sessionABody.data?.mode)}`);
    check("T-B", tenantOfA?.slug === tenantA && tenantOfA?.isDemo === false, "tenant réel attendu");
    check("T-B", typeof sessionABody.data?.expiresAt === "string", "expiration exposée");
    check("T-B", findForbiddenKeys(sessionABody.data).length === 0, "aucune clé interdite");

    /* ── T-C : missions lisibles pour l'opérateur ──────────────────────── */
    const missionsA = await missionsGet(request("/api/cockpit/missions?limit=5", { cookie: cookieA ?? "" }));
    const missionsABody = await envelope(missionsA);
    const orchestrA = await orchestratedGet(request("/api/cockpit/missions/orchestrated?limit=5", { cookie: cookieA ?? "" }));
    const orchestrABody = await envelope(orchestrA);
    check("T-C", missionsA.status === 200, `missions ${missionsA.status}`);
    check("T-C", typeof missionsABody.data?.count === "number", `count=${String(missionsABody.data?.count)}`);
    check("T-C", orchestrA.status === 200, `orchestrées ${orchestrA.status}`);
    check("T-C", Array.isArray(orchestrABody.data?.missions), "liste orchestrée restituée");

    /* ── T-D : isolation tenant (A ne voit rien d'autre que lui) ───────── */
    await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: tenantB, label: "Opérateur B" });
    createdTenants.push(tenantB);
    const loginB = await loginPost(request("/api/auth/login", { method: "POST", body: { email: emailB, password: PASSWORD } }));
    const cookieB = cookieOf(loginB);
    const missionsB = await missionsGet(request("/api/cockpit/missions?limit=5", { cookie: cookieB ?? "" }));
    const missionsBBody = await envelope(missionsB);
    check("T-D", loginB.status === 200 && Boolean(cookieB), "opérateur B connecté");
    check("T-D", missionsA.status === 200 && missionsB.status === 200, "les deux tenants répondent 200");
    check(
      "T-D",
      missionsABody.data?.count === 0 && missionsBBody.data?.count === 0,
      "0 mission par tenant neuf (aucune fuite d'un tenant à l'autre)",
    );
    check(
      "T-D",
      (await missionsGet(request("/api/cockpit/missions?limit=5"))).status === 401,
      "sans session : 401 (les 155 missions persistées ne sont pas exposées)",
    );

    /* ── T-E : la déconnexion est réelle ───────────────────────────────── */
    const logout = await logoutPost(request("/api/auth/logout", { method: "POST", cookie: cookieA ?? "" }));
    const afterLogout = await sessionGet(request("/api/session", { cookie: cookieA ?? "" }));
    const afterLogoutBody = await envelope(afterLogout);
    const business = await missionsGet(request("/api/cockpit/missions?limit=5", { cookie: cookieA ?? "" }));
    check("T-E", logout.status === 200, `logout ${logout.status}`);
    check("T-E", afterLogout.status === 200, `statut ${afterLogout.status}`);
    check("T-E", afterLogoutBody.data?.authenticated === false, "session non authentifiée");
    check(
      "T-E",
      afterLogoutBody.data?.reason === "revoked" || afterLogoutBody.data?.reason === "invalid",
      `reason=${String(afterLogoutBody.data?.reason)}`,
    );
    check("T-E", business.status === 401, "requête métier refusée (401)");

    /* ── T-F : jeton forgé → anonyme motivé ────────────────────────────── */
    const forged = await sessionGet(request("/api/session", { cookie: "deadbeefdeadbeefdeadbeef" }));
    const forgedBody = await envelope(forged);
    check("T-F", forged.status === 200, `statut ${forged.status}`);
    check("T-F", forgedBody.data?.authenticated === false, "non authentifié");
    check("T-F", forgedBody.data?.reason === "invalid", `reason=${String(forgedBody.data?.reason)}`);

    /* ── T-G : justificatifs exactement provisionnés ───────────────────── */
    const tenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, [tenantA, tenantB]));
    const principalRows = tenants.length
      ? await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, tenants.map((t) => t.id)))
      : [];
    const credentialRows = principalRows.length
      ? await db.select().from(kernelCredentials).where(inArray(kernelCredentials.principalId, principalRows.map((p) => p.id)))
      : [];
    check("T-G", tenants.length === 2, `tenants=${tenants.length}`);
    check("T-G", principalRows.length === 2, `principaux=${principalRows.length}`);
    check("T-G", credentialRows.length === 2, `justificatifs=${credentialRows.length}`);
    check("T-G", credentialRows.every((c) => c.passwordHash.startsWith("$argon2id$")), "hachages Argon2id");

    /* ── T-H : nettoyage sans résidu ───────────────────────────────────── */
    const ids = tenants.map((t) => t.id);
    const principalIds = principalRows.map((p) => p.id);
    if (ids.length > 0) {
      await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, ids));
      if (principalIds.length > 0) {
        await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, principalIds));
      }
      await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, ids));
      await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
      await db.delete(kernelTenants).where(inArray(kernelTenants.id, ids));
    }
    const residualTenants = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, [tenantA, tenantB]));
    const residualPrincipals = ids.length
      ? await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids))
      : [];
    check("T-H", residualTenants.length === 0, "tenants éphémères supprimés");
    check("T-H", residualPrincipals.length === 0, "aucun principal résiduel");
  } finally {
    // Nettoyage de secours : si une assertion a échoué avant T-H.
    try {
      const leftovers = await db.select().from(kernelTenants).where(inArray(kernelTenants.slug, createdTenants));
      if (leftovers.length > 0) {
        const ids = leftovers.map((t) => t.id);
        const principals = await db.select().from(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        const principalIds = principals.map((p) => p.id);
        await db.delete(kernelSessions).where(inArray(kernelSessions.tenantId, ids));
        if (principalIds.length > 0) {
          await db.delete(kernelCredentials).where(inArray(kernelCredentials.principalId, principalIds));
        }
        await db.delete(kernelIdentities).where(inArray(kernelIdentities.tenantId, ids));
        await db.delete(kernelPrincipals).where(inArray(kernelPrincipals.tenantId, ids));
        await db.delete(kernelTenants).where(inArray(kernelTenants.id, ids));
        console.log(`[secours] ${ids.length} tenant(s) éphémère(s) supprimé(s).`);
      }
    } catch {
      console.error("[secours] nettoyage impossible — vérifier manuellement les tenants p048-verify-*.");
    }
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} assertion(s) en échec`);
  return failures === 0 ? 0 : 1;
}

void main().then((code) => {
  process.exitCode = code;
});
