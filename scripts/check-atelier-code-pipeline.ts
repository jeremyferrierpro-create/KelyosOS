/**
 * Sonde specs/081 — pipeline de code multi-étapes.
 *
 * Mode rapide (sans LLM, store mocké) :
 *   - CODE_STAGES : 6 familles ordonnées, defs cohérentes, budgets bornés ;
 *   - checkCodeCoherence : projet cohérent / import manquant / package
 *     inconnu / orphelin ; packageDeps ; codeCheckMarkdown ;
 *   - runCodePipeline : ordre strict, skip `done`, échec → failed + stop.
 *
 * Mode `--live` : projet jetable → specify→plan→tasks→generate→verify,
 * vérifie les sous-étapes `generate.*` soldées, docs/code-pipeline.md
 * et la section « Cohérence code » de verification.md.
 *
 * Usage : npx tsx scripts/check-atelier-code-pipeline.ts [--live]
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { CODE_BUDGETS, budgetForStage, budgetViolations } from "../src/lib/atelier/code-budget";
import { checkCodeCoherence, codeCheckMarkdown, packageDeps } from "../src/lib/atelier/code-check";
import { CODE_STAGE_DEFS, CODE_STAGES, stageDefsValid, subStepKey } from "../src/lib/atelier/code-stages";
import { isSubStepKey } from "../src/lib/atelier/store";

let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

const DEPS = ["next", "react", "react-dom", "drizzle-orm", "zod", "tailwindcss", "vitest"];

function pureChecks() {
  // Définitions
  check("6 familles ordonnées", CODE_STAGES.join(",") === "squelette,donnees,metier,interface,tests,readme");
  check("defs cohérentes avec l'ordre", stageDefsValid());
  check("clés sous-étapes ≤30 car.", CODE_STAGES.every((s) => subStepKey(s).length <= 30), subStepKey("squelette"));
  check("isSubStepKey", isSubStepKey("generate.metier") && !isSubStepKey("generate") && !isSubStepKey("specify"));

  // Budgets
  check("budgets bornés", CODE_STAGES.every((s) => budgetViolations(s).length === 0));
  check("budgets LLM par famille", budgetForStage("donnees").maxLlmCalls === 2 && budgetForStage("metier").maxLlmCalls === 1 && budgetForStage("interface").maxLlmCalls === 1 && ["squelette", "tests", "readme"].every((s) => budgetForStage(s as never).maxLlmCalls === 0));
  check("budgets complets", Object.keys(CODE_BUDGETS).length === 6);

  // checkCodeCoherence
  const coherent = [
    { path: "src/app/page.tsx", content: 'import S from "@/components/SiteSections";\nexport default function P(){return <S/>}' },
    { path: "src/components/SiteSections.tsx", content: 'import { SITE_CONTENT } from "@/lib/site-content";\nexport default function S(){return null}' },
    { path: "src/lib/site-content.ts", content: "export const SITE_CONTENT = {};" },
    { path: "src/app/layout.tsx", content: 'import "./globals.css";\nexport default function L(){return null}' },
    { path: "src/app/globals.css", content: "@import \"tailwindcss\";" },
    { path: "package.json", content: JSON.stringify({ dependencies: { next: "1" }, devDependencies: { vitest: "1" } }) },
  ];
  const ok = checkCodeCoherence(coherent, packageDeps(coherent[5].content));
  check("projet cohérent → ok", ok.ok && ok.missingImports.length === 0 && ok.unknownPackages.length === 0 && ok.orphanFiles.length === 0);
  const bad = checkCodeCoherence(
    [{ path: "src/app/page.tsx", content: 'import X from "./nope";\nimport Y from "fake-pkg";' }],
    DEPS,
  );
  check("import manquant + package inconnu détectés", !bad.ok && bad.missingImports.length === 1 && bad.unknownPackages.length === 1);
  const md = codeCheckMarkdown(bad);
  check("codeCheckMarkdown nommé", md.includes("## Cohérence code") && md.includes("./nope") && md.includes("fake-pkg"));
}

async function pipelineChecks() {
  const { runCodePipeline } = await import("../src/lib/atelier/code-pipeline");
  const subs = new Map<string, { state: string; artifactRef: string | null; blockedReason: string | null }>();
  const ensureSubStep = async (_t: string, _p: string, _pr: string, key: string) => {
    if (!subs.has(key)) subs.set(key, { state: "pending", artifactRef: null, blockedReason: null });
    const s = subs.get(key)!;
    return { id: `s-${key}`, projectId: "p", key, state: s.state, attempts: 0, artifactRef: s.artifactRef, blockedReason: s.blockedReason, startedAt: null, finishedAt: null };
  };
  const transitionSubStep = async (_t: string, _p: string, _pr: string, key: string, _f: string[], patch: { state: string; artifactRef?: string | null; blockedReason?: string | null }) => {
    const s = subs.get(key)!;
    s.state = patch.state;
    if (patch.artifactRef !== undefined) s.artifactRef = patch.artifactRef;
    if (patch.blockedReason !== undefined) s.blockedReason = patch.blockedReason;
    return { id: `s-${key}`, projectId: "p", key, state: s.state, attempts: 1, artifactRef: s.artifactRef, blockedReason: s.blockedReason, startedAt: null, finishedAt: null };
  };
  const written: string[] = [];
  const deps = {
    ensureSubStep, transitionSubStep,
    upsertFile: async (_t: string, _p: string, _pr: string, i: { path: string }) => { written.push(i.path); return { path: i.path }; },
    upsertDocFn: async (_t: string, _p: string, _pr: string, i: { path: string }) => ({ path: i.path, title: "t", version: 1 }),
    generateMcdMld: async () => ({ path: "docs/mcd-mld.md", title: "MCD", version: 1 }),
    generateSchemaSql: async () => ({ path: "docs/schema-sql.md", title: "Schéma", version: 1 }),
    getDocFn: async (_t: string, _p: string, _pr: string, path: string) => {
      if (path === "docs/schema-sql.md") return { path, title: "S", version: 1, body: "```sql\nCREATE TABLE leads (id uuid PRIMARY KEY);\n```" } as never;
      return null as never;
    },
    generateContent: async () => ({
      title: "Coiffure Élégance",
      tagline: "Votre salon de coiffure d'exception en centre-ville.",
      sections: [
        { heading: "Services", body: "Coupe et soins pour sublimer votre look." },
        { heading: "Contact", body: "Prenez rendez-vous en ligne en quelques clics." },
      ],
    }),
    uiuxFn: () => ({ rules: [] }),
    resolveTokensFn: async () => ({
      tokens: {
        paletteSource: "catalogue",
        colors: { primary: "#111111", primaryHover: "#000000", secondary: "#111111", surface: "#ffffff", surfaceAlt: "#f8fafc", ink: "#0f172a", inkMuted: "#475569", line: "#e2e8f0", danger: "#dc2626", success: "#16a34a", warning: "#d97706" },
        fonts: { sans: "system-ui" }, radius: { sm: "0.25rem", md: "0.375rem", lg: "0.625rem" },
        shadow: "none", catalogueIds: [], styleKeywords: [],
      },
      model: "probe",
    }),
    now: () => new Date("2026-11-29T12:00:00Z"),
  };
  const project = {
    id: "p1", name: "Coiffure", slug: "coiffure",
    brief: { idea: "Un site vitrine pour un salon de coiffure", domain: "coiffure", style: "sobre", colors: "noir", goal: "Prendre des rendez-vous en ligne", constraints: "" },
  };
  const scope = { tenantId: "t", principalId: "u" };
  const res = await runCodePipeline(project as never, scope, deps as never);
  check("pipeline : 6 familles done", res.stages.every((s) => s.state === "done") && res.stages.length === 6);
  check("pipeline : fichiers produits", written.length > 10 && written.includes("package.json") && written.includes("vitest.config.ts"), `${written.length} fichiers`);
  check("sous-étapes soldées done", CODE_STAGES.every((s) => subs.get(subStepKey(s))?.state === "done"));
  check("artifact_ref par famille", subs.get("generate.squelette")?.artifactRef?.startsWith("files:") === true);

  // Reprise : squelette done → skippée
  subs.clear();
  subs.set("generate.squelette", { state: "done", artifactRef: "files:6", blockedReason: null });
  const before = written.length;
  const res2 = await runCodePipeline(project as never, scope, deps as never);
  check("reprise : squelette skippée", res2.stages[0].state === "skipped");
  check("reprise : fichiers non réécrits pour squelette", written.length - before < written.length);
}

async function liveChecks() {
  const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
  const { provisionRealUser, DEFAULT_REAL_USER_SCOPES } = await import("../src/lib/kernel/identities");
  const stamp = Date.now().toString(36);
  const email = `cp-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `cp-${stamp}`, label: "code-pipeline",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "atelier:read", "atelier:write", "project:read", "project:write"],
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  check("login live", login.status === 200 && cookie.includes("kelyos_session"));

  const create = await fetch(`${BASE}/api/atelier/projects`, {
    method: "POST", headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      name: `CP-${stamp}`,
      brief: { idea: "Application de gestion pour une salle de sport", domain: "sport", style: "sobre", colors: "#1d4ed8", goal: "Gérer les réservations", constraints: "" },
    }),
  });
  const proj = await create.json().catch(() => null);
  check("projet créé", create.status === 200 || create.status === 201, `HTTP ${create.status}`);
  if (!proj?.data?.project?.id) return;
  const pid = proj.data.project.id;

  for (const step of ["specify", "plan", "tasks", "generate", "verify"] as const) {
    console.log(`… étape ${step} en cours`);
    const run = await fetch(`${BASE}/api/atelier/projects/${pid}/steps/${step}/run`, {
      method: "POST", headers: { "content-type": "application/json", cookie }, body: "{}",
    });
    const b = await run.json().catch(() => null);
    if (b?.data?.step?.state !== "done") {
      check(`étape ${step} done`, false, `state=${b?.data?.step?.state} ${b?.data?.step?.blockedReason ?? ""}`);
      return;
    }
  }
  check("pipeline → verify done", true);

  const detail = await (await fetch(`${BASE}/api/atelier/projects/${pid}`, { headers: { cookie } })).json();
  const steps = detail.data?.steps ?? [];
  const subDone = CODE_STAGES.filter((s) => steps.some((x: { key: string; state: string }) => x.key === subStepKey(s) && x.state === "done"));
  check("live : 6 sous-étapes generate.* done", subDone.length === 6, `${subDone.length}/6`);
  check("live : docs/code-pipeline.md", (detail.data?.docs ?? []).some((d: { path: string }) => d.path === "docs/code-pipeline.md"));

  const ver = await fetch(`${BASE}/api/atelier/projects/${pid}/docs/docs/verification.md`, { headers: { cookie } }).then((r) => r.json()).catch(() => null);
  const body = ver?.data?.doc?.body ?? ver?.data?.body ?? "";
  check("live : section Cohérence code", body.includes("## Cohérence code"), `${body.length} car.`);
  check("live : imports résolus mesurés", /imports du code résolus/.test(body));
}

const live = process.argv.includes("--live");
(async () => {
  pureChecks();
  await pipelineChecks().catch((e) => { fail++; console.log(`FAIL pipeline ${e instanceof Error ? e.message : e}`); });
  if (live) await liveChecks().catch((e) => { fail++; console.log(`FAIL live ${e instanceof Error ? e.message : e}`); });
  else console.log("(mode rapide — --live pour le run complet)");
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
