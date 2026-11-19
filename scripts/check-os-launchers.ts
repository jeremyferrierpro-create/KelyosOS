/**
 * Preuve E2E des lanceurs dock (specs/065 phase 2, T101/T102) — rejoue la
 * chaîne EXACTE du composant OsLaunchers contre le serveur réel (:3777) :
 *
 *   POST /api/voice/proposals (os.app.open, alias) → décision approve →
 *   POST /api/os/execute → sidecar → os.startfile(cible résolue)
 *
 * Cas couverts :
 *  - alias « open code » → cible = chemin absolu >64 car. (borne MAX_PATH
 *    prouvée des deux côtés : catalogue 260 + sidecar MAX_APP_CHARS 260)
 *  - deny-list par BASENAME sur chemin absolu (powershell.exe → 400
 *    avant proposition)
 *  - refus #09 deny → la mission se ferme, aucune exécution
 *  - rejeu approvalId → 409 (usage unique)
 *
 * Effet réel unique : ouverture d'OpenCode (app de dev installée sur ce
 * poste — réversible, sans destruction). VS Code a été ouvert une fois
 * lors d'une itération précédente du script (chemin exactement 64 car.).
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

async function main() {
  const stamp = Date.now().toString(36);
  const email = `dock-${stamp}@kelyos.test`, pw = `pw-${stamp}-O!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `dock-${stamp}`, label: "dock", scopes: [...DEFAULT_REAL_USER_SCOPES, "mission:write", "tool:execute", "voice:write", "os:execute"] });
  const cookie = await login(email, pw);
  check("login + scopes os:execute", !!cookie);

  // ── 1. Deny-list basename sur chemin absolu : refus AVANT proposition ──
  const ps = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" } }) }, cookie);
  check("os.app.open powershell.exe par chemin → deny-list 400", ps.status === 400, `status=${ps.status}`);

  // ── 2. Alias « open code » → proposition #09 (param court, résolution serveur) ──
  const prop = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "open code" } }) }, cookie);
  const p = prop.body?.data?.proposal;
  check("proposition os.app.open « open code » créée", prop.status === 200 && !!p?.approvalId, `status=${prop.status}`);

  // ── 3. Approbation → exécution → cible absolue >64 car. acceptée ──
  let execStatus = 0, execBody: any = null;
  if (p) {
    const dec = await api(`/api/missions/${p.missionId}/approvals/${p.approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) }, cookie);
    check("décision approve #09", dec.status === 200, `status=${dec.status}`);
    const ex = await api("/api/os/execute", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "open code" }, approvalId: p.approvalId, sessionRef: "dock-check" }) }, cookie);
    execStatus = ex.status; execBody = ex.body;
    check("exécution os.app.open « open code » → sidecar OK", ex.status === 200 && ex.body?.ok === true, `status=${ex.status} ${JSON.stringify(ex.body?.error ?? "")}`.slice(0, 140));
    const launched = String(execBody?.result?.app ?? "");
    check("cible résolue = chemin absolu OpenCode (>64 car.)", launched.length > 64 && launched.toLowerCase().includes("opencode.exe"), `len=${launched.length} «${launched.slice(0, 60)}…»`);

    // ── 4. approvalId à usage unique ──
    const replay = await api("/api/os/execute", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "open code" }, approvalId: p.approvalId }) }, cookie);
    check("approvalId rejoué → 409", replay.status === 409, `status=${replay.status}`);
  }

  // ── 5. Refus #09 deny : proposition → deny → exécution refusée ──
  const prop2 = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "calculatrice" } }) }, cookie);
  const p2 = prop2.body?.data?.proposal;
  if (p2) {
    const dec2 = await api(`/api/missions/${p2.missionId}/approvals/${p2.approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision: "deny" }) }, cookie);
    if (dec2.status !== 200) console.log("  [debug] prop2=", JSON.stringify(prop2.body)?.slice(0, 300), " dec2=", JSON.stringify(dec2.body)?.slice(0, 300));
    check("décision deny #09", dec2.status === 200, `status=${dec2.status}`);
    const ex2 = await api("/api/os/execute", { method: "POST", body: JSON.stringify({ intent: "os.app.open", params: { app: "calculatrice" }, approvalId: p2.approvalId }) }, cookie);
    check("exécution après deny → refusée", ex2.status !== 200 || ex2.body?.ok !== true, `status=${ex2.status}`);
  } else {
    check("proposition « calculatrice » créée", false, `status=${prop2.status}`);
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
