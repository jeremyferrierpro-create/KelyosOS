/**
 * specs/069 T035 — PREUVE LIVE US4 : code 100% + build réel.
 *
 * Contre le serveur réel (:3777), Neon et Ollama :
 *
 *   provision → login → POST /projects
 *   → steps specify + plan + tasks (préalables ordonnés)
 *   → POST steps/generate/run   (scaffold + contenu LLM + schéma SQL)
 *   → GET détail : fichiers produits, aucun secret (re-scan côté preuve)
 *   → fichiers clés présents (package.json, routes, drizzle, README)
 *   → extraction complète dans un dossier temporaire
 *   → `npm install` puis `npm run build` DANS le projet extrait
 *
 * Le build réel est LE critère : un scaffold qui ne compile pas
 * ne passe pas, quoi qu'en dise le rapport.
 *
 * Usage : npx tsx scripts/check-atelier-code.ts
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { provisionRealUser } from "../src/lib/kernel/identities";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write"];
const SKIP_BUILD = process.argv.includes("--skip-build");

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

function runCmd(cmd: string, args: string[], cwd: string, label: string): Promise<number> {
  return new Promise((resolve) => {
    console.log(`[BUILD] ${label} …`);
    const child = spawn(cmd, args, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let tail = "";
    const keep = (d: Buffer) => { tail = (tail + d.toString()).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("close", (code) => {
      if (code !== 0) console.log(`[BUILD] ${label} ÉCHEC (code ${code})\n${tail.slice(-1500)}`);
      else console.log(`[BUILD] ${label} OK`);
      resolve(code ?? 1);
    });
    child.on("error", (e) => { console.log(`[BUILD] ${label} erreur: ${e.message}`); resolve(1); });
  });
}

const SECRET_RE = /\bsk-[A-Za-z0-9_-]{16,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/]+:[^\s:@/]+@|\b(?:api[_-]?key|secret|token|password)\s*[:=]\s*["'][^"'\s]{8,}["']/i;

async function main() {
  const stamp = Date.now().toString(36);
  const email = `atelier-code-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-code-${stamp}`,
    label: "Check 069 code", scopes: SCOPES,
  });
  const cookie = await login(email);
  console.log(`[CHECK] user=${email}`);

  const created = await api("/api/atelier/projects", {
    method: "POST",
    body: JSON.stringify({ name: `Code ${stamp}`, brief: BRIEF }),
  }, cookie);
  const projectId = (created.body as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
  check("POST /projects → 200", created.status === 200 && !!projectId, `status=${created.status}`);

  // ── Étapes préalables ────────────────────────────────────────────────
  for (const key of ["specify", "plan", "tasks"]) {
    const r = await api(`/api/atelier/projects/${projectId}/steps/${key}/run`, { method: "POST", body: "{}" }, cookie);
    const state = (r.body as { data?: { step?: { state?: string } } })?.data?.step?.state;
    check(`step ${key} → done`, r.status === 200 && state === "done", `state=${state}`);
  }

  // ── generate : scaffold + contenu + schéma ───────────────────────────
  const t0 = Date.now();
  const gen = await api(`/api/atelier/projects/${projectId}/steps/generate/run`, { method: "POST", body: "{}" }, cookie);
  const genStep = (gen.body as { data?: { step?: { state?: string; artifactRef?: string | null; blockedReason?: string | null } } })?.data?.step;
  const elapsed = Date.now() - t0;
  check("step generate → done", gen.status === 200 && genStep?.state === "done", `status=${gen.status} state=${genStep?.state} reason=${genStep?.blockedReason} (${(elapsed / 1000).toFixed(0)}s)`);
  check("artifact_ref = fichiers produits", /^files:\d+$/.test(genStep?.artifactRef ?? ""), `ref=${genStep?.artifactRef}`);

  // ── Détail + fichiers ────────────────────────────────────────────────
  const detailRes = await api(`/api/atelier/projects/${projectId}`, {}, cookie);
  const detail = (detailRes.body as { data?: { files?: Array<{ path: string; size: number; generatedBy: string }>; docs?: Array<{ path: string }> } })?.data;
  const files = detail?.files ?? [];
  check("fichiers produits ≥ 12", files.length >= 12, `n=${files.length}`);

  const REQUIRED = [
    "package.json",
    "next.config.ts",
    "tsconfig.json",
    "postcss.config.mjs",
    "src/app/page.tsx",
    "src/app/layout.tsx",
    "src/app/globals.css",
    "src/app/api/health/route.ts",
    "src/lib/site-content.ts",
    "src/components/SiteSections.tsx",
    "drizzle/0001_init.sql",
    "src/db/schema.ts",
    "README.md",
    ".env.example",
  ];
  const paths = new Set(files.map((f) => f.path));
  for (const p of REQUIRED) {
    check(`fichier ${p} présent`, paths.has(p), "");
  }
  check("docs/plan-stack.md produit", (detail?.docs ?? []).some((d) => d.path === "docs/plan-stack.md"), "");

  // ── Contenus : fetch + re-scan secret + extraction ───────────────────
  const outDir = join(tmpdir(), `atelier-build-${stamp}`);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  let secretFound = "";
  let written = 0;
  for (const f of files) {
    const res = await api(`/api/atelier/projects/${projectId}/files/${f.path}`, {}, cookie);
    const file = (res.body as { data?: { file?: { content?: string } } })?.data?.file;
    const content = file?.content ?? "";
    if (SECRET_RE.test(content)) secretFound = f.path;
    const dest = join(outDir, ...f.path.split("/"));
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
    written += 1;
  }
  check("tous les fichiers relus avec contenu", written === files.length, `${written}/${files.length}`);
  check("aucun secret dans les fichiers produits", secretFound === "", secretFound);

  // ── Build réel du projet extrait ─────────────────────────────────────
  if (SKIP_BUILD) {
    console.log("[CHECK] --skip-build : extraction vérifiée, build sauté");
  } else {
    const installCode = await runCmd("npm", ["install", "--no-audit", "--no-fund"], outDir, "npm install");
    check("npm install → 0", installCode === 0, `code=${installCode}`);
    if (installCode === 0) {
      const buildCode = await runCmd("npm", ["run", "build"], outDir, "npm run build");
      check("npm run build → 0 (build réel du scaffold)", buildCode === 0, `code=${buildCode}`);
    } else {
      check("npm run build → 0 (non tenté, install KO)", false, "install failed");
    }
  }
  console.log(`[CHECK] extraction conservée : ${outDir} (exists=${existsSync(outDir)})`);

  console.log(`\n[CHECK] ${pass} PASS, ${fail} FAIL — ${BASE}`);
  if (failures.length) console.log("FAILURES:", failures.join(" | "));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error("[CHECK] erreur fatale:", e); process.exit(1); });
