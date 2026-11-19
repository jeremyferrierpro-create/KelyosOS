/**
 * Preuve live specs/067 — voix clonées/design VoiceStudio, chaîne #09
 * complète contre le serveur réel (:3777) et VoiceStudio réel (:3900).
 *
 *   status → profiles → register « kelyos 1 » (attestation own_voice)
 *   → library → speak vs-e503955b → isolation tenant → deny/rejeu
 *   → clone.create complet (stage → #09 → apply → revoke → delete distant)
 *
 * Effets réels : un profil VoiceStudio jetable « Test Clone 067 » est
 * créé puis SUPPRIMÉ en fin de preuve ; « kelyos 1 » est attesté
 * own_voice (consentement propriétaire recueilli le 17/11) et reste
 * enregistré — c'est le but.
 */
import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { readFileSync } from "node:fs";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";

const BASE = "http://127.0.0.1:3777";
const VS = "http://127.0.0.1:3900";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };

async function api(path: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${path}`, { ...opts, headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) } });
  const ct = res.headers.get("content-type") ?? "";
  const body = ct.includes("json") ? await res.json().catch(() => null) : await res.arrayBuffer().catch(() => null);
  return { status: res.status, body, headers: res.headers };
}
async function login(email: string, pw: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  return r.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
}
async function decide(cookie: string, missionId: string, approvalId: string, decision: "approve" | "deny") {
  return api(`/api/missions/${missionId}/approvals/${approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision }) }, cookie);
}
/** Proposition #09 VoiceStudio → décision → apply. Retourne le résultat apply. */
async function governedVs(cookie: string, params: Record<string, unknown>, decision: "approve" | "deny" = "approve") {
  const prop = await api("/api/voice/voicestudio/proposals", { method: "POST", body: JSON.stringify(params) }, cookie);
  const p = prop.body?.data?.proposal ?? prop.body?.proposal;
  if (prop.status !== 200 || !p) return { stage: "proposal", status: prop.status, body: prop.body };
  const dec = await decide(cookie, p.missionId, p.approvalId, decision);
  if (decision === "deny") return { stage: "decision", status: dec.status, body: dec.body, approvalId: p.approvalId };
  if (dec.status !== 200) return { stage: "decision", status: dec.status, body: dec.body };
  const apply = await api("/api/voice/voicestudio/apply", { method: "POST", body: JSON.stringify({ approvalId: p.approvalId, ...params }) }, cookie);
  return { stage: "apply", status: apply.status, body: apply.body?.data ?? apply.body, approvalId: p.approvalId };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `vs-${stamp}@kelyos.test`, pw = `pw-${stamp}-V!`;
  const scopes = [...DEFAULT_REAL_USER_SCOPES, "mission:write", "voice:write", "voice:read", "tool:execute"];
  await provisionRealUser({ email, password: pw, tenantSlug: `vs-${stamp}`, label: "vs", scopes });
  const cookie = (await login(email, pw)) ?? "";
  check("login + scopes voice:write/mission:write", !!cookie);

  // ── 1. Sonde service ──
  const st = await api("/api/voice/voicestudio/status", {}, cookie);
  const stBody = st.body?.data ?? st.body;
  check("status → connected omnivoice", st.status === 200 && stBody?.state === "connected" && stBody?.engine === "omnivoice", JSON.stringify(stBody));

  // ── 2. Inventaire profils VoiceStudio ──
  const prof = await api("/api/voice/voicestudio/profiles", {}, cookie);
  const profs = (prof.body?.data ?? prof.body)?.profiles ?? [];
  const kelyos1 = profs.find((p: any) => p.id === "e503955b");
  check("profiles → kelyos 1 listé", prof.status === 200 && !!kelyos1, `count=${profs.length}`);
  check("kelyos 1 kind=clone", kelyos1?.kind === "clone", `kind=${kelyos1?.kind}`);

  // ── 3. register kelyos 1 : #09 → attestation own_voice → apply ──
  const regParams = {
    action: "register", profileId: "e503955b",
    consentBasis: "own_voice",
    consentText: "Consentement du propriétaire recueilli le 17/11/2026 — sa propre voix.",
  };
  const reg = await governedVs(cookie, regParams);
  check("register kelyos 1 → apply ok", reg.stage === "apply" && reg.status === 200 && reg.body?.ok === true, `stage=${reg.stage} status=${reg.status} ${JSON.stringify(reg.body?.error ?? reg.body?.result ?? "")}`);
  check("voiceKey = vs-e503955b", reg.body?.result?.voiceKey === "vs-e503955b", `vk=${reg.body?.result?.voiceKey}`);

  // Vérif : le profil VS porte maintenant la trace d'attestation.
  const prof2 = await api("/api/voice/voicestudio/profiles", {}, cookie);
  const kelyos1b = ((prof2.body?.data ?? prof2.body)?.profiles ?? []).find((p: any) => p.id === "e503955b");
  check("attestation tracée dans VoiceStudio", !!(kelyos1b?.consentAttestedAt || kelyos1b?.verifiedOwnVoice || kelyos1b?.consentBasis), JSON.stringify({ b: kelyos1b?.consentBasis, v: kelyos1b?.verifiedOwnVoice, t: kelyos1b?.consentAttestedAt }));
  check("kelyos 1 enregistré dans le registre", kelyos1b?.registered?.voiceKey === "vs-e503955b" && kelyos1b?.registered?.status === "active", JSON.stringify(kelyos1b?.registered));

  // Rejeu approvalId → 409
  if (reg.stage === "apply" && reg.approvalId) {
    const replay = await api("/api/voice/voicestudio/apply", { method: "POST", body: JSON.stringify({ approvalId: reg.approvalId, ...regParams }) }, cookie);
    check("approvalId consommé → 409", replay.status === 409, `status=${replay.status}`);
  }

  // ── 4. library : voix externe exposée disponible ──
  const lib = await api("/api/voice/library", {}, cookie);
  const libBody = lib.body?.data ?? lib.body;
  const vsVoice = (libBody?.voices ?? []).find((v: any) => v.id === "vs-e503955b");
  check("library → vs-e503955b présente+dispo", !!vsVoice && vsVoice.available === true && vsVoice.engine === "voicestudio", JSON.stringify(vsVoice));
  check("library → bloc voicestudio connected", libBody?.voicestudio?.state === "connected", libBody?.voicestudio?.state);

  // ── 5. Synthèse réelle via /api/voice/speak ──
  const sp = await api("/api/voice/speak", { method: "POST", body: JSON.stringify({ voice: "vs-e503955b", text: "Bonjour, ceci est une preuve de voix clonée." }) }, cookie);
  const wav = sp.body as ArrayBuffer;
  const head = wav instanceof ArrayBuffer ? Array.from(new Uint8Array(wav.slice(0, 4))) : [];
  const isRiff = head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46;
  check("speak vs-e503955b → WAV réel", sp.status === 200 && isRiff && wav.byteLength > 1000, `status=${sp.status} bytes=${wav.byteLength}`);

  // ── 6. Isolation : un autre tenant ne voit ni n'utilise la voix ──
  const email2 = `vs2-${stamp}@kelyos.test`, pw2 = `pw-${stamp}-W!`;
  await provisionRealUser({ email: email2, password: pw2, tenantSlug: `vs2-${stamp}`, label: "vs2", scopes });
  const cookie2 = (await login(email2, pw2)) ?? "";
  const lib2 = await api("/api/voice/library", {}, cookie2);
  const lib2Body = lib2.body?.data ?? lib2.body;
  check("autre tenant : voix absente de library", !(lib2Body?.voices ?? []).some((v: any) => v.id === "vs-e503955b"));
  const sp2 = await api("/api/voice/speak", { method: "POST", body: JSON.stringify({ voice: "vs-e503955b", text: "test" }) }, cookie2);
  check("autre tenant : speak vs-* → refus", sp2.status === 403 || sp2.status === 404 || sp2.status === 400, `status=${sp2.status}`);

  // ── 7. deny → apply refusé ; register sans basis → 400 proposition ──
  const denyProp = await api("/api/voice/voicestudio/proposals", { method: "POST", body: JSON.stringify({ action: "design.create", name: "Design Refusé", instruct: "test" }) }, cookie);
  const dp = denyProp.body?.data?.proposal ?? denyProp.body?.proposal;
  check("proposition design.create créée", denyProp.status === 200 && !!dp?.approvalId);
  if (dp?.approvalId) {
    await decide(cookie, dp.missionId, dp.approvalId, "deny");
    const applyDenied = await api("/api/voice/voicestudio/apply", { method: "POST", body: JSON.stringify({ approvalId: dp.approvalId, action: "design.create", name: "Design Refusé", instruct: "test" }) }, cookie);
    check("deny → apply refusé (409)", applyDenied.status === 409, `status=${applyDenied.status}`);
  }
  const noBasis = await api("/api/voice/voicestudio/proposals", { method: "POST", body: JSON.stringify({ action: "register", profileId: "e503955b" }) }, cookie);
  check("register clone sans consentBasis → 400", noBasis.status === 400, `status=${noBasis.status}`);

  // ── 8. clone.create de bout en bout (audio stagé = WAV synthétique de preuve) ──
  const wavFile = readFileSync("scripts/tmp-vs-test.wav");
  const fd = new FormData();
  fd.append("audio", new Blob([wavFile], { type: "audio/wav" }), "reference.wav");
  const stage = await fetch(`${BASE}/api/voice/voicestudio/stage`, { method: "POST", headers: { cookie: `kelyos_session=${cookie}` }, body: fd });
  const stageJson = await stage.json().catch(() => null);
  const staged = (stageJson?.data ?? stageJson)?.staged;
  check("stage audio → stagingId+sha256", stage.status === 200 && !!staged?.stagingId && /^[0-9a-f]{64}$/.test(staged?.sha256 ?? ""), `status=${stage.status}`);

  let cloneVoiceKey = "";
  if (staged) {
    const clone = await governedVs(cookie, {
      action: "clone.create",
      stagingId: staged.stagingId,
      refSha256: staged.sha256,
      name: `Test Clone 067 ${stamp}`,
      refText: "Bonjour, ceci est un test de synthèse vocale.",
      language: "fr",
      consentBasis: "own_voice",
      consentText: "Audio synthétique de test — clone de preuve, supprimé en fin de test.",
    });
    check("clone.create → apply ok", clone.stage === "apply" && clone.status === 200 && clone.body?.ok === true, `stage=${clone.stage} status=${clone.status} ${JSON.stringify(clone.body?.error ?? clone.body?.result ?? "")}`);
    cloneVoiceKey = clone.body?.result?.voiceKey ?? "";
    check("clone voiceKey vs-*", /^vs-[A-Za-z0-9_-]{4,64}$/.test(cloneVoiceKey), `vk=${cloneVoiceKey}`);

    // speak court sur la voix clonée (preuve de synthèse clone) — optionnel si trop lent
    if (cloneVoiceKey) {
      const spc = await api("/api/voice/speak", { method: "POST", body: JSON.stringify({ voice: cloneVoiceKey, text: "Test." }) }, cookie);
      const cwav = spc.body as ArrayBuffer;
      const chead = cwav instanceof ArrayBuffer ? Array.from(new Uint8Array(cwav.slice(0, 4))) : [];
      check("speak clone → WAV", spc.status === 200 && chead[0] === 0x52, `status=${spc.status} bytes=${cwav?.byteLength ?? 0}`);
    }

    // ── 9. revoke → suppression distante ──
    if (cloneVoiceKey) {
      const rev = await governedVs(cookie, { action: "revoke", voiceKey: cloneVoiceKey });
      check("revoke → apply ok + remoteDeleted", rev.stage === "apply" && rev.status === 200 && rev.body?.ok === true && rev.body?.result?.remoteDeleted === true, `status=${rev.status} ${JSON.stringify(rev.body?.result ?? rev.body?.error ?? "")}`);
      // La voix révoquée ne synthétise plus
      const spRev = await api("/api/voice/speak", { method: "POST", body: JSON.stringify({ voice: cloneVoiceKey, text: "test" }) }, cookie);
      check("voix révoquée → speak refusé", spRev.status === 403 || spRev.status === 404, `status=${spRev.status}`);
      // Et le profil distant a disparu
      const profsAfter = await api("/api/voice/voicestudio/profiles", {}, cookie);
      const gone = !((profsAfter.body?.data ?? profsAfter.body)?.profiles ?? []).some((p: any) => p.id === clone.body?.result?.profileId);
      check("profil distant supprimé", gone);
    }
  }

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error("FATAL", e); process.exit(1); });
