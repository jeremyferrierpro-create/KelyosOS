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
  // Tenant A : projet + atelier
  const emailA = `iso-a-${stamp}@kelyos.test`, pwA = `pw-${stamp}-A!`;
  await provisionRealUser({ email: emailA, password: pwA, tenantSlug: `iso-a-${stamp}`, label: "A", scopes: [...DEFAULT_REAL_USER_SCOPES, "project:read", "project:write"] });
  const cookieA = await login(emailA, pwA);
  const proj = await api("/api/projects", { method: "POST", body: JSON.stringify({ name: `IsoA-${stamp}` }) }, cookieA);
  const projectId = proj.body?.data?.project?.id ?? proj.body?.project?.id;
  await api(`/api/projects/${projectId}/workspace`, { method: "POST", body: JSON.stringify({ folderName: `iso-${stamp}` }) }, cookieA);
  check("tenant A : projet+atelier", !!projectId);

  // Tenant B : tente de lire les artefacts dev du projet de A
  const emailB = `iso-b-${stamp}@kelyos.test`, pwB = `pw-${stamp}-B!`;
  await provisionRealUser({ email: emailB, password: pwB, tenantSlug: `iso-b-${stamp}`, label: "B", scopes: [...DEFAULT_REAL_USER_SCOPES, "project:read", "project:write"] });
  const cookieB = await login(emailB, pwB);
  for (const route of ["git/status", "db/schema", "files?mode=list", "envs", "ops"]) {
    const r = await api(`/api/dev/${route}${route.includes("?") ? "&" : "?"}project=${projectId}`, {}, cookieB);
    const leaked = r.status === 200 && !!(r.body?.data?.git ?? r.body?.data?.schema ?? r.body?.data?.dir ?? r.body?.data?.envs ?? r.body?.data?.ops);
    check(`isolement ${route}`, !leaked && r.status >= 400, `status=${r.status} ${r.body?.error?.message ?? ""}`);
  }

  // Tenant C : scopes insuffisants (pas de project:read)
  const emailC = `iso-c-${stamp}@kelyos.test`, pwC = `pw-${stamp}-C!`;
  await provisionRealUser({ email: emailC, password: pwC, tenantSlug: `iso-c-${stamp}`, label: "C", scopes: [...DEFAULT_REAL_USER_SCOPES] });
  const cookieC = await login(emailC, pwC);
  const rC = await api(`/api/dev/git/status?project=${projectId}`, {}, cookieC);
  check("sans project:read → refus", rC.status === 403 || rC.status === 401, `status=${rC.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
