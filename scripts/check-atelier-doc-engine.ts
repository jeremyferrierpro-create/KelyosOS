/**
 * Sonde specs/079 — moteur documentaire multi-passes.
 *
 * Mode par défaut (rapide, sans LLM) :
 *   - plan CDC déclaratif : 15 sections, bornes, clés uniques ;
 *   - budgets : tous bornés, sectionBudget plafonné ;
 *   - catalogue skills : zod valide, bloc prompt borné ;
 *   - planForDoc : CDC → plan, autres docs → null ;
 *   - .engine/ : isEngineDocPath + exclusion deliver/getProjectDetail.
 *
 * Mode `--live` (LLM requis, LONG : 15 sections + relecture) :
 *   crée un projet jetable, lance l'étape `specify` via l'API, puis
 *   vérifie docs/cdc.md (generatedBy=llm:doc-engine, ≥10 sections en
 *   provenance), les artefacts docs/.engine/* et le rapport verify
 *   listant les 10 canoniques + relectures.
 *
 * Usage : npx tsx scripts/check-atelier-doc-engine.ts [--live]
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { planForDoc, CDC_PLAN, sectionPath, isEngineDocPath, MAX_SECTIONS } from "../src/lib/atelier/doc-sections";
import { DOC_BUDGETS, budgetFor, sectionBudget } from "../src/lib/atelier/doc-budget";
import { DOC_SKILLS, skillsForDoc, skillsPromptBlock } from "../src/lib/atelier/skills-catalog";
import { CANONICAL_DOCS, REGENERABLE_DOCS } from "../src/lib/atelier/docs";
import { MAX_DOC_CHARS } from "../src/lib/atelier/errors";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

function pureChecks() {
  // Plan déclaratif
  const plan = planForDoc("docs/cdc.md");
  check("planForDoc(cdc) → plan", plan === CDC_PLAN);
  check("CDC : 10-24 sections", CDC_PLAN.skeleton.length >= 10 && CDC_PLAN.skeleton.length <= MAX_SECTIONS, `${CDC_PLAN.skeleton.length} sections`);
  check("clés uniques + bornes min≤max", new Set(CDC_PLAN.skeleton.map((s) => s.key)).size === CDC_PLAN.skeleton.length
    && CDC_PLAN.skeleton.every((s) => s.minChars <= s.maxChars && s.maxChars <= MAX_DOC_CHARS));
  check("planForDoc(autres) → null", planForDoc("docs/planning.md") === null && planForDoc("docs/spec.md") === null);
  check("sectionPath .engine", sectionPath("docs/cdc.md", "vision") === "docs/.engine/cdc/sec-vision.md");
  check("isEngineDocPath", isEngineDocPath("docs/.engine/cdc/sec-vision.md") && !isEngineDocPath("docs/cdc.md"));

  // Budgets
  const kinds = Object.keys(DOC_BUDGETS);
  check("5 familles de budget", kinds.length === 5, kinds.join(","));
  check("budgets bornés", Object.values(DOC_BUDGETS).every((b) => b.maxChars <= MAX_DOC_CHARS && b.timeoutMs <= 240_000 && b.numPredict > 0));
  check("sectionBudget plafonné", sectionBudget(999_999).maxChars === MAX_DOC_CHARS && sectionBudget(2_000).maxChars === 2_000);
  check("CDC : appels prevus ≤ maxCalls", CDC_PLAN.skeleton.length + 1 <= budgetFor("cdc-section").maxCalls);

  // Skills
  check("≥4 skills zod-validés", DOC_SKILLS.length >= 4);
  check("skillsForDoc(cdc) inclut gabarit.cdc", skillsForDoc("docs/cdc.md").some((s) => s.id === "gabarit.cdc"));
  const block = skillsPromptBlock("docs/cdc.md");
  check("skillsPromptBlock borné", block.length <= 4_100 && block.startsWith("<skills>"));

  // Canoniques
  check("CANONICAL_DOCS = 11", CANONICAL_DOCS.length === 11, CANONICAL_DOCS.join(","));
  check("REGENERABLE_DOCS couvre les 11", Object.keys(REGENERABLE_DOCS).length === 11);
}

async function liveChecks() {
  const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
  const { provisionRealUser, DEFAULT_REAL_USER_SCOPES } = await import("../src/lib/kernel/identities");
  const stamp = Date.now().toString(36);
  const email = `doceng-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `de-${stamp}`, label: "doc-engine",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "atelier:read", "atelier:write", "project:read", "project:write"],
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  check("login live", login.status === 200 && cookie.includes("kelyos_session"));

  const BRIEF = {
    idea: "Application de gestion de réservations pour une salle de sport associative — créneaux, abonnés, encaissements.",
    domain: "sport",
    style: "sobre et professionnel",
    colors: "bleu marine et blanc",
    goal: "Permettre aux adhérents de réserver leurs créneaux en ligne et à l'équipe de gérer le planning.",
  };
  const create = await fetch(`${BASE}/api/atelier/projects`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ name: `DocEngine-${stamp}`, brief: BRIEF }),
  });
  const proj = await create.json().catch(() => null);
  check("projet créé", create.status === 200 || create.status === 201, `HTTP ${create.status}`);
  if (!proj?.data?.project?.id) return;
  const pid = proj.data.project.id;

  console.log("… specify en cours (15 sections LLM + relecture — peut prendre plusieurs minutes)");
  const run = await fetch(`${BASE}/api/atelier/projects/${pid}/steps/specify/run`, {
    method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}",
  });
  const runBody = await run.json().catch(() => null);
  check("specify done", runBody?.data?.step?.state === "done", `state=${runBody?.data?.step?.state} ${runBody?.data?.step?.blockedReason ?? ""}`);
  if (runBody?.data?.step?.state !== "done") return;

  const detail = await (await fetch(`${BASE}/api/atelier/projects/${pid}`, { headers: { cookie } })).json();
  const cdc = detail.data?.docs?.find((d: { path: string }) => d.path === "docs/cdc.md");
  check("cdc généré par doc-engine", cdc?.generatedBy === "llm:doc-engine", `by=${cdc?.generatedBy}`);
  check("provenance sections ≥10", Number(cdc?.provenance?.sections ?? 0) >= 10, `sections=${cdc?.provenance?.sections}`);
  check("provenance skills présentes", Array.isArray(cdc?.provenance?.skills) && cdc.provenance.skills.length > 0);
  check("artefacts .engine masqués du détail", !detail.data?.docs?.some((d: { path: string }) => d.path.startsWith("docs/.engine/")));

  const cdcFullRes = await fetch(`${BASE}/api/atelier/projects/${pid}/docs/cdc.md`, { headers: { cookie } });
  const cdcFull = (await cdcFullRes.json().catch(() => null))?.data?.doc;
  check("cdc ≥ 20k car. (multi-sections)", (cdcFull?.body ?? "").length >= 20_000, `${cdcFull?.body?.length ?? 0} car.`);
  check("cdc a un sommaire", /## Sommaire/.test(cdcFull?.body ?? ""));

  const verify = await fetch(`${BASE}/api/atelier/projects/${pid}/steps/verify/run`, {
    method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}",
  });
  const vb = await verify.json().catch(() => null);
  check("verify done", vb?.data?.step?.state === "done", `state=${vb?.data?.step?.state}`);
  const verDocRes = await fetch(`${BASE}/api/atelier/projects/${pid}/docs/verification.md`, { headers: { cookie } });
  const verBody = (await verDocRes.json().catch(() => null))?.data?.doc?.body ?? "";
  check("verify liste les canoniques", CANONICAL_DOCS.filter((p) => p !== "docs/verification.md").every((p) =>
    verBody.includes(REGENERABLE_DOCS[p].title)), "");
  check("verify mentionne la relecture moteur", /Relecture cohérence/.test(verBody));
}

const live = process.argv.includes("--live");
pureChecks();
if (live) {
  liveChecks().catch((e) => { fail++; console.log(`FAIL live ${e instanceof Error ? e.message : e}`); });
} else {
  console.log("(mode rapide — --live pour le run LLM complet)");
}
setTimeout(() => { console.log(`\n${pass} PASS / ${fail} FAIL`); process.exit(fail ? 1 : 0); }, live ? 0 : 100);
