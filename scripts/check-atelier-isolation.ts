/**
 * specs/069 T051 — PREUVE LIVE SC-006 : isolation croisée tenant/principal.
 *
 * Deux tenants RÉELS provisionnés. Le tenant A produit un projet complet
 * (specify → CDC réel). Le tenant B tente TOUTES les surfaces du projet
 * de A — chacune doit répondre 404 (jamais 403 : l'existence ne fuite
 * pas), et les artefacts de A doivent rester intacts.
 *
 * Surfaces couvertes :
 *   GET /projects/[id] · GET /steps · GET /docs/[...path] ·
 *   PUT /docs/[...path] · POST /docs/[...path]/regen ·
 *   GET /files/[...path] · GET /pdf · GET /deliver ·
 *   GET /deliver/zip · POST /deliver · POST /deliver/apply ·
 *   POST /api/atelier/voice {atelier.status} · POST /api/atelier/voice/apply
 *
 * Puis : le tenant A relit son CDC — version et corps INCHANGÉS
 * (aucune écriture croisée n'a abouti).
 *
 * Usage : npx tsx scripts/check-atelier-isolation.ts
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser } from "../src/lib/kernel/identities";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write", "mission:read", "mission:write", "tool:execute"];

let pass = 0;
let fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, measured = "") {
  if (cond) { pass += 1; console.log(`PASS ${name} ${measured}`); }
  else { fail += 1; failures.push(name); console.log(`FAIL ${name} ${measured}`); }
}

async function api(path: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, body };
}

async function login(email: string): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const token = (res.headers.get("set-cookie") ?? "").match(/kelyos_session=([^;]+)/)?.[1] ?? "";
  if (!token) throw new Error(`login impossible (status ${res.status})`);
  return token;
}

const BRIEF = {
  idea: "Site vitrine pour un salon de coiffure en centre-ville, avec prise de rendez-vous en ligne.",
  domain: "Coiffure",
  style: "Épuré",
  colors: "Noir, or",
  goal: "Convertir les visiteurs en rendez-vous.",
  constraints: "Mobile-first.",
};

async function main() {
  const stamp = Date.now().toString(36);
  const emailA = `iso-a-${stamp}@kelyos.test`;
  const emailB = `iso-b-${stamp}@kelyos.test`;
  await provisionRealUser({ email: emailA, password: PASSWORD, tenantSlug: `iso-a-${stamp}`, label: "Iso A", scopes: SCOPES });
  await provisionRealUser({ email: emailB, password: PASSWORD, tenantSlug: `iso-b-${stamp}`, label: "Iso B", scopes: SCOPES });
  const cookieA = await login(emailA);
  const cookieB = await login(emailB);
  console.log(`[CHECK] tenants A=${emailA} B=${emailB}`);

  // A produit un projet + CDC réel.
  const created = await api("/api/atelier/projects", {
    method: "POST", body: JSON.stringify({ name: `Iso ${stamp}`, brief: BRIEF }),
  }, cookieA);
  const projectId = (created.body as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
  check("A : POST /projects → 200", created.status === 200 && !!projectId, `status=${created.status}`);
  const spec = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, { method: "POST", body: "{}" }, cookieA);
  check("A : specify → done", (spec.body as { data?: { step?: { state?: string } } })?.data?.step?.state === "done", "");

  // CDC avant : version + corps de référence pour le test d'intégrité.
  const docBefore = await api(`/api/atelier/projects/${projectId}/docs/${encodeURIComponent("docs/cdc.md")}`, {}, cookieA);
  const cdc = (docBefore.body as { data?: { doc?: { version?: number; body?: string } } })?.data?.doc;
  check("A : CDC lisible (référence)", !!cdc?.body && (cdc.body.length ?? 0) > 100, `v${cdc?.version} ${cdc?.body?.length}c`);

  // ── B tente TOUTES les surfaces de A → 404 partout ────────────────────
  const surfaces: Array<[string, string, RequestInit?]> = [
    ["GET projet", `/api/atelier/projects/${projectId}`, {}],
    ["GET steps", `/api/atelier/projects/${projectId}/steps`, {}],
    ["GET doc", `/api/atelier/projects/${projectId}/docs/${encodeURIComponent("docs/cdc.md")}`, {}],
    ["PUT doc", `/api/atelier/projects/${projectId}/docs/${encodeURIComponent("docs/cdc.md")}`, { method: "PUT", body: JSON.stringify({ body: "# pirate" }) }],
    ["POST regen", `/api/atelier/projects/${projectId}/docs/${encodeURIComponent("docs/cdc.md")}/regen`, { method: "POST", body: "{}" }],
    ["GET file", `/api/atelier/projects/${projectId}/files/${encodeURIComponent("package.json")}`, {}],
    ["GET pdf", `/api/atelier/projects/${projectId}/pdf?path=${encodeURIComponent("docs/cdc.md")}`, {}],
    ["GET deliver", `/api/atelier/projects/${projectId}/deliver`, {}],
    ["GET deliver/zip", `/api/atelier/projects/${projectId}/deliver/zip`, {}],
    ["POST deliver", `/api/atelier/projects/${projectId}/deliver`, { method: "POST", body: JSON.stringify({ repo: "iso-test" }) }],
    ["POST deliver/apply", `/api/atelier/projects/${projectId}/deliver/apply`, { method: "POST", body: JSON.stringify({ repo: "iso-test" }) }],
    ["POST step run", `/api/atelier/projects/${projectId}/steps/plan/run`, { method: "POST", body: "{}" }],
    ["POST voice status", `/api/atelier/voice`, { method: "POST", body: JSON.stringify({ intent: "atelier.status", params: { project: projectId } }) }],
    ["POST voice apply", `/api/atelier/voice/apply`, { method: "POST", body: JSON.stringify({ missionId: "00000000-0000-4000-8000-000000000001", approvalId: "00000000-0000-4000-8000-000000000002", intent: "atelier.step.run", params: { project: projectId, step: "plan" } }) }],
  ];
  for (const [label, path, opts] of surfaces) {
    const r = await api(path, opts, cookieB);
    check(`B → ${label} : 404`, r.status === 404, `status=${r.status}`);
  }

  // B ne voit pas le projet dans SA liste (pas de fuite d'existence).
  const listB = await api("/api/atelier/projects", {}, cookieB);
  const namesB = JSON.stringify(listB.body);
  check("B : liste sans le projet de A", !namesB.includes(projectId), `projects=${(listB.body as { data?: { projects?: unknown[] } })?.data?.projects?.length ?? "?"}`);

  // ── Intégrité : le CDC de A est INCHANGÉ après les tentatives B ──────
  const docAfter = await api(`/api/atelier/projects/${projectId}/docs/${encodeURIComponent("docs/cdc.md")}`, {}, cookieA);
  const cdcAfter = (docAfter.body as { data?: { doc?: { version?: number; body?: string } } })?.data?.doc;
  check("A : CDC inchangé (version + corps)", cdcAfter?.version === cdc?.version && cdcAfter?.body === cdc?.body, `v${cdcAfter?.version}`);

  // B peut créer SON propre projet (l'isolation ne casse pas le légitime).
  const ownB = await api("/api/atelier/projects", {
    method: "POST", body: JSON.stringify({ name: `IsoB ${stamp}`, brief: BRIEF }),
  }, cookieB);
  check("B : son propre projet → 200", ownB.status === 200, `status=${ownB.status}`);

  console.log(`\n=== SC-006 Isolation : ${pass} PASS / ${fail} FAIL ===`);
  if (failures.length) console.log("Échecs :", failures.join(" | "));
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error("[CHECK] erreur fatale :", e); process.exit(1); });
