/**
 * Sonde live spec 071 — pipeline d'intentions vocales.
 *
 *   1. classifyIntent : fixtures FR rejouées (stop, ouvre, briefing,
 *      mémoire, création, question, ambigu → conversation) — le routeur
 *      est pur, la sonde prouve le contrat hors navigateur.
 *   2. evaluateProactivity : budget 3/h, priorité, null par défaut.
 *   3. GET /api/voice/status (session voice:read) : blocs `intent` et
 *      `router` exposés (FR-009) — états nommés, jamais inventés.
 *   4. GET /api/routines : champ `lastRunStatus` présent (source
 *      proactivité FR-007).
 *   5. POST /api/voice/audit : un tour `router:*`/`route:*` est accepté
 *      par la route gouvernée (kind/intent/decision bornés).
 *
 * Usage : npx tsx scripts/check-voice-intent.ts  (next dev requis)
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { classifyIntent, VOICE_INTENTS } from "../src/lib/voice/intent-router";
import { evaluateProactivity, PROACTIVE_LIMITS } from "../src/lib/voice/proactivity";
import { oralizeForSpeech } from "../src/lib/voice/speech-text";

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
  // ── 1. Routeur (pur) ──
  check("router: 9 intentions déclarées", VOICE_INTENTS.length === 9, `n=${VOICE_INTENTS.length}`);
  check("router: « stop » → control.stop/local", classifyIntent("stop").route === "local");
  check("router: « ouvre le CRM » → action.app/catalog", classifyIntent("ouvre le CRM").intent === "action.app");
  check("router: « briefing » → meta.briefing/briefing", classifyIntent("briefing").route === "briefing");
  check("router: « souviens-toi que… » → meta.memory/memory", classifyIntent("souviens-toi que j'aime le café").route === "memory");
  check("router: « rédige un texte » → create.content/brain-content", classifyIntent("rédige un texte de présentation").route === "brain-content");
  check("router: ambigu → conversation (fail-safe)", classifyIntent("raconte-moi une blague").intent === "conversation");
  check("router: vide → conversation conf 0", classifyIntent("  ").confidence === 0);
  check("router: déterministe", JSON.stringify(classifyIntent("ouvre le CRM")) === JSON.stringify(classifyIntent("ouvre le CRM")));

  // ── 2. Proactivité (pure) ──
  const now = Date.now();
  const empty = { staleApprovals: 0, oldestApprovalMinutes: 0, failedRoutines: 0, agendaInMinutes: null };
  check("proactivity: aucun fait → null", evaluateProactivity(empty, { windowStart: now, spokenThisHour: 0 }, now) === null);
  const d1 = evaluateProactivity({ ...empty, failedRoutines: 2 }, { windowStart: now, spokenThisHour: 0 }, now);
  check("proactivity: routine_failed déclenché", d1?.event.event === "routine_failed");
  check("proactivity: budget épuisé → null", evaluateProactivity(
    { ...empty, failedRoutines: 2 },
    { windowStart: now, spokenThisHour: PROACTIVE_LIMITS.maxPerHour }, now,
  ) === null);

  // ── 3. Oralisation ──
  const spoken = oralizeForSpeech("**Gras** et [lien](https://x.fr)");
  check("oralize: markdown retiré, contenu gardé", !spoken.includes("**") && spoken.includes("lien") && !spoken.includes("https://"));

  // ── 4. Live : session + status enrichi + routines + audit ──
  const stamp = Date.now().toString(36);
  const email = `voice-intent-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `vi-${stamp}`, label: "voice-intent",
    scopes: [...DEFAULT_REAL_USER_SCOPES, "voice:read", "voice:write"],
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = login.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
  check("login session voice", !!cookie && login.ok, `status=${login.status}`);

  if (cookie) {
    const st = await api("/api/voice/status", {}, cookie);
    const v = st.body?.voice ?? st.body?.data?.voice;
    check("status: intent.state=ready", v?.intent?.state === "ready", JSON.stringify(v?.intent));
    check("status: router.state=ready + 9 intentions", v?.router?.state === "ready" && v?.router?.intents === 9, JSON.stringify(v?.router));
    check("status: stt/tts sondés (états nommés)", typeof v?.stt?.state === "string" && typeof v?.tts?.state === "string");

    const rt = await api("/api/routines", {}, cookie);
    const routines = rt.body?.data?.routines ?? rt.body?.routines ?? [];
    check("routines: lastRunStatus exposé", rt.status === 200 && Array.isArray(routines) &&
      (routines.length === 0 || routines.every((r: { lastRunStatus?: unknown }) => "lastRunStatus" in r)),
      `status=${rt.status} n=${routines.length}`);

    const au = await api("/api/voice/audit", {
      method: "POST",
      body: JSON.stringify({
        kind: "tool_call", intent: "router:action.app", decision: "route:catalog",
        excerpt: "sonde check-voice-intent", sessionRef: `probe-${stamp}`,
      }),
    }, cookie);
    check("audit: tour router:* accepté", au.status === 200 || au.status === 201 || au.status === 204, `status=${au.status}`);
  }

  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("SONDE_ERREUR", e); process.exit(1); });
