/**
 * specs/069 T024 — PREUVE LIVE SC-002 : pipeline temps réel + reprise
 * après restart RÉEL du serveur.
 *
 * La preuve est volontairement en DEUX PHRESES autour d'un restart :
 *
 *   PHASE A — `npx tsx scripts/check-atelier-pipeline.ts`
 *     provision → login → projet → specify (done, docs/cdc.md produit)
 *     → POST plan/run SANS attendre → polling GET détail jusqu'à
 *       `plan.state === 'running'` → écrit l'état dans un fichier tmp
 *       et SORT pendant que le serveur génère encore.
 *
 *   ── restart réel du serveur Next (kill + relance) ──
 *     instrumentation.ts → reconcileOnBoot() marque `running` →
 *     `blocked` + `stale_step_at_restart`. Jamais de rejeu automatique.
 *
 *   PHASE B — `npx tsx scripts/check-atelier-pipeline.ts --after`
 *     relit l'état → vérifie : plan `blocked`/`stale_step_at_restart`,
 *     docs/cdc.md intact (version conservée), compteurs exacts
 *     (1/6 étapes, 1 doc), GET …/steps (T021) → 6 étapes.
 *     Puis reprise GOUVERNÉE : POST plan/run → done → planning +
 *     architecture produits → compteurs 2/6, 3 docs.
 *     Puis POST tasks/run → done → docs/tasks.md → 3/6, 4 docs.
 *     Isolation : second tenant → 404 sur …/steps.
 *
 * Critères SC-002 mesurés : étape courante visible, survie au restart,
 * doc produite avant crash intacte, compteurs exacts, reprise = acte
 * humain explicite (jamais automatique).
 *
 * Usage :
 *   npx tsx scripts/check-atelier-pipeline.ts          # phase A
 *   <restart serveur>                                # entre les deux
 *   npx tsx scripts/check-atelier-pipeline.ts --after # phase B
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provisionRealUser } from "../src/lib/kernel/identities";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write"];
const STATE_FILE = join(tmpdir(), "atelier-pipeline-state.json");
const AFTER = process.argv.includes("--after");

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

interface StepLite { key: string; state: string; blockedReason: string | null; artifactRef: string | null }
interface Detail {
  project: { id: string; stage: string; name: string };
  steps: StepLite[];
  docs: Array<{ path: string; version: number; generatedBy: string }>;
  files: unknown[];
}

async function getDetail(projectId: string, cookie: string): Promise<Detail | null> {
  const res = await api(`/api/atelier/projects/${projectId}`, {}, cookie);
  if (res.status !== 200) return null;
  return (res.body as { data?: Detail })?.data ?? null;
}

async function waitForServer(cookie?: string): Promise<boolean> {
  // Après un restart, le serveur doit répondre ; on sonde la route la
  // moins chère qui exige la session (login public serait aussi valide,
  // mais un 401/200 prouve que Next + Neon répondent).
  for (let i = 0; i < 90; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      if (res.status > 0) return true;
    } catch { /* pas encore up */ }
    void cookie;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

async function phaseA() {
  const stamp = Date.now().toString(36);
  const email = `atelier-pipe-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-pipe-${stamp}`,
    label: "Check 069 pipeline", scopes: SCOPES,
  });
  const cookie = await login(email);

  const created = await api("/api/atelier/projects", {
    method: "POST",
    body: JSON.stringify({ name: `Pipeline ${stamp}`, brief: BRIEF }),
  }, cookie);
  const project = (created.body as { data?: { project?: { id?: string } } })?.data?.project;
  check("POST /projects → 200", created.status === 200 && !!project?.id, `status=${created.status}`);
  const projectId = project?.id ?? "";

  // specify d'abord : la « doc produite avant crash » du critère SC-002.
  const spec = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, { method: "POST", body: "{}" }, cookie);
  const specStep = (spec.body as { data?: { step?: { state?: string } } })?.data?.step;
  check("specify → done (doc d'avant crash)", spec.status === 200 && specStep?.state === "done", `state=${specStep?.state}`);

  // plan : on NE vérifie PAS la réponse — on veut le tuer en plein running.
  const planPromise = api(`/api/atelier/projects/${projectId}/steps/plan/run`, { method: "POST", body: "{}" }, cookie);
  void planPromise.catch(() => undefined);

  // Polling jusqu'à observer `running` — ou que le run ait déjà fini
  // (le LLM plan = 2 appels parallèles, ~30-60 s : la fenêtre est large).
  let observed = "";
  for (let i = 0; i < 60; i += 1) {
    const d = await getDetail(projectId, cookie);
    const st = d?.steps.find((s) => s.key === "plan")?.state ?? "";
    if (st === "running") { observed = st; break; }
    if (st === "done" || st === "failed") { observed = st; break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  check("plan observé `running` avant restart", observed === "running", `observé=${observed || "aucun"}`);
  if (observed !== "running") {
    console.log("[CHECK] plan n'a pas été vu running — abandon phase A");
    process.exit(1);
  }

  writeFileSync(STATE_FILE, JSON.stringify({ base: BASE, projectId, cookie, email, name: `Pipeline ${stamp}` }));
  console.log(`[CHECK] ÉTAT GELÉ → ${STATE_FILE}`);
  console.log("[CHECK] >>> RESTARTER LE SERVEUR MAINTENANT, puis relancer avec --after <<<");
  process.exit(0);
}

async function phaseB() {
  if (!existsSync(STATE_FILE)) {
    console.error("[CHECK] pas d'état phase A — lancer d'abord sans --after");
    process.exit(1);
  }
  const st = JSON.parse(readFileSync(STATE_FILE, "utf8")) as { projectId: string; cookie: string; email: string };
  const { projectId, cookie } = st;

  console.log("[CHECK] attente du serveur post-restart…");
  check("serveur de nouveau joignable", await waitForServer(), "");

  // Laisse le temps à instrumentation.reconcileOnBoot d'avoir tourné.
  await new Promise((r) => setTimeout(r, 3000));

  // ── 1. GET …/steps (T021) : les 6 étapes, plan bloquée honnêtement ──
  const stepsRes = await api(`/api/atelier/projects/${projectId}/steps`, {}, cookie);
  const stepsBody = (stepsRes.body as { data?: { steps?: StepLite[] } })?.data?.steps ?? [];
  check("GET …/steps → 200 + 6 étapes", stepsRes.status === 200 && stepsBody.length === 6, `status=${stepsRes.status} n=${stepsBody.length}`);

  const planStep = stepsBody.find((s) => s.key === "plan");
  check("plan = blocked après restart", planStep?.state === "blocked", `state=${planStep?.state}`);
  check("plan blocked_reason = stale_step_at_restart", planStep?.blockedReason === "stale_step_at_restart", `reason=${planStep?.blockedReason}`);
  const specifyStep = stepsBody.find((s) => s.key === "specify");
  check("specify reste done (jamais réécrit)", specifyStep?.state === "done", `state=${specifyStep?.state}`);

  // ── 2. Doc produite avant crash : intacte, jamais régénérée ─────────
  const d1 = await getDetail(projectId, cookie);
  const cdc = d1?.docs.find((doc) => doc.path === "docs/cdc.md");
  check("docs/cdc.md intact après restart", !!cdc && cdc.generatedBy === "llm:converse" && cdc.version >= 1, `v=${cdc?.version} by=${cdc?.generatedBy}`);
  const doneCount = d1?.steps.filter((s) => s.state === "done").length ?? 0;
  const totalSteps = d1?.steps.length ?? 0;
  check("compteurs exacts : 1/6 étapes done", doneCount === 1 && totalSteps === 6, `${doneCount}/${totalSteps}`);
  check("compteurs exacts : 1 doc (cdc seul)", d1?.docs.length === 1, `docs=${d1?.docs.length}`);

  // ── 3. Reprise GOUVERNÉE : plan re-joué explicitement → done ────────
  const planRun = await api(`/api/atelier/projects/${projectId}/steps/plan/run`, { method: "POST", body: "{}" }, cookie);
  const planRunStep = (planRun.body as { data?: { step?: { state?: string } } })?.data?.step;
  check("reprise plan → done", planRun.status === 200 && planRunStep?.state === "done", `status=${planRun.status} state=${planRunStep?.state}`);

  const d2 = await getDetail(projectId, cookie);
  const paths2 = (d2?.docs ?? []).map((doc) => doc.path).sort();
  check("plan → planning.md + architecture.md", paths2.includes("docs/planning.md") && paths2.includes("docs/architecture.md"), paths2.join(","));
  check("compteurs : 2/6 étapes, 3 docs", (d2?.steps.filter((s) => s.state === "done").length ?? 0) === 2 && d2?.docs.length === 3, `steps=${d2?.steps.filter((s) => s.state === "done").length} docs=${d2?.docs.length}`);
  check("artifact_ref plan = les 2 docs", d2?.steps.find((s) => s.key === "plan")?.artifactRef === "docs/planning.md,docs/architecture.md", d2?.steps.find((s) => s.key === "plan")?.artifactRef ?? "");

  // ── 4. tasks → done, docs/tasks.md ──────────────────────────────────
  const tasksRun = await api(`/api/atelier/projects/${projectId}/steps/tasks/run`, { method: "POST", body: "{}" }, cookie);
  const tasksStep = (tasksRun.body as { data?: { step?: { state?: string } } })?.data?.step;
  check("tasks → done", tasksRun.status === 200 && tasksStep?.state === "done", `status=${tasksRun.status}`);
  const d3 = await getDetail(projectId, cookie);
  check("docs/tasks.md produit", (d3?.docs ?? []).some((doc) => doc.path === "docs/tasks.md"), "");
  check("compteurs finaux : 3/6 étapes, 4 docs", (d3?.steps.filter((s) => s.state === "done").length ?? 0) === 3 && d3?.docs.length === 4, `steps=${d3?.steps.filter((s) => s.state === "done").length} docs=${d3?.docs.length}`);
  check("stage projet = 'generate'", d3?.project.stage === "generate", `stage=${d3?.project.stage}`);

  // ── 5. Isolation : second tenant → 404 sur …/steps ──────────────────
  const stamp = Date.now().toString(36);
  const otherEmail = `atelier-pipe-b-${stamp}@kelyos.test`;
  await provisionRealUser({
    email: otherEmail, password: PASSWORD, tenantSlug: `atelier-pipe-b-${stamp}`,
    label: "Check 069 voisin", scopes: SCOPES,
  });
  const cookie2 = await login(otherEmail);
  const cross = await api(`/api/atelier/projects/${projectId}/steps`, {}, cookie2);
  check("isolation : GET …/steps → 404", cross.status === 404, `status=${cross.status}`);

  rmSync(STATE_FILE, { force: true });
  console.log(`\n[CHECK] ${pass} PASS, ${fail} FAIL — ${BASE}`);
  if (failures.length) console.log("FAILURES:", failures.join(" | "));
  process.exit(fail ? 1 : 0);
}

async function main() {
  if (AFTER) await phaseB();
  else await phaseA();
}

main().catch((e) => { console.error("[CHECK] erreur fatale:", e); process.exit(1); });
