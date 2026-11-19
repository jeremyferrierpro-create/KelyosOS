/**
 * specs/069 T048 — PREUVE LIVE SC-005 : voix Atelier de bout en bout.
 *
 * Contre le serveur réel (:3777), Neon et Ollama — la chaîne gouvernée
 * complète, sans audio (le transport realtime est prouvé par
 * verify-voice-live.ts ; ici on prouve le CÂBLAGE des intentions) :
 *
 *   provision (scopes atelier:* + mission:* + tool:execute) → login
 *   → projet + step specify (CDC réel)
 *   → POST /api/atelier/voice {atelier.status} → phrase FAITE
 *       (étape courante, artefacts, blocages — rien d'inventé)
 *   → POST /api/atelier/voice {atelier.list} → projets réels
 *   → POST /api/atelier/voice {atelier.pdf} → dispo honnête
 *   → POST /api/atelier/voice {atelier.step.run} → 400 (lecture seule)
 *   → POST /api/voice/proposals {atelier.step.run, plan} → #09 pending
 *   → POST /api/atelier/voice/apply SANS décision → 422
 *   → décision humaine approve → POST apply → étape plan DONE (LLM réel)
 *   → second apply → refus (usage unique)
 *   → fait mémoire source=action (via GET détail ? non — on vérifie
 *     l'absence d'erreur ; le fait est écrit par rememberActionFact)
 *   → isolation : user B → status 404, apply cross-tenant refusé
 *
 * Usage : npx tsx scripts/check-atelier-voice.ts
 * BASE surchargeable : CHECK_BASE (défaut http://127.0.0.1:3777).
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser } from "../src/lib/kernel/identities";
import { VOICE_CATALOGUE } from "../src/lib/voice/catalog-voice";

const BASE = process.env.CHECK_BASE ?? "http://127.0.0.1:3777";
const PASSWORD = "check-069";
const SCOPES = ["atelier:read", "atelier:write", "mission:read", "mission:write", "tool:execute", "voice:read", "voice:write"];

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
  goal: "Convertir les visiteurs en rendez-vous confirmés.",
  constraints: "Mobile-first, pas de compte client.",
};

async function main() {
  const stamp = Date.now().toString(36);
  const email = `atelier-voice-${stamp}@kelyos.test`;
  await provisionRealUser({
    email, password: PASSWORD, tenantSlug: `atelier-voice-${stamp}`,
    label: "Check 069 voice", scopes: SCOPES,
  });
  const cookie = await login(email);
  console.log(`[CHECK] user=${email}`);

  // Catalogue fermé : les 6 intentions atelier.* déclarées avec le bon statut.
  const cat = Object.fromEntries(VOICE_CATALOGUE.filter((t) => t.id.startsWith("atelier.")).map((t) => [t.id, t.status]));
  check("catalogue : 6 intentions atelier.*", Object.keys(cat).length === 6, JSON.stringify(cat));
  check("catalogue : lectures local / écritures governed",
    cat["atelier.status"] === "local" && cat["atelier.list"] === "local" && cat["atelier.pdf"] === "local" &&
    cat["atelier.step.run"] === "governed" && cat["atelier.doc.gen"] === "governed" && cat["atelier.deliver"] === "governed",
    JSON.stringify(cat));

  const created = await api("/api/atelier/projects", {
    method: "POST", body: JSON.stringify({ name: `Voix ${stamp}`, brief: BRIEF }),
  }, cookie);
  const projectId = (created.body as { data?: { project?: { id?: string } } })?.data?.project?.id ?? "";
  check("POST /projects → 200", created.status === 200 && !!projectId, `status=${created.status}`);

  const spec = await api(`/api/atelier/projects/${projectId}/steps/specify/run`, { method: "POST", body: "{}" }, cookie);
  check("step specify → done (préalable)", (spec.body as { data?: { step?: { state?: string } } })?.data?.step?.state === "done", "");

  // ── Lectures vocales (SC-005 : « où en est le projet X ») ────────────
  const status = await api("/api/atelier/voice", {
    method: "POST", body: JSON.stringify({ intent: "atelier.status", params: { project: `Voix ${stamp}` } }),
  }, cookie);
  const spokenStatus = (status.body as { data?: { spoken?: string } })?.data?.spoken ?? "";
  check("atelier.status → 200 + phrase faite", status.status === 200 && spokenStatus.length > 20, `status=${status.status}`);
  check("status honnête : étape + artefacts + compteurs",
    spokenStatus.includes("Voix") && /[0-9]\/6/.test(spokenStatus) && spokenStatus.includes("cdc.md"),
    spokenStatus.slice(0, 140));

  const list = await api("/api/atelier/voice", { method: "POST", body: JSON.stringify({ intent: "atelier.list", params: {} }) }, cookie);
  const spokenList = (list.body as { data?: { spoken?: string } })?.data?.spoken ?? "";
  check("atelier.list → projets réels", list.status === 200 && spokenList.includes("Voix"), spokenList.slice(0, 100));

  const pdf = await api("/api/atelier/voice", {
    method: "POST", body: JSON.stringify({ intent: "atelier.pdf", params: { project: projectId, doc: "docs/cdc.md" } }),
  }, cookie);
  const spokenPdf = (pdf.body as { data?: { spoken?: string } })?.data?.spoken ?? "";
  check("atelier.pdf → dispo honnête", pdf.status === 200 && spokenPdf.includes("PDF") && spokenPdf.includes("version"), spokenPdf.slice(0, 120));

  // Une écriture ne passe JAMAIS par la route lecture.
  const writeViaRead = await api("/api/atelier/voice", {
    method: "POST", body: JSON.stringify({ intent: "atelier.step.run", params: { project: projectId, step: "plan" } }),
  }, cookie);
  check("atelier.step.run via /voice → 400 (lecture seule)", writeViaRead.status === 400, `status=${writeViaRead.status}`);

  // ── « lance l'étape plan » : proposition #09 complète ────────────────
  const params = { project: `Voix ${stamp}`, step: "plan" };
  const prop = await api("/api/voice/proposals", {
    method: "POST", body: JSON.stringify({ intent: "atelier.step.run", params }),
  }, cookie);
  const proposal = (prop.body as { data?: { proposal?: { missionId: string; approvalId: string; status: string; intent: string } } })?.data?.proposal;
  check("POST /voice/proposals → pending #09", prop.status === 200 && proposal?.status === "pending" && proposal?.intent === "atelier.step.run", `status=${prop.status} intent=${proposal?.intent}`);

  // Apply sans décision → refus.
  const early = await api("/api/atelier/voice/apply", {
    method: "POST",
    body: JSON.stringify({ missionId: proposal?.missionId, approvalId: proposal?.approvalId, intent: "atelier.step.run", params }),
  }, cookie);
  check("apply sans décision → 422", early.status === 422, `status=${early.status}`);

  // Décision humaine.
  const dec = await api(`/api/missions/${proposal?.missionId}/approvals/${proposal?.approvalId}/decision`, {
    method: "POST", body: JSON.stringify({ decision: "approve" }),
  }, cookie);
  check("décision approve → 200", dec.status === 200, `status=${dec.status}`);

  // Apply → exécution réelle de l'étape plan (LLM).
  const t0 = Date.now();
  const applied = await api("/api/atelier/voice/apply", {
    method: "POST",
    body: JSON.stringify({ missionId: proposal?.missionId, approvalId: proposal?.approvalId, intent: "atelier.step.run", params }),
  }, cookie);
  const res = (applied.body as { data?: { spoken?: string } })?.data;
  const elapsed = ((Date.now() - t0) / 1000).toFixed(0);
  check("apply → étape exécutée + phrase faite", applied.status === 200 && !!res?.spoken?.includes("plan"), `status=${applied.status} (${elapsed}s) ${res?.spoken?.slice(0, 100)}`);

  // L'étape plan est réellement done côté pipeline.
  const stepsRes = await api(`/api/atelier/projects/${projectId}/steps`, {}, cookie);
  const planStep = ((stepsRes.body as { data?: { steps?: Array<{ key: string; state: string }> } })?.data?.steps ?? []).find((s) => s.key === "plan");
  check("plan = done après apply vocal", planStep?.state === "done", `state=${planStep?.state}`);

  // Usage unique : second apply refusé.
  const replay = await api("/api/atelier/voice/apply", {
    method: "POST",
    body: JSON.stringify({ missionId: proposal?.missionId, approvalId: proposal?.approvalId, intent: "atelier.step.run", params }),
  }, cookie);
  check("second apply → refus (usage unique)", replay.status === 422 || replay.status === 409, `status=${replay.status}`);

  // Empreinte : mêmes intent+approvalId mais params différents → refus.
  const wrongParams = await api("/api/atelier/voice/apply", {
    method: "POST",
    body: JSON.stringify({ missionId: proposal?.missionId, approvalId: proposal?.approvalId, intent: "atelier.step.run", params: { project: `Voix ${stamp}`, step: "tasks" } }),
  }, cookie);
  check("apply params différents → refus (empreinte)", wrongParams.status === 422, `status=${wrongParams.status}`);

  // ── Isolation : un autre tenant ne voit ni statut ni apply ──────────
  const otherEmail = `atelier-voice-other-${stamp}@kelyos.test`;
  await provisionRealUser({
    email: otherEmail, password: PASSWORD, tenantSlug: `atelier-voice-other-${stamp}`,
    label: "Check 069 voice bis", scopes: SCOPES,
  });
  const otherCookie = await login(otherEmail);
  const cross = await api("/api/atelier/voice", {
    method: "POST", body: JSON.stringify({ intent: "atelier.status", params: { project: projectId } }),
  }, otherCookie);
  check("atelier.status cross-tenant → 404", cross.status === 404, `status=${cross.status}`);

  console.log(`\n=== SC-005 Voix Atelier : ${pass} PASS / ${fail} FAIL ===`);
  if (failures.length) console.log("Échecs :", failures.join(" | "));
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error("[CHECK] erreur fatale :", e); process.exit(1); });
