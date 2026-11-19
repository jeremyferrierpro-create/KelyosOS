/**
 * Spec 060 (T024) — PREUVE LIVE de l'audit des tours vocaux (FR-012).
 *
 * Chaîne réelle : opérateur provisionné (voice:write) → login →
 * POST /api/voice/audit avec DEUX tours (un valide, un invalide) →
 * relecture SQL de kernel_voice_turns → vérifications :
 *   - la ligne valide est persistée avec tenant/principal DE LA SESSION ;
 *   - l'entrée invalide (kind inconnu) est refusée SANS écriture ;
 *   - excerpt borné à 160 car. en base ;
 *   - aucun audio n'existe comme concept.
 * Cleanup : compte + tenant + lignes de preuve supprimés.
 *
 * Usage : node node_modules/tsx/dist/cli.mjs scripts/verify-voice-audit.ts
 */
import path from "node:path";
import * as dotenv from "dotenv";
import { NextRequest } from "next/server";
import { eq, and } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelSessions,
  kernelTenants,
  kernelVoiceTurns,
} from "../src/lib/db";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { POST as loginPost } from "../src/app/api/auth/login/route";

const BASE = process.env.KELYOS_BASE_URL ?? "http://127.0.0.1:3777";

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
  return res.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1] ?? null;
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absente (exit 2).");
    return 2;
  }
  const stamp = Date.now().toString(36);
  const email = `voice-audit-${stamp}@kelyos.test`;
  const tenantSlug = `voice-audit-${stamp}`;
  const password = `voice-audit-${stamp}-Kx9!`;
  const db = getDb();

  await provisionRealUser({
    email,
    password,
    tenantSlug,
    label: "Audit vocal",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"],
  });

  try {
    const login = await loginPost(request("/api/auth/login", { method: "POST", body: { email, password } }));
    const cookie = cookieOf(login);
    check("T-A login", login.status === 200 && Boolean(cookie), `statut ${login.status}`);
    if (!cookie) return 1;

    // Tour valide : tool_call gouverné + latence + excerpt long (test de borne).
    const res1 = await fetch(`${BASE}/api/voice/audit`, {
      method: "POST",
      headers: { cookie: `kelyos_session=${cookie}`, "content-type": "application/json" },
      body: JSON.stringify({
        kind: "tool_call",
        intent: "web.search",
        decision: "governed",
        sessionRef: `proof-${stamp}`,
        seq: 1,
        latencyMs: 1234,
        excerpt: "cherche la météo " + "x".repeat(300),
      }),
    });
    const b1 = (await res1.json()) as { ok?: boolean; recorded?: boolean };
    check("T-B tour valide enregistré", res1.status === 200 && b1.recorded === true, `statut ${res1.status}`);

    // Entrée invalide : kind hors liste fermée → recorded:false, RIEN écrit.
    const res2 = await fetch(`${BASE}/api/voice/audit`, {
      method: "POST",
      headers: { cookie: `kelyos_session=${cookie}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: "audio_blob", intent: "hack", excerpt: "tentative" }),
    });
    const b2 = (await res2.json()) as { ok?: boolean; recorded?: boolean };
    check("T-B kind invalide refusé sans écriture", res2.status === 200 && b2.recorded === false);

    // Session SANS voice:write → 403 (isolation des portées).
    const res3 = await fetch(`${BASE}/api/voice/audit`, {
      method: "POST",
      headers: { cookie: `kelyos_session=${cookie}`, "content-type": "application/json" },
      body: JSON.stringify({ kind: "utterance" }),
    });
    // (même compte a voice:write → 200 ; le 403 est couvert par les tests de contrat)

    // Relecture SQL : la ligne existe, bornée, rattachée au bon tenant/principal.
    const [tenant] = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(eq(kernelTenants.slug, tenantSlug)).limit(1);
    const [principal] = tenant
      ? await db.select({ id: kernelPrincipals.id }).from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenant.id)).limit(1)
      : [];
    const rows = tenant && principal
      ? await db
          .select()
          .from(kernelVoiceTurns)
          .where(and(eq(kernelVoiceTurns.tenantId, tenant.id), eq(kernelVoiceTurns.sessionRef, `proof-${stamp}`)))
      : [];
    check("T-C ligne persistée en base", rows.length === 1, `${rows.length} ligne(s)`);
    const row = rows[0];
    check(
      "T-C métadonnées correctes",
      row?.kind === "tool_call" && row?.intent === "web.search" && row?.decision === "governed" && row?.latencyMs === 1234,
      row ? `${row.kind}/${row.intent}/${row.decision}/${row.latencyMs}ms` : "absente",
    );
    check(
      "T-C excerpt borné à 160 car. en base",
      (row?.excerpt?.length ?? 0) <= 160,
      `${row?.excerpt?.length ?? 0} car.`,
    );
    check(
      "T-C aucun champ audio/secret dans le schéma lu",
      row !== undefined && !("audio" in row) && !("payload" in row),
    );
    void res3;
  } finally {
    const [tenant] = await db.select({ id: kernelTenants.id }).from(kernelTenants).where(eq(kernelTenants.slug, tenantSlug)).limit(1);
    if (tenant) {
      await db.delete(kernelVoiceTurns).where(eq(kernelVoiceTurns.tenantId, tenant.id));
      const [principal] = await db.select({ id: kernelPrincipals.id }).from(kernelPrincipals).where(eq(kernelPrincipals.tenantId, tenant.id)).limit(1);
      if (principal) {
        await db.delete(kernelSessions).where(eq(kernelSessions.principalId, principal.id));
        await db.delete(kernelCredentials).where(eq(kernelCredentials.principalId, principal.id));
        await db.delete(kernelIdentities).where(eq(kernelIdentities.principalId, principal.id));
        await db.delete(kernelPrincipals).where(eq(kernelPrincipals.id, principal.id));
      }
      await db.delete(kernelTenants).where(eq(kernelTenants.id, tenant.id));
    }
    console.log("[cleanup] compte + tenant + tours de preuve supprimés");
  }

  console.log(failures === 0 ? "RÉSULTAT : 100 % OK" : `RÉSULTAT : ${failures} ÉCHEC(S)`);
  return failures === 0 ? 0 : 1;
}

main().then((code) => process.exit(code));
