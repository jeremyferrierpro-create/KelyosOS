import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";

const BASE = "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };
async function api(path: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, { ...opts, headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function login(email: string, pw: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  return r.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `gap-${stamp}@kelyos.test`, pw = `pw-${stamp}-G!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `gap-${stamp}`, label: "gap", scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"] });
  const cookie = await login(email, pw);
  check("login", !!cookie);

  // Journal : 3 échecs dont 2 sur le même intent (agrégation testée).
  await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "declared_intent", ref: "mcp.connector.call", detail: "non câblé" }) }, cookie);
  await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "declared_intent", ref: "mcp.connector.call" }) }, cookie);
  await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "approval_denied", ref: "web.search" }) }, cookie);
  await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "route_error", ref: "/api/search", detail: "HTTP 503" }) }, cookie);

  const gaps = await api("/api/voice/failures", {}, cookie);
  const list = (gaps.body?.data?.gaps ?? []) as { kind: string; ref: string; count: number }[];
  check("GET gaps 200", gaps.status === 200, `status=${gaps.status}`);
  check("4 kinds consignés → 3 groupes", list.length === 3, `groups=${list.length}`);
  check("agrégation count=2 en tête", list[0]?.ref === "mcp.connector.call" && list[0]?.count === 2, JSON.stringify(list[0]));
  check("approval_denied présent", list.some((g) => g.kind === "approval_denied" && g.ref === "web.search"));

  // Gardes
  const bad = await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "crash", ref: "x" }) }, cookie);
  check("kind inconnu → 400", bad.status === 400, `status=${bad.status}`);
  const noRef = await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "route_error", ref: "" }) }, cookie);
  check("ref vide → 400", noRef.status === 400, `status=${noRef.status}`);
  const anon = await api("/api/voice/failures", { method: "POST", body: JSON.stringify({ kind: "route_error", ref: "x" }) });
  check("anonyme → refusé", anon.status === 401 || anon.status === 403, `status=${anon.status}`);

  // Isolation tenant : un second tenant ne voit pas les gaps du premier.
  const emailB = `gap-b-${stamp}@kelyos.test`, pwB = `pw-${stamp}-B!`;
  await provisionRealUser({ email: emailB, password: pwB, tenantSlug: `gap-b-${stamp}`, label: "gapB", scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"] });
  const cookieB = await login(emailB, pwB);
  const gapsB = await api("/api/voice/failures", {}, cookieB);
  check("isolement tenant", ((gapsB.body?.data?.gaps ?? []) as unknown[]).length === 0, `count=${gapsB.body?.data?.count}`);

  // FR-014 : source "observation" acceptée par le coffre (provenance bornée).
  const obs = await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "Fait observé de test", category: "fait", source: "observation" }) }, cookie);
  check("memory source=observation → 200", obs.status === 200, `status=${obs.status}`);
  const badSrc = await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "Fait test 2", category: "fait", source: "nimportequoi" }) }, cookie);
  check("source invalide → repli voice (200)", badSrc.status === 200, `status=${badSrc.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
