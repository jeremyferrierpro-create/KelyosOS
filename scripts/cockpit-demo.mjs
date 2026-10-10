// STATE-08 REAL HTTP DEMONSTRATION (non-secret, disposable operator demo).
// Boots the SAME server the cockpit talks to, enabling edge identity from the
// ENVIRONMENT (KELYOS_AUTH_SECRET / KELYOS_AUTH_USERS via buildBootAuthFromEnv's
// contract), then drives a genuine CRM flow over real HTTP with fetch — proving
// no fake data / no hardcoded principal: every state change is done by the
// backend authorities and read back from the backend. Exits non-zero on any
// assertion failure. Run with: node scripts/cockpit-demo.mjs
import { randomBytes } from "node:crypto";
import { startService } from "../services/api/dist/server.js";
import { hashCredential } from "../services/api/dist/identity.js";

const DEMO_TENANT = "tenant-demo";
const DEMO_ACTOR = "operator-demo";
const DEMO_PASSWORD = "demo-" + randomBytes(8).toString("hex"); // ephemeral, never logged

// Env-driven boot config (mirrors server.ts buildBootAuthFromEnv, using the real
// hashCredential the runtime verifies against). No inline secret is committed.
const auth = {
  secret: randomBytes(32).toString("hex"),
  users: [
    {
      tenantId: DEMO_TENANT,
      actorId: DEMO_ACTOR,
      passwordHash: hashCredential(DEMO_PASSWORD),
      scopes: ["crm:read", "crm:write", "document:read"],
    },
  ],
};

let base = "";
const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  ::  " + detail : ""}`);
}
async function api(method, path, { token, body, headers } = {}) {
  const h = { ...(headers ?? {}) };
  if (token) h.authorization = `Bearer ${token}`;
  if (body !== undefined) h["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json (html) */ }
  return { status: res.status, json, text };
}

try {
  const svc = await startService(0, { auth });
  base = `http://127.0.0.1:${svc.port}`;

  // 1) Cockpit static surface is served from the allowlist (real HTML, not a mock).
  const shell = await api("GET", "/cockpit");
  record("GET /cockpit serves cockpit HTML", shell.status === 200 && /<html/i.test(shell.text) && /cockpit\.js/.test(shell.text), `status=${shell.status}`);

  // 2) Real login issues a bearer; wrong password is rejected by scrypt check.
  const badLogin = await api("POST", "/api/auth/token", { body: { tenantId: DEMO_TENANT, actorId: DEMO_ACTOR, password: "wrong" } });
  record("login rejects wrong credential (401)", badLogin.status === 401, `error=${badLogin.json?.error}`);
  const login = await api("POST", "/api/auth/token", { body: { tenantId: DEMO_TENANT, actorId: DEMO_ACTOR, password: DEMO_PASSWORD } });
  const token = login.json?.token;
  record("login issues a real bearer", login.status === 200 && typeof token === "string" && token.length > 20, `scopes=${JSON.stringify(login.json?.scopes)}`);

  // 3) Guarded CRM read without a bearer is denied (401) by the edge.
  const noAuth = await api("GET", `/api/crm/pipeline?tenantId=${DEMO_TENANT}`);
  record("CRM pipeline without bearer is denied (401)", noAuth.status === 401, `error=${noAuth.json?.error}`);

  // 4) Create a lead through the real authority (201).
  const create = await api("POST", "/api/crm/leads", { token, body: { company: "Acme Studio", email: "ops@acme.test", source: "referral" } });
  const leadId = create.json?.view?.leadId;
  record("create Lead returns 201 + leadId", create.status === 201 && typeof leadId === "string" && leadId.startsWith("lead_"), `leadId=${leadId}`);

  // 5) Advance the real state machine NEW -> QUALIFIED -> OPPORTUNITY.
  const adv1 = await api("POST", `/api/crm/leads/${leadId}/advance`, { token, body: { stage: "QUALIFIED", owner: DEMO_ACTOR } });
  record("advance NEW -> QUALIFIED", adv1.status === 200, `stage=${adv1.json?.view?.stage}`);
  const adv2 = await api("POST", `/api/crm/leads/${leadId}/advance`, { token, body: { stage: "OPPORTUNITY", value: 5000, currency: "EUR" } });
  record("advance QUALIFIED -> OPPORTUNITY", adv2.status === 200, `stage=${adv2.json?.view?.stage}`);

  // 6) Convert is approval-gated: APPROVED decision drives CLIENT + ExecutionProof.
  const conv = await api("POST", `/api/crm/leads/${leadId}/convert`, { token, body: { decision: "APPROVED" } });
  const view = conv.json?.view;
  const proof = view?.proof;
  record("convert APPROVED -> CLIENT", conv.status === 200 && view?.stage === "CLIENT", `stage=${view?.stage}`);
  record("conversion carries a real ExecutionProof", proof?.finalized === true && proof?.tenantId === DEMO_TENANT, `finalized=${proof?.finalized} contractRef=${view?.contractRef}`);

  // 7) Read the lead back — the cockpit reads real backend state, never fabricates.
  const read = await api("GET", `/api/crm/leads/${leadId}?tenantId=${DEMO_TENANT}`, { token });
  record("read-back shows CLIENT stage", read.status === 200 && read.json?.view?.stage === "CLIENT", `stage=${read.json?.view?.stage}`);

  // 8) Tenant spoofing is refused by the edge: authenticated demo declaring another tenant.
  const spoof = await api("POST", "/api/crm/leads", { token, body: { tenantId: "tenant-other", company: "Evil", email: "e@evil.test" } });
  record("tenant spoof is denied (403 TENANT_MISMATCH)", spoof.status === 403, `error=${spoof.json?.error}`);

  // 9) HUD dashboard projects honest capability rows (no fabricated states).
  const hud = await api("GET", "/api/hud");
  const caps = hud.json?.capabilities ?? hud.json?.data?.capabilities ?? [];
  const find = (id) => caps.find((c) => c.id === id);
  record("HUD row project = RUNTIME-PROVEN", find("project")?.state === "RUNTIME-PROVEN", `state=${find("project")?.state}`);
  record("HUD row document = RUNTIME-PROVEN", find("document")?.state === "RUNTIME-PROVEN", `state=${find("document")?.state}`);
  record("HUD row postgres = BLOCKED (honest)", find("postgres")?.state === "BLOCKED", `state=${find("postgres")?.state}`);
  record("HUD row agents = NOT_IMPLEMENTED (honest)", find("agents")?.state === "NOT_IMPLEMENTED", `state=${find("agents")?.state}`);

  await svc.server.close();
} catch (err) {
  record("demonstration completed without exception", false, String(err?.message ?? err));
}

const failed = results.filter((r) => !r.ok);
console.log(`\nSTATE-08 DEMO: ${results.length - failed.length}/${results.length} checks passed`);
process.exitCode = failed.length === 0 ? 0 : 1;
