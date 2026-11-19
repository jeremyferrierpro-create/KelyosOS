import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
const BASE = "http://127.0.0.1:3777";
async function main() {
  const stamp = Date.now().toString(36);
  const email = `dwwm-cat-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-Kx9!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `dwwm-cat-${stamp}`, label: "check", scopes: [...DEFAULT_REAL_USER_SCOPES, "runtime:read"] });
  const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  const cookie = (login.headers.get("set-cookie") ?? "").match(/kelyos_session=([^;]+)/)?.[1];
  const res = await fetch(`${BASE}/api/dwwm/catalog`, { headers: { cookie: `kelyos_session=${cookie}` } });
  const body = await res.json();
  console.log("GET /api/dwwm/catalog →", res.status, "modules:", body?.data?.modules?.length, "expected:", body?.data?.expected);
  const withChunks = (body?.data?.modules ?? []).filter((m: { chunks: number }) => m.chunks > 0);
  console.log("avec chunks:", withChunks.map((m: { module_slug: string; chunks: number }) => `${m.module_slug}=${m.chunks}`).join(", "));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
