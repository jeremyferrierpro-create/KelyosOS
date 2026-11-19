/**
 * Preuve live specs/066 — routines planifiées.
 *  1. CRUD /api/routines (création schedule + at_launch)
 *  2. runNow read → statut ok + notification kernel_notifications
 *  3. runNow write → approval_pending, JAMAIS exécuté
 *  4. isolation tenant (user B ne voit rien)
 *  5. validations (mauvais triggerTime, actionId inconnu)
 */
import { config } from "dotenv";
config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";

const BASE = process.env.KELYOS_BASE_URL ?? "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra = "") => { if (ok) { pass++; console.log("PASS", name); } else { fail++; console.log("FAIL", name, extra); } };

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
  const email = `rt-${stamp}@kelyos.test`, pw = `pw-${stamp}-R!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `rt-${stamp}`, label: "rt", scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"] });
  const cookie = await login(email, pw);
  check("login", !!cookie);
  if (!cookie) return;

  // 1. liste vide
  const l0 = await api("/api/routines", {}, cookie);
  check("GET routines vide", l0.status === 200 && l0.body?.ok && l0.body?.data?.count === 0, JSON.stringify(l0.body).slice(0, 200));

  // 2. création schedule valide + runNow (notif.list = read déterministe)
  const c1 = await api("/api/routines", { method: "POST", body: JSON.stringify({ label: "check notifs", actionId: "notif.list", triggerKind: "schedule", triggerTime: "07:00", runNow: true }) }, cookie);
  const r1 = c1.body?.data?.routine;
  check("POST routine schedule", c1.status === 200 && !!r1?.id, JSON.stringify(c1.body).slice(0, 200));
  check("runNow read → ok", c1.body?.data?.run === "ok", `run=${c1.body?.data?.run}`);

  // 3. création at_launch
  const c2 = await api("/api/routines", { method: "POST", body: JSON.stringify({ label: "briefing", actionId: "crm.pipeline.summary", triggerKind: "at_launch" }) }, cookie);
  check("POST routine at_launch", c2.status === 200 && c2.body?.data?.routine?.triggerKind === "at_launch", JSON.stringify(c2.body).slice(0, 200));

  // 4. write → approval_pending jamais exécuté
  const c3 = await api("/api/routines", { method: "POST", body: JSON.stringify({ label: "event test", actionId: "calendar.event.create", params: { title: "Test routine" }, triggerKind: "at_launch", runNow: true }) }, cookie);
  check("write → approval_pending", c3.body?.data?.run === "approval_pending", `run=${c3.body?.data?.run}`);

  // 5. validations
  const bad1 = await api("/api/routines", { method: "POST", body: JSON.stringify({ label: "x", actionId: "notif.list", triggerKind: "schedule", triggerTime: "25:99" }) }, cookie);
  check("triggerTime invalide → 4xx", bad1.status >= 400, `status=${bad1.status}`);
  const bad2 = await api("/api/routines", { method: "POST", body: JSON.stringify({ label: "x", actionId: "inconnu.action", triggerKind: "at_launch" }) }, cookie);
  check("actionId inconnu → 4xx", bad2.status >= 400, `status=${bad2.status}`);

  // 6. PATCH disable + DELETE
  const p1 = await api(`/api/routines/${r1.id}`, { method: "PATCH", body: JSON.stringify({ enabled: false }) }, cookie);
  check("PATCH enabled=false", p1.status === 200 && p1.body?.data?.routine?.enabled === false, JSON.stringify(p1.body).slice(0, 150));
  const d1 = await api(`/api/routines/${r1.id}`, { method: "DELETE" }, cookie);
  check("DELETE routine", d1.status === 200, `status=${d1.status}`);

  // 7. isolation tenant
  const emailB = `rtb-${stamp}@kelyos.test`, pwB = `pw-${stamp}-RB!`;
  await provisionRealUser({ email: emailB, password: pwB, tenantSlug: `rtb-${stamp}`, label: "rtb", scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"] });
  const cookieB = await login(emailB, pwB);
  const lB = await api("/api/routines", {}, cookieB!);
  const remaining = lB.body?.data?.routines ?? [];
  check("isolation tenant", lB.status === 200 && remaining.every((r: { label: string }) => !r.label.includes("briefing") && r.label !== "check notifs"), `count=${remaining.length}`);

  // 8. non authentifié → refus
  const noauth = await api("/api/routines");
  check("sans session → refus", noauth.status === 401 || noauth.status === 403, `status=${noauth.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
