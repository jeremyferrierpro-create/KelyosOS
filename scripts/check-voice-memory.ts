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
  const email = `mem-${stamp}@kelyos.test`, pw = `pw-${stamp}-M!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `mem-${stamp}`, label: "mem", scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"] });
  const cookie = await login(email, pw);
  check("login", !!cookie);

  // POST fait
  const p1 = await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "Le client Dupont préfère les appels le matin", category: "contact" }) }, cookie);
  check("remember", p1.status === 200 && p1.body?.data?.fact?.fact?.includes("Dupont"), `status=${p1.status}`);
  const fid = p1.body?.data?.fact?.id;

  // Dédup
  const p2 = await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "le client dupont préfère les appels le matin", category: "contact" }) }, cookie);
  check("dedoublonnage", p2.body?.data?.deduplicated === true, JSON.stringify(p2.body?.data?.deduplicated));

  // Liste + rappel
  const list = await api("/api/voice/memory", {}, cookie);
  check("list", (list.body?.data?.facts ?? []).length === 1, `count=${list.body?.data?.count}`);
  const rec = await api("/api/voice/memory?q=dupont", {}, cookie);
  check("recall q=dupont", (rec.body?.data?.facts ?? []).length === 1);
  const rec0 = await api("/api/voice/memory?q=zzz-inexistant", {}, cookie);
  check("recall vide", (rec0.body?.data?.facts ?? []).length === 0);

  // Oubli
  const del = await api("/api/voice/memory", { method: "DELETE", body: JSON.stringify({ id: "dupont" }) }, cookie);
  check("forget", del.status === 200 && del.body?.data?.forgotten === true, `status=${del.status}`);
  const list2 = await api("/api/voice/memory", {}, cookie);
  check("post-forget vide", (list2.body?.data?.facts ?? []).length === 0);

  // Gardes
  const badCat = await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "x", category: "inconnu" }) }, cookie);
  check("catégorie invalide → 400", badCat.status === 400, `status=${badCat.status}`);
  const sens = await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "mon mot de passe wifi", category: "contrainte", sensitive: true }) }, cookie);
  check("sensible sans #09 → 422", sens.status === 422, `status=${sens.status}`);

  // Isolation tenant
  const emailB = `mem-b-${stamp}@kelyos.test`, pwB = `pw-${stamp}-B!`;
  await provisionRealUser({ email: emailB, password: pwB, tenantSlug: `mem-b-${stamp}`, label: "memB", scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"] });
  const cookieB = await login(emailB, pwB);
  await api("/api/voice/memory", { method: "POST", body: JSON.stringify({ fact: "fait du tenant A", category: "fait" }) }, cookie);
  const listB = await api("/api/voice/memory", {}, cookieB);
  check("isolement tenant", (listB.body?.data?.facts ?? []).length === 0, `count=${listB.body?.data?.count}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
