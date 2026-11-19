/**
 * specs/069 T018 — PREUVE LIVE SC-001 : brief → CDC éditable.
 *
 * Séquence canonique (quickstart V1) contre le serveur réel (:3777),
 * Neon réel et Ollama réel :
 *
 *   provision → login → POST /api/atelier/projects {name, brief}
 *   → POST …/steps/specify/run        (génération LLM `converse`)
 *   → GET  …/docs/docs/cdc.md         (CDC complet, generated_by, provenance)
 *   → PUT  …/docs/docs/cdc.md         (édition humaine → version++)
 *   → GET  …/docs/docs/cdc.md         (édition persistée)
 *   + isolation : un second tenant reçoit 404 sur le projet et le doc.
 *
 * Critères SC-001 mesurés et affichés : CDC Markdown complet (sections
 * vision/périmètre/fonctionnalités/critères), couleurs+style du brief
 * reflétés, `generated_by='llm:converse'`, provenance {model, stage, at},
 * durée < 5 min, édition préservée.
 *
 * Usage : npx tsx scripts/check-atelier-cdc.ts
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser } from "../src/lib/kernel/identities";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write"];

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
  idea: "Site vitrine pour un salon de coiffure en centre-ville, avec présentation des prestations et prise de rendez-vous en ligne.",
  domain: "Coiffure",
  style: "Épuré et chaleureux",
  colors: "Noir profond, or, blanc cassé",
  goal: "Convertir les visiteurs en rendez-vous confirmés en moins de trois clics.",
  constraints: "Mobile-first, pas de compte client, pas de paiement en ligne.",
};

async function main() {
  const stamp = Date.now().toString(36);
  const email = `atelier-${stamp}@kelyos.test`;
  const user = await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-${stamp}`,
    label: "Check 069", scopes: SCOPES,
  });
  console.log(`[CHECK] user=${email} principal=${user.principalId.slice(0, 8)}`);
  const cookie = await login(email);

  // ── 1. Création du projet ────────────────────────────────────────────
  const t0 = Date.now();
  const created = await api("/api/atelier/projects", {
    method: "POST",
    body: JSON.stringify({ name: `Site vitrine Coiffure ${stamp}`, brief: BRIEF }),
  }, cookie);
  const project = (created.body as { data?: { project?: { id?: string; stage?: string } } })?.data?.project;
  check("POST /projects → 200 + projet", created.status === 200 && !!project?.id, `status=${created.status} id=${project?.id?.slice(0, 8)}`);
  check("stage initial = 'brief'", project?.stage === "brief", `stage=${project?.stage}`);
  const projectId = project?.id ?? "";

  // ── 2. Lancement de l'étape specify (LLM converse) ───────────────────
  const run = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, {
    method: "POST", body: "{}",
  }, cookie);
  const step = (run.body as { data?: { step?: { state?: string; artifactRef?: string | null } } })?.data?.step;
  const elapsed = Date.now() - t0;
  check("POST steps/specify/run → done", run.status === 200 && step?.state === "done", `status=${run.status} state=${step?.state} artifact=${step?.artifactRef}`);
  check("SC-001 : CDC produit en < 5 min", elapsed < 300_000, `${(elapsed / 1000).toFixed(1)}s`);

  // ── 3. Lecture du CDC ────────────────────────────────────────────────
  const docRes = await api(`/api/atelier/projects/${projectId}/docs/docs/cdc.md`, {}, cookie);
  const doc = (docRes.body as { data?: { doc?: Record<string, unknown> } })?.data?.doc;
  const body = typeof doc?.body === "string" ? doc.body : "";
  check("GET docs/docs/cdc.md → 200", docRes.status === 200 && !!doc, `status=${docRes.status}`);
  check("CDC : titre Markdown + sections clés", /^#\s+\S/m.test(body) && /##\s/.test(body), `${body.length} chars`);
  check("CDC : sections attendues présentes", ["Vision", "Périmètre", "Fonctionnalités"].every((s) => body.includes(s)), "");
  check("CDC : couleurs/style du brief reflétés", /or|noir|blanc/i.test(body) && /Épuré|chaleureux/i.test(body), "");
  check("CDC : critères d'acceptation", /critères d'acceptation/i.test(body), "");
  check("generated_by = 'llm:converse'", doc?.generatedBy === "llm:converse", `got=${doc?.generatedBy}`);
  const prov = doc?.provenance as Record<string, unknown> | undefined;
  check("provenance {model, stage, at}", !!prov && typeof prov.model === "string" && prov.stage === "specify" && typeof prov.at === "string", JSON.stringify(prov ?? {}));

  // ── 4 et version initiale ────────────────────────────────────────────
  const v1 = typeof doc?.version === "number" ? doc.version : 0;

  // ── 5. Édition humaine → version++ ───────────────────────────────────
  const edited = `\n\n> Note de cadrage ajoutée le ${new Date().toISOString().slice(0, 10)}.`;
  const put = await api(`/api/atelier/projects/${projectId}/docs/docs/cdc.md`, {
    method: "PUT",
    body: JSON.stringify({ body: body + edited }),
  }, cookie);
  const putDoc = (put.body as { data?: { doc?: Record<string, unknown> } })?.data?.doc;
  check("PUT doc → 200 + version++", put.status === 200 && (putDoc?.version as number) === v1 + 1, `status=${put.status} v=${putDoc?.version}`);
  check("édition → generated_by='user'", putDoc?.generatedBy === "user", `got=${putDoc?.generatedBy}`);

  // ── 6. Isolation : second tenant → 404 partout ───────────────────────
  const other = await provisionRealUser({
    email: `atelier-b-${stamp}@kelyos.test`, password: PASSWORD, tenantSlug: `atelier-b-${stamp}`,
    label: "Check 069 voisin", scopes: SCOPES,
  });
  void other;
  const cookie2 = await login(`atelier-b-${stamp}@kelyos.test`);
  const cross1 = await api(`/api/atelier/projects/${projectId}`, {}, cookie2);
  const cross2 = await api(`/api/atelier/projects/${projectId}/docs/docs/cdc.md`, {}, cookie2);
  const cross3 = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, { method: "POST", body: "{}" }, cookie2);
  check("isolation : GET projet → 404", cross1.status === 404, `status=${cross1.status}`);
  check("isolation : GET doc → 404", cross2.status === 404, `status=${cross2.status}`);
  check("isolation : POST run → 404", cross3.status === 404, `status=${cross3.status}`);

  // ── 7. Double run specify → 409 (done = terminal) ────────────────────
  const rerun = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, { method: "POST", body: "{}" }, cookie);
  check("re-run specify → 409 (done terminal)", rerun.status === 409, `status=${rerun.status}`);

  console.log(`\n[CHECK] ${pass} PASS, ${fail} FAIL — ${BASE}`);
  if (failures.length) console.log("FAILURES:", failures.join(" | "));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error("[CHECK] erreur fatale:", e); process.exit(1); });
