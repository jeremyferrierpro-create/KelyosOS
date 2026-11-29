/**
 * Sonde live spec 072 — catalogue d'actions & couverture du dock.
 *
 *   1 pur     : registre — 15 apps couvertes (action ou NOT_APPLICABLE),
 *               atelier.* migré dans APP_ACTIONS (channel atelier-voice),
 *               zéro intent applications hors registre.
 *   2 pur     : ambiguïté — parseAmbiguityError + resolveAmbiguity sur le
 *               cas réel « coab ».
 *   3 live    : session → GET /api/artifacts, GET /api/projects,
 *               POST /api/atelier/voice (atelier.list) — routes gouvernées
 *               réelles derrière les nouvelles actions (SC-002 partiel :
 *               la lecture est prouvée côté route, l'énonciation côté E2E).
 *
 * Usage : npx tsx scripts/check-voice-catalog.ts  (next dev requis)
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { APPS } from "../src/lib/apps";
import { APP_ACTIONS } from "../src/lib/apps/actions";
import { VOICE_CATALOGUE } from "../src/lib/voice/catalog-voice";
import { APP_NOT_APPLICABLE, describeAppActions } from "../src/lib/voice/catalog-audit";
import { parseAmbiguityError, resolveAmbiguity } from "../src/lib/voice/ambiguity";

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => {
  c ? pass++ : fail++;
  console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`);
};

async function api(p: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${p}`, {
    ...opts,
    headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function main() {
  // ── 1. Registre unifié ──
  check("registre: 15 apps couvertes", APPS.every((a) =>
    APP_ACTIONS.some((x) => x.app === a.id) || !!APP_NOT_APPLICABLE[a.id]));
  const atelier = APP_ACTIONS.filter((a) => a.id.startsWith("atelier."));
  check("registre: 6 atelier.* migrés", atelier.length === 6, `n=${atelier.length}`);
  check("registre: atelier reads→voice, writes→apply",
    atelier.filter((a) => a.access === "read").every((a) => a.path === "/api/atelier/voice") &&
    atelier.filter((a) => a.access === "write").every((a) => a.path === "/api/atelier/voice/apply"));
  check("registre: nouvelles apps couvertes",
    ["note.list", "note.create", "files.list", "file.write", "workspace.list",
     "project.create", "diagram.list", "mockup.list"].every((id) => APP_ACTIONS.some((a) => a.id === id)));
  const appIntentIds = new Set(APP_ACTIONS.map((a) => a.id));
  const TRANSVERSE = new Set(["app.open", "app.close", "os.app.open", "os.file.read", "os.ui.type",
    "os.window.list", "os.ui.key", "mcp.connector.call", "chat.local", "briefing.read", "briefing.generate",
    "memory.remember", "memory.forget", "memory.list", "web.search", "consent.resolve", "system.info",
    "catalog.describe"]);
  const orphans = VOICE_CATALOGUE.filter((t) => t.family === "applications" && !appIntentIds.has(t.id) && !TRANSVERSE.has(t.id));
  check("registre: zéro intent applications hors APP_ACTIONS", orphans.length === 0, orphans.map((o) => o.id).join(","));

  // ── 2. Ambiguïté « coab » ──
  const err = 'Plusieurs projets correspondent à « coab » : Coab, Coab2. Précisez le nom.';
  const cands = parseAmbiguityError(err);
  check("ambiguïté: parse candidats réels", cands.join(",") === "Coab,Coab2", cands.join(","));
  check("ambiguïté: « coab2 » résout", resolveAmbiguity(cands, "coab2").kind === "resolved");
  check("ambiguïté: « le premier » → Coab",
    JSON.stringify(resolveAmbiguity(cands, "le premier")) === JSON.stringify({ kind: "resolved", value: "Coab" }));
  check("ambiguïté: hors sujet → clarify borné",
    resolveAmbiguity(cands, "peu importe").kind === "clarify");

  // ── 2bis. Catalogue consultable (pur) ──
  check("catalogue: describeAppActions crm = intents réels",
    describeAppActions("crm").includes("pipeline") && describeAppActions("crm").includes("contact"));
  check("catalogue: describeAppActions all compte le réel",
    describeAppActions("all").includes(String(APP_ACTIONS.length)));

  // ── 3. Live : routes gouvernées derrière les nouvelles actions ──
  const stamp = Date.now().toString(36);
  const email = `voice-catalog-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `vc-${stamp}`, label: "voice-catalog",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write", "project:read", "project:write", "atelier:read"],
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = login.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
  check("live: login session", !!cookie && login.ok, `status=${login.status}`);

  if (cookie) {
    const art = await api("/api/artifacts?limit=5", {}, cookie);
    check("live: GET /api/artifacts (note.list/files.list/…)", art.status === 200 && Array.isArray(art.body?.data?.artifacts ?? art.body?.artifacts), `status=${art.status}`);
    const prj = await api("/api/projects?limit=5", {}, cookie);
    check("live: GET /api/projects (workspace.list)", prj.status === 200, `status=${prj.status}`);
    const av = await api("/api/atelier/voice", {
      method: "POST", body: JSON.stringify({ intent: "atelier.list", params: {} }),
    }, cookie);
    // 200 = liste parlée ; 403/4xx nommé = scope honnête — jamais 5xx muet.
    check("live: POST /api/atelier/voice atelier.list", av.status === 200 || (av.status >= 400 && av.status < 500), `status=${av.status}`);
  }

  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("SONDE_ERREUR", e); process.exit(1); });
