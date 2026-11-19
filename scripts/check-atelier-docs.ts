/**
 * specs/069 T029 — PREUVE LIVE US3 : arborescence docs FR-003 complète.
 *
 * Contre le serveur réel (:3777), Neon et Ollama :
 *
 *   provision → login → POST /projects
 *   → steps specify + plan + tasks (docs de step)
 *   → regen à la demande des docs FR-003 restants :
 *       docs/spec.md, docs/devis.md, docs/mcd-mld.md,
 *       docs/schema-sql.md, docs/mentions-legales.md, README.md
 *   → PUT docs/cdc.md (édition humaine)
 *   → regen docs/planning.md (un AUTRE doc)
 *   → vérif : l'édition du cdc est préservée (version + corps)
 *   → garde anti-secret : PUT avec `sk-…` → 422, rien persisté
 *   → isolation : tenant voisin → 404 sur un doc régénéré
 *
 * Attendu FR-003 : CDC, planning, devis, mentions légales, MCD/MLD,
 * schéma SQL, architecture, spec, README — tous présents et éditables.
 *
 * Usage : npx tsx scripts/check-atelier-docs.ts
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

/** Docs FR-003 + leur étape/provenance attendue. */
const EXPECTED_DOCS: Array<{ path: string; stage: string; kind: "llm" | "template" }> = [
  { path: "docs/cdc.md", stage: "specify", kind: "llm" },
  { path: "docs/spec.md", stage: "specify", kind: "llm" },
  { path: "docs/planning.md", stage: "plan", kind: "llm" },
  { path: "docs/architecture.md", stage: "plan", kind: "llm" },
  { path: "docs/devis.md", stage: "plan", kind: "llm" },
  { path: "docs/tasks.md", stage: "tasks", kind: "llm" },
  { path: "docs/mcd-mld.md", stage: "generate", kind: "llm" },
  { path: "docs/schema-sql.md", stage: "generate", kind: "llm" },
  { path: "docs/mentions-legales.md", stage: "deliver", kind: "template" },
  { path: "README.md", stage: "deliver", kind: "llm" },
];

interface DocMeta { path: string; version: number; generatedBy: string; provenance: Record<string, unknown>; body?: string }

async function getDoc(projectId: string, path: string, cookie: string) {
  const res = await api(`/api/atelier/projects/${projectId}/docs/${path}`, {}, cookie);
  const doc = (res.body as { data?: { doc?: DocMeta } })?.data?.doc;
  return { status: res.status, doc };
}

async function regen(projectId: string, path: string, cookie: string) {
  return api(`/api/atelier/projects/${projectId}/docs/${path}/regen`, { method: "POST", body: "{}" }, cookie);
}

async function runStep(projectId: string, key: string, cookie: string) {
  const res = await api(`/api/atelier/projects/${projectId}/steps/${key}/run`, { method: "POST", body: "{}" }, cookie);
  const step = (res.body as { data?: { step?: { state?: string } } })?.data?.step;
  return { status: res.status, state: step?.state };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `atelier-docs-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-docs-${stamp}`,
    label: "Check 069 docs", scopes: SCOPES,
  });
  const cookie = await login(email);
  console.log(`[CHECK] user=${email}`);

  const created = await api("/api/atelier/projects", {
    method: "POST",
    body: JSON.stringify({ name: `Docs ${stamp}`, brief: BRIEF }),
  }, cookie);
  const projectId = (created.body as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
  check("POST /projects → 200", created.status === 200 && !!projectId, `status=${created.status}`);

  // ── 1. Étapes documentaires (specify, plan, tasks) ───────────────────
  for (const key of ["specify", "plan", "tasks"]) {
    const r = await runStep(projectId, key, cookie);
    check(`step ${key} → done`, r.status === 200 && r.state === "done", `status=${r.status} state=${r.state}`);
  }

  // ── 2. Docs FR-003 restants : regen à la demande ─────────────────────
  const REGEN_PATHS = EXPECTED_DOCS.map((d) => d.path).filter(
    (p) => !["docs/cdc.md", "docs/planning.md", "docs/architecture.md", "docs/tasks.md"].includes(p),
  );
  for (const path of REGEN_PATHS) {
    const r = await regen(projectId, path, cookie);
    const doc = (r.body as { data?: { doc?: DocMeta } })?.data?.doc;
    check(`regen ${path} → 200`, r.status === 200 && !!doc, `status=${r.status}`);
  }

  // ── 3. Arborescence FR-003 complète et honnête ───────────────────────
  for (const exp of EXPECTED_DOCS) {
    const { status, doc } = await getDoc(projectId, exp.path, cookie);
    check(`${exp.path} présent`, status === 200 && !!doc?.body && doc.body.length > 200, `status=${status} len=${doc?.body?.length ?? 0}`);
    const prov = doc?.provenance ?? {};
    check(`${exp.path} provenance.stage='${exp.stage}'`, prov.stage === exp.stage, `stage=${prov.stage}`);
    check(`${exp.path} generated_by cohérent`, exp.kind === "template" ? doc?.generatedBy === "template" : doc?.generatedBy === "llm:converse", `by=${doc?.generatedBy}`);
    if (exp.path === "docs/mcd-mld.md") {
      check("mcd-mld contient un erDiagram Mermaid", /erDiagram/.test(doc?.body ?? ""), "");
    }
    if (exp.path === "docs/schema-sql.md") {
      check("schema-sql contient du DDL", /```sql/.test(doc?.body ?? "") && /CREATE TABLE/i.test(doc?.body ?? ""), "");
    }
    if (exp.path === "docs/mentions-legales.md") {
      check("mentions-legales = template (champs à compléter)", /\[.*\]/.test(doc?.body ?? ""), "");
    }
  }

  // ── 4. Édition préservée après regen d'un AUTRE doc ──────────────────
  const cdcBefore = await getDoc(projectId, "docs/cdc.md", cookie);
  const cdcV = cdcBefore.doc?.version ?? 0;
  const note = `\n\n> Note de cadrage ${stamp}.`;
  const put = await api(`/api/atelier/projects/${projectId}/docs/docs/cdc.md`, {
    method: "PUT",
    body: JSON.stringify({ body: `${cdcBefore.doc?.body ?? ""}${note}` }),
  }, cookie);
  check("PUT cdc → version++", put.status === 200, `status=${put.status}`);

  const regenPlan = await regen(projectId, "docs/planning.md", cookie);
  check("regen planning → 200", regenPlan.status === 200, `status=${regenPlan.status}`);

  const cdcAfter = await getDoc(projectId, "docs/cdc.md", cookie);
  check("édition cdc préservée (version+1, note intacte)",
    cdcAfter.doc?.version === cdcV + 1 && (cdcAfter.doc?.body ?? "").includes(`Note de cadrage ${stamp}`),
    `v=${cdcAfter.doc?.version}`);
  check("cdc generated_by='user' après édition", cdcAfter.doc?.generatedBy === "user", `by=${cdcAfter.doc?.generatedBy}`);

  // ── 5. Garde anti-secret à l'écriture (T028) ─────────────────────────
  const evil = await api(`/api/atelier/projects/${projectId}/docs/docs/cdc.md`, {
    method: "PUT",
    body: JSON.stringify({ body: `body ${"x".repeat(50)}\nOPENAI_KEY=sk-abc123def456ghi789jkl` }),
  }, cookie);
  check("PUT avec sk-* → 422", evil.status === 422, `status=${evil.status}`);
  const cdcPost = await getDoc(projectId, "docs/cdc.md", cookie);
  check("rien persisté après refus secret", !(cdcPost.doc?.body ?? "").includes("sk-abc123"), "");

  // ── 6. Isolation : tenant voisin → 404 ───────────────────────────────
  const otherEmail = `atelier-docs-b-${stamp}@kelyos.test`;
  await provisionRealUser({
    email: otherEmail, password: PASSWORD, tenantSlug: `atelier-docs-b-${stamp}`,
    label: "Check 069 voisin", scopes: SCOPES,
  });
  const cookie2 = await login(otherEmail);
  const cross = await getDoc(projectId, "docs/spec.md", cookie2);
  check("isolation : GET doc → 404", cross.status === 404, `status=${cross.status}`);
  const crossRegen = await regen(projectId, "docs/devis.md", cookie2);
  check("isolation : POST regen → 404", crossRegen.status === 404, `status=${crossRegen.status}`);

  console.log(`\n[CHECK] ${pass} PASS, ${fail} FAIL — ${BASE}`);
  if (failures.length) console.log("FAILURES:", failures.join(" | "));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error("[CHECK] erreur fatale:", e); process.exit(1); });
