/**
 * Preuve E2E de l'agent du poste (specs/065 phase 1, T007bis) — chaîne
 * GOUVERNÉE complète contre le serveur réel (:3777) et le sidecar réel
 * (:3780) :
 *
 *   proposition #09 → décision approve → /api/os/execute → sidecar → poste
 *
 * Effets réels minimaux et réversibles : ouverture de NOTEPAD une fois
 * (alias « bloc-notes » → notepad) + une touche Enter inoffensive.
 * Les refus (deny-list, touche inconnue, approbation réutilisée) sont
 * prouvés AVANT tout effet.
 */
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

/** Chaîne #09 complète : proposition → approve → execute. Retourne le résultat d'exécution. */
async function governedExecute(cookie: string | undefined, intent: string, params: Record<string, string>) {
  const prop = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent, params }) }, cookie);
  const p = prop.body?.data?.proposal;
  if (prop.status !== 200 || !p) return { stage: "proposal", status: prop.status, body: prop.body };
  const dec = await api(`/api/missions/${p.missionId}/approvals/${p.approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) }, cookie);
  if (dec.status !== 200) return { stage: "decision", status: dec.status, body: dec.body };
  const ex = await api("/api/os/execute", { method: "POST", body: JSON.stringify({ intent, params, approvalId: p.approvalId, sessionRef: "e2e-065" }) }, cookie);
  return { stage: "execute", status: ex.status, body: ex.body, approvalId: p.approvalId };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `os-${stamp}@kelyos.test`, pw = `pw-${stamp}-O!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `os-${stamp}`, label: "os", scopes: [...DEFAULT_REAL_USER_SCOPES, "mission:write", "tool:execute", "voice:write", "os:execute"] });
  const cookie = await login(email, pw);
  check("login + scopes os:execute", !!cookie);

  // ── Refus AVANT proposition (deny-list + policy) ──
  const badKey = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent: "os.ui.key", params: { app: "x", key: "f13" } }) }, cookie);
  check("os.ui.key touche inconnue → refus proposition", badKey.status === 400, `status=${badKey.status}`);
  const shell = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "cmd" } }) }, cookie);
  check("os.app.open cmd → deny-list", shell.status === 400, `status=${shell.status}`);

  // ── E2E 1 : os.window.list (lecture, sans effet) ──
  const wl = await governedExecute(cookie, "os.window.list", {});
  check("window.list chaîne #09 → exécuté", wl.stage === "execute" && wl.status === 200 && wl.body?.ok === true, `stage=${wl.stage} status=${wl.status}`);
  const wins = (wl.body?.result?.windows ?? []) as string[];
  check("window.list fenêtres réelles bornées", wins.length > 0 && wins.length <= 50 && wins.every((w) => w.length <= 120), `count=${wins.length}`);

  // Approbation à usage unique : rejouer la même approvalId → 409.
  if (wl.stage === "execute" && wl.approvalId) {
    const replay = await api("/api/os/execute", { method: "POST", body: JSON.stringify({ intent: "os.window.list", params: {}, approvalId: wl.approvalId }) }, cookie);
    check("approvalId consommé → 409 (usage unique)", replay.status === 409, `status=${replay.status}`);
  }

  // ── E2E 2 : os.app.open alias « bloc-notes » → notepad (effet réel léger) ──
  const op = await governedExecute(cookie, "os.app.open", { app: "bloc-notes" });
  check("app.open bloc-notes → #09 → sidecar", op.stage === "execute" && op.status === 200 && op.body?.ok === true, `stage=${op.stage} status=${op.status}`);
  const openedApp = (op.body?.result?.app ?? "") as string;
  check("alias résolu → cible « notepad »", openedApp === "notepad", `app=${openedApp}`);

  // ── E2E 3 : os.window.list filtré « notepad » — la fenêtre ouverte apparaît ──
  await new Promise((r) => setTimeout(r, 1500));
  const wl2 = await governedExecute(cookie, "os.window.list", { filter: "bloc" });
  const w2 = (wl2.body?.result?.windows ?? []) as string[];
  check("window.list filter=bloc → notepad visible", w2.length > 0, `wins=${JSON.stringify(w2.slice(0, 3))}`);

  // ── E2E 4 : os.ui.key enter sur la fenêtre notepad (inoffensive) ──
  const uk = await governedExecute(cookie, "os.ui.key", { app: "bloc-notes", key: "enter" });
  check("ui.key enter #09 renforcée → exécuté", uk.stage === "execute" && uk.status === 200 && uk.body?.ok === true, `stage=${uk.stage} status=${uk.status} ${JSON.stringify(uk.body?.error ?? "")}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
