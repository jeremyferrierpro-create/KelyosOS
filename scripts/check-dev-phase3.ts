import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };

async function api(path: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, { ...opts, headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `dev-p3-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-Kx9!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `dev-p3-${stamp}`, label: "check", scopes: [...DEFAULT_REAL_USER_SCOPES, "project:read", "project:write", "runtime:read", "tool:execute", "os:execute"] });
  const loginRes = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  const cookie = loginRes.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
  if (!cookie) { console.log("FAIL login"); process.exit(1); }

  const proj = await api("/api/projects", { method: "POST", body: JSON.stringify({ name: `DevP3-${stamp}` }) }, cookie);
  const projectId = proj.body?.data?.project?.id ?? proj.body?.project?.id;
  const prov = await api(`/api/projects/${projectId}/workspace`, { method: "POST", body: JSON.stringify({ folderName: `p3-${stamp}` }) }, cookie);
  const root = prov.body?.data?.root;
  check("atelier provisionné", prov.status === 201 && !!root, `status=${prov.status}`);
  if (!root) process.exit(1);

  // Fixtures : fichier + compose minimal
  writeFileSync(join(root, "notes.txt"), "contenu test dev p3");
  writeFileSync(join(root, "compose.yml"), "services:\n  web:\n    image: nginx:alpine\n");
  execSync("git init -q", { cwd: root });

  const q = `project=${projectId}`;

  // T011 fichiers
  const list = await api(`/api/dev/files?${q}&mode=list`, {}, cookie);
  check("files list 200", list.status === 200 && (list.body?.data?.dir?.entries ?? []).some((e: { name: string }) => e.name === "notes.txt"), `status=${list.status}`);
  const read = await api(`/api/dev/files?${q}&path=notes.txt&mode=read`, {}, cookie);
  check("files read", read.status === 200 && read.body?.data?.file?.content?.includes("contenu test"), `status=${read.status}`);
  const trav = await api(`/api/dev/files?${q}&path=../x&mode=read`, {}, cookie);
  check("files traversal refusé", trav.status >= 400, `status=${trav.status}`);

  // T010 envs status
  const envs = await api(`/api/dev/envs?${q}`, {}, cookie);
  const e = envs.body?.data?.envs;
  check("envs status 200", envs.status === 200, `status=${envs.status}`);
  check("compose détecté", (e?.compose ?? []).includes("compose.yml"), JSON.stringify(e?.compose));
  check("docker dispo", e?.dockerAvailable === true, `version=${e?.dockerVersion ?? "absent"}`);

  // T012 sandbox
  const sb = await api("/api/dev/sandbox", { method: "POST", body: JSON.stringify({ code: "console.log('sb-ok'); 6*7" }) }, cookie);
  check("sandbox run", sb.status === 200 && sb.body?.data?.sandbox?.ok === true && sb.body?.data?.sandbox?.result === "42", `status=${sb.status}`);
  const sbFs = await api("/api/dev/sandbox", { method: "POST", body: JSON.stringify({ code: "require('fs')" }) }, cookie);
  check("sandbox fs refusé", sbFs.body?.data?.sandbox?.ok === false, "");

  // T013 ops
  const ops = await api(`/api/dev/ops?${q}`, {}, cookie);
  check("ops status", ops.status === 200 && ops.body?.data?.ops?.files >= 2 && ops.body?.data?.ops?.dockerAvailable === true, `status=${ops.status}`);

  // envs POST : action invalide → 400 ; up réel = lancer nginx (borné, prouvé)
  const badAct = await api(`/api/dev/envs?${q}`, { method: "POST", body: JSON.stringify({ project: projectId, action: "rm -rf" }) }, cookie);
  check("envs action invalide → 400", badAct.status === 400, `status=${badAct.status}`);
  const up = await api(`/api/dev/envs?${q}`, { method: "POST", body: JSON.stringify({ project: projectId, action: "up" }) }, cookie);
  check("envs up (compose réel)", up.status === 200 && up.body?.data?.result?.ok === true, `status=${up.status} ${JSON.stringify(up.body?.error ?? "")}`);
  const ps = await api(`/api/dev/envs?${q}`, {}, cookie);
  check("conteneur kelyos visible", (ps.body?.data?.envs?.containers ?? []).length >= 1, JSON.stringify(ps.body?.data?.envs?.containers?.map((c: { name: string }) => c.name)));
  await api(`/api/dev/envs?${q}`, { method: "POST", body: JSON.stringify({ project: projectId, action: "down" }) }, cookie);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
