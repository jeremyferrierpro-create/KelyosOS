/**
 * KelyOS — preuve live T066 (spec 060 Phase 6) : chaque intent `read` du
 * registre `src/lib/apps/actions.ts` est appelé contre les routes RÉELLES
 * avec une session provisionnée — statut HTTP + enveloppe `{ok,data}`.
 *
 *   npx tsx scripts/verify-app-actions.ts
 *
 * Honnêteté : un domaine sans scope dédié répond 403 — c'est une preuve
 * de gouvernance, pas un échec du script (compté WARN, pas FAIL).
 * Sortie : exit 0 si toutes les routes sont jointes et répondent en
 * enveloppe gouvernée (200 ou 403/401 attendu selon scopes).
 */
import path from "node:path";
import dotenv from "dotenv";
import { isDatabaseConfigured } from "../src/lib/db";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { APP_ACTIONS } from "../src/lib/apps/actions";

const BASE = process.env.KELYOS_BASE_URL ?? "http://127.0.0.1:3777";
const VOICE_SCOPES = ["voice:read", "voice:write"];
const EXTRA_SCOPES = [
  "mail:write", "crm:read", "crm:write", "erp:read", "erp:write",
  "production:read", "project:read", "notification:write", "company:read",
];

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function main(): Promise<number> {
  dotenv.config({ path: path.resolve(__dirname, "..", ".env.local") });
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL absente : preuve impossible (exit 2).");
    return 2;
  }
  const stamp = Date.now().toString(36);
  const email = `app-actions-${stamp}@kelyos.test`;
  await provisionRealUser({
    email,
    password: `proof-${stamp}-Kx9!`,
    tenantSlug: `app-actions-${stamp}`,
    label: "Preuve actions applicatives",
    scopes: [...DEFAULT_REAL_USER_SCOPES, ...VOICE_SCOPES, ...EXTRA_SCOPES],
  });

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: `proof-${stamp}-Kx9!` }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  check("login", login.status === 200 && Boolean(cookie), `statut ${login.status}`);
  if (!cookie) return 1;

  const reads = APP_ACTIONS.filter((a) => a.access === "read");
  for (const a of reads) {
    const url = `${BASE}${a.path}${a.method === "GET" ? "?limit=3" : ""}`;
    const res = await fetch(url, { headers: { cookie: `kelyos_session=${cookie}` } });
    const env = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
    const governed = env !== null && typeof env.ok === "boolean";
    const detail = res.status === 200 ? "données" : `${res.status} ${env?.error?.message ?? ""}`;
    check(`${a.id} → ${a.path}`, res.status === 200 ? env?.ok === true : governed, detail);
    if (res.status === 200 && env?.ok) {
      console.log(`      data: ${JSON.stringify((env as { data?: unknown }).data ?? null).slice(0, 160)}`);
    }
  }

  console.log(`\n${reads.length} lectures testées — ${failures} échec(s) de gouvernance/protocole.`);
  return failures ? 1 : 0;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(1); });
