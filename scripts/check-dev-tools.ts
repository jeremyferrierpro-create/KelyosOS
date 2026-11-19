import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const BASE = "http://127.0.0.1:3777";
let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`PASS ${name} ${extra}`); }
  else { fail++; console.log(`FAIL ${name} ${extra}`); }
}

async function api(path: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `dev-tools-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-Kx9!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `dev-tools-${stamp}`, label: "check", scopes: [...DEFAULT_REAL_USER_SCOPES, "project:read", "project:write", "runtime:read"] });
  const loginRes = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  const cookie = loginRes.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
  if (!cookie) { console.log("FAIL login"); process.exit(1); }

  // Projet + atelier provisionné (racine confinée dans KELYOS_WORKSHOP_ROOT)
  const proj = await api("/api/projects", { method: "POST", body: JSON.stringify({ name: `DevTools-${stamp}` }) }, cookie);
  const projectId = proj.body?.data?.project?.id ?? proj.body?.project?.id;
  check("projet créé", !!projectId, projectId ?? "");
  const prov = await api(`/api/projects/${projectId}/workspace`, { method: "POST", body: JSON.stringify({ folderName: `atelier-${stamp}` }) }, cookie);
  const root = prov.body?.data?.root ?? prov.body?.root;
  check("atelier provisionné", prov.status === 201 && !!root, `status=${prov.status} ${JSON.stringify(prov.body?.error ?? prov.body)}`);
  if (!root) { console.log("ABORT no root"); process.exit(1); }

  // Fixture : un .sql + git init dans la racine provisionnée
  writeFileSync(join(root, "schema.sql"), "CREATE TABLE clients (id serial primary key, nom text);\nCREATE TABLE projets (id serial primary key);\n");
  execSync("git init -q && git add -A && git -c user.email=t@t -c user.name=t commit -qm init", { cwd: root });
  writeFileSync(join(root, "sale.sql"), "CREATE TABLE ventes (id int);\n"); // non suivi → dirty

  const git = await api(`/api/dev/git/status?project=${projectId}`, {}, cookie);
  const g = git.body?.data?.git;
  check("dev.git.status 200", git.status === 200, `status=${git.status}`);
  check("git branche", !!g?.branch, g?.branch ?? "");
  check("git dirty", g?.clean === false && (g?.untracked ?? 0) >= 1, `untracked=${g?.untracked}`);

  const dbs = await api(`/api/dev/db/schema?project=${projectId}`, {}, cookie);
  const tables = dbs.body?.data?.schema?.tables ?? [];
  check("dev.db.schema 200", dbs.status === 200, `status=${dbs.status}`);
  check("tables trouvées", tables.length >= 3, tables.map((t: { table: string }) => t.table).join(","));

  // Refus honnêtes
  const missing = await api(`/api/dev/git/status?project=00000000-0000-0000-0000-000000000000`, {}, cookie);
  check("projet inexistant → refus nommé", missing.status >= 400 && !!(missing.body?.error?.message ?? missing.body?.error), `status=${missing.status}`);
  const outside = await api(`/api/dev/db/schema?project=../../etc`, {}, cookie);
  check("project malformé → 400", outside.status === 400, `status=${outside.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
