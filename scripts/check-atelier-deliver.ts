/**
 * specs/069 T043 — PREUVE LIVE SC-004 : ZIP + push GitHub sous #09.
 *
 * Contre le serveur réel (:3777), Neon et Ollama :
 *
 *   provision → login → projet → les 6 étapes du pipeline (LLM réel)
 *   → GET /deliver : checklist mesurée
 *   → GET /deliver/zip : archive réelle → inspectée via Python zipfile
 *       (docs/*, README.md racine, code/* présents)
 *   → POST /deliver {repo} → proposition #09 pending (JAMAIS d'exécution)
 *   → POST /deliver/apply SANS décision → refus 422 approval_required
 *   → décision humaine via POST /api/missions/:id/approvals/:aid/decision
 *   → POST /deliver/apply {approvalId, repo} → push Git Data API
 *       (réussi SI GITHUB_TOKEN présent dans le coffre ; sinon refus
 *        honnête `github_not_configured` — jamais de faux succès)
 *   → second apply → refus (usage unique)
 *   → GET /deliver?repo= → statut #09 visible + delivered_at
 *   → isolation : projet d'un autre tenant → 404
 *
 * Le dépôt cible est jetable : `atelier-check-<stamp>` sur le compte
 * authentifié par GITHUB_TOKEN. Aucune donnée du repo aria n'est poussée.
 *
 * Usage : npx tsx scripts/check-atelier-deliver.ts
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 * REPO surchargeable : CHECK_REPO (défaut atelier-check-<stamp>).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provisionRealUser } from "../src/lib/kernel/identities";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write", "mission:write", "tool:execute"];

let pass = 0;
let fail = 0;
let blocked = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, measured = "") {
  if (cond) { pass += 1; console.log(`PASS ${name} ${measured}`); }
  else { fail += 1; failures.push(name); console.log(`FAIL ${name} ${measured}`); }
}
function note(name: string, measured: string) {
  blocked += 1;
  console.log(`NOTE ${name} ${measured}`);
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
  return { status: res.status, body, headers: res.headers };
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

const STEPS = ["specify", "plan", "tasks", "generate", "verify", "deliver"] as const;

/** Liste les entrées + extrait README d'un ZIP via Python zipfile. */
function zipInspect(zipPath: string): { names: string[]; readme: string } | null {
  const code = [
    "import zipfile, json, sys",
    "z = zipfile.ZipFile(sys.argv[1])",
    "names = z.namelist()",
    "readme = ''",
    "for n in names:",
    "    if n.endswith('README.md') and not n.startswith('code/'):",
    "        readme = z.read(n).decode('utf-8', 'replace')[:4000]",
    "        break",
    "print(json.dumps({'names': names, 'readme': readme}))",
  ].join("\n");
  const r = spawnSync("python", ["-c", code, zipPath], { encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) {
    console.log(`[ZIP] inspection impossible : ${(r.stderr || "").slice(0, 200)}`);
    return null;
  }
  try {
    return JSON.parse(r.stdout.trim().split("\n").pop() ?? "null");
  } catch {
    return null;
  }
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `atelier-deliver-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-deliver-${stamp}`,
    label: "Check 069 deliver", scopes: SCOPES,
  });
  const cookie = await login(email);
  const repo = process.env.CHECK_REPO ?? `atelier-check-${stamp}`;
  console.log(`[CHECK] user=${email} repo=${repo}`);

  const created = await api("/api/atelier/projects", {
    method: "POST",
    body: JSON.stringify({ name: `Livraison ${stamp}`, brief: BRIEF }),
  }, cookie);
  const projectId = (created.body as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
  check("POST /projects → 200", created.status === 200 && !!projectId, `status=${created.status}`);

  // ── Pipeline complet (LLM réel, ~4-6 min) ─────────────────────────────
  for (const key of STEPS) {
    const t0 = Date.now();
    const r = await api(`/api/atelier/projects/${projectId}/steps/${key}/run`, { method: "POST", body: "{}" }, cookie);
    const step = (r.body as { data?: { step?: { state?: string; artifactRef?: string | null; blockedReason?: string | null } } })?.data?.step;
    check(`step ${key} → done`, r.status === 200 && step?.state === "done", `state=${step?.state} ref=${step?.artifactRef} reason=${step?.blockedReason?.slice(0, 80)} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }

  // ── GET /deliver : checklist ─────────────────────────────────────────
  const st = await api(`/api/atelier/projects/${projectId}/deliver`, {}, cookie);
  const status = (st.body as { data?: { checklist?: Array<{ ok: boolean }>; stats?: { entries: number } | null } })?.data;
  check("GET /deliver → checklist complète", st.status === 200 && (status?.checklist?.length ?? 0) === 4, `status=${st.status}`);
  check("checklist : tout ok", (status?.checklist ?? []).every((c) => c.ok), JSON.stringify(status?.checklist?.map((c) => c.ok)));

  // ── ZIP réel ─────────────────────────────────────────────────────────
  const zipRes = await fetch(`${BASE}/api/atelier/projects/${projectId}/deliver/zip`, {
    headers: { cookie: `kelyos_session=${cookie}` },
  });
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  check("GET /deliver/zip → 200 application/zip", zipRes.status === 200 && (zipRes.headers.get("content-type") ?? "").includes("application/zip"), `status=${zipRes.status} bytes=${zipBuf.length}`);
  check("ZIP : signature PK", zipBuf.length > 100 && zipBuf.readUInt32LE(0) === 0x04034b50, `bytes=${zipBuf.length}`);

  const zipPath = join(tmpdir(), `atelier-deliver-${stamp}.zip`);
  writeFileSync(zipPath, zipBuf);
  const zin = zipInspect(zipPath);
  check("inspection ZIP possible", zin !== null);
  if (zin) {
    const names = zin.names;
    check("ZIP : docs/* présents", names.some((n) => n === "docs/cdc.md") && names.some((n) => n === "docs/planning.md"), `n=${names.length}`);
    check("ZIP : README.md racine", names.includes("README.md"), "");
    check("ZIP : code/* (package.json, page)", names.includes("code/package.json") && names.some((n) => n.endsWith("src/app/page.tsx")), "");
    check("ZIP : pas de traversal", names.every((n) => !n.includes("..") && !n.startsWith("/")), "");
    check("ZIP : README projet non vide", zin.readme.length > 50, `chars=${zin.readme.length}`);
    console.log(`[ZIP] ${zipPath} — ${names.length} entrées`);
  }

  // ── Proposition #09 : JAMAIS d'exécution automatique ─────────────────
  const prop = await api(`/api/atelier/projects/${projectId}/deliver`, {
    method: "POST", body: JSON.stringify({ repo }),
  }, cookie);
  const proposal = (prop.body as { data?: { proposal?: { missionId: string; approvalId: string; status: string } } })?.data?.proposal;
  check("POST /deliver → proposition #09 pending", prop.status === 200 && proposal?.status === "pending" && !!proposal?.approvalId, `status=${prop.status} approval=${proposal?.status}`);

  // Statut visible via GET ?repo=
  const stRepo = await api(`/api/atelier/projects/${projectId}/deliver?repo=${encodeURIComponent(repo)}`, {}, cookie);
  const approvals = (stRepo.body as { data?: { approvals?: Array<{ status: string }> } })?.data?.approvals ?? [];
  check("GET /deliver?repo= → demande pending visible", approvals.some((a) => a.status === "pending"), JSON.stringify(approvals.map((a) => a.status)));

  // ── Apply SANS approbation → refus ───────────────────────────────────
  const early = await api(`/api/atelier/projects/${projectId}/deliver/apply`, {
    method: "POST", body: JSON.stringify({ repo, approvalId: proposal?.approvalId }),
  }, cookie);
  check("apply sans décision → 422 approval_required", early.status === 422, `status=${early.status}`);

  // Apply avec un approvalId bidon → refus aussi.
  const bogus = await api(`/api/atelier/projects/${projectId}/deliver/apply`, {
    method: "POST", body: JSON.stringify({ repo, approvalId: "00000000-0000-4000-8000-000000000000" }),
  }, cookie);
  check("apply approvalId inconnu → refus", bogus.status === 422 || bogus.status === 403, `status=${bogus.status}`);

  // ── Décision humaine #09 ─────────────────────────────────────────────
  const decision = await api(`/api/missions/${proposal?.missionId}/approvals/${proposal?.approvalId}/decision`, {
    method: "POST", body: JSON.stringify({ decision: "approve" }),
  }, cookie);
  check("décision humaine approve → 200", decision.status === 200, `status=${decision.status}`);

  // ── Apply approuvé → push réel ───────────────────────────────────────
  const applied = await api(`/api/atelier/projects/${projectId}/deliver/apply`, {
    method: "POST", body: JSON.stringify({ repo, approvalId: proposal?.approvalId }),
  }, cookie);
  const delivery = (applied.body as { data?: { delivery?: { repo?: string; commitSha?: string; htmlUrl?: string; deliveredAt?: string } } })?.data?.delivery;
  const errMsg = (applied.body as { error?: { message?: string; details?: { reason?: string } } })?.error;

  if (applied.status === 200 && delivery?.commitSha) {
    check("apply approuvé → push réussi", true, `repo=${delivery.repo} sha=${delivery.commitSha?.slice(0, 8)}`);
    check("delivered_at posé après push", !!delivery.deliveredAt, delivery.deliveredAt ?? "");
    console.log(`[PUSH] ${delivery.htmlUrl}`);
  } else if (errMsg?.details?.reason === "github_not_configured" || /GITHUB_TOKEN/.test(errMsg?.message ?? "")) {
    note("push GitHub réel", "GITHUB_TOKEN absent du coffre — push non exécutable dans cet environnement (refus honnête, jamais de faux succès)");
    check("apply → refus honnête sans credential", applied.status === 422 || applied.status === 503, `status=${applied.status}`);
  } else {
    check("apply approuvé → push réussi", false, `status=${applied.status} msg=${errMsg?.message?.slice(0, 160)}`);
  }

  // ── Usage unique : second apply refusé ───────────────────────────────
  if (delivery?.commitSha) {
    const replay = await api(`/api/atelier/projects/${projectId}/deliver/apply`, {
      method: "POST", body: JSON.stringify({ repo, approvalId: proposal?.approvalId }),
    }, cookie);
    check("second apply → refus (usage unique)", replay.status === 422 || replay.status === 409, `status=${replay.status}`);

    // delivered_at persistant via GET /deliver
    const st2 = await api(`/api/atelier/projects/${projectId}/deliver?repo=${encodeURIComponent(repo)}`, {}, cookie);
    check("delivered_at visible dans GET /deliver", !!(st2.body as { data?: { deliveredAt?: string | null } })?.data?.deliveredAt, "");
  }

  // ── Isolation cross-tenant ───────────────────────────────────────────
  const otherEmail = `atelier-deliver-other-${stamp}@kelyos.test`;
  await provisionRealUser({
    email: otherEmail, password: PASSWORD, tenantSlug: `atelier-deliver-other-${stamp}`,
    label: "Check 069 deliver bis", scopes: SCOPES,
  });
  const otherCookie = await login(otherEmail);
  const cross = await api(`/api/atelier/projects/${projectId}/deliver`, {}, otherCookie);
  check("GET /deliver cross-tenant → 404", cross.status === 404, `status=${cross.status}`);
  const crossZip = await fetch(`${BASE}/api/atelier/projects/${projectId}/deliver/zip`, {
    headers: { cookie: `kelyos_session=${otherCookie}` },
  });
  check("GET /deliver/zip cross-tenant → 404", crossZip.status === 404, `status=${crossZip.status}`);

  console.log(`\n=== SC-004 Deliver : ${pass} PASS / ${fail} FAIL / ${blocked} NOTE ===`);
  if (failures.length) console.log("Échecs :", failures.join(" | "));
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error("[CHECK] erreur fatale :", e); process.exit(1); });
