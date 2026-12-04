/**
 * Sonde live spec 060 T066 — preuves par domaine des actions vocales.
 *
 * Rejoue la BOUCLE vocale gouvernée sans microphone : chaque intention
 * passe par les mêmes appels que VoicePanel —
 *   lecture  : GET gouverné de la route domaine (scopes *:read re-jugés) ;
 *   écriture : POST /api/voice/proposals (mission #09) →
 *              POST /api/missions/{id}/approvals/{aid}/decision « approve » →
 *              POST gouverné avec approvalId → relecture GET (persistance).
 * L'énoncé STT→intention est couvert par intent-router.test.ts + E2E ;
 * cette sonde prouve le substrat métier + le consentement #09.
 *
 * Domaines : agenda (calendar.list / calendar.event.create),
 *            CRM (crm.contact.list / crm.contact.create).
 *
 * Usage : npx tsx scripts/check-voice-domains.ts  (next dev requis)
 */
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
import { provisionRealUser } from "../src/lib/kernel/identities";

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
  return { status: res.status, body: await res.json().catch(() => null) as any };
}

/** Boucle #09 complète : proposition → décision approve → retour ids. */
async function approve(cookie: string, intent: string, params: Record<string, string>) {
  const prop = await api("/api/voice/proposals", { method: "POST", body: JSON.stringify({ intent, params }) }, cookie);
  const p = prop.body?.data?.proposal ?? prop.body?.proposal;
  if (!p?.missionId || !p?.approvalId) return { ok: false as const, reason: `proposition: HTTP ${prop.status} ${JSON.stringify(prop.body)?.slice(0, 120)}` };
  const dec = await api(`/api/missions/${p.missionId}/approvals/${p.approvalId}/decision`,
    { method: "POST", body: JSON.stringify({ decision: "approve" }) }, cookie);
  if (dec.status >= 400) return { ok: false as const, reason: `decision: HTTP ${dec.status}` };
  return { ok: true as const, approvalId: p.approvalId as string, summary: p.summary as string };
}

async function main() {
  const stamp = Date.now().toString(36);
  const email = `voice-domains-${stamp}@kelyos.test`;
  const pw = `pw-${stamp}-O!`;
  await provisionRealUser({
    email, password: pw, tenantSlug: `vd-${stamp}`, label: "voice-domains",
    scopes: ["identity:read", "mission:read", "mission:write", "notification:read",
      "voice:read", "voice:write", "mail:read", "mail:write", "crm:read", "crm:write",
      "tool:execute"], // decision #09 exige mission:write ET tool:execute
  });
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: pw }),
  });
  const cookie = login.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
  check("login session domaines", !!cookie, `status=${login.status}`);
  if (!cookie) { console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`); process.exit(1); }

  // ── Lectures (même route que executeVoiceRead) ──
  const agenda = await api("/api/calendar", {}, cookie);
  check("agenda : GET /api/calendar 200", agenda.status === 200, `status=${agenda.status}`);
  const contacts = await api("/api/crm/contacts", {}, cookie);
  check("contacts : GET /api/crm/contacts 200", contacts.status === 200, `status=${contacts.status}`);

  // ── Écriture agenda : #09 → approve → POST /api/calendar → relecture ──
  const title = `RDV sonde ${stamp}`;
  const start = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 16);
  const ap1 = await approve(cookie, "calendar.event.create", { title, start });
  check("agenda : proposition #09 créée", ap1.ok, ap1.ok ? ap1.summary : ap1.reason);
  if (ap1.ok) {
    const w = await api("/api/calendar", {
      method: "POST",
      body: JSON.stringify({ op: "create", confirmed: true, title, startAt: start, approvalId: ap1.approvalId }),
    }, cookie);
    check("agenda : création approuvée 200", w.status === 200, `status=${w.status} ${JSON.stringify(w.body)?.slice(0, 100)}`);
    const re = await api("/api/calendar", {}, cookie);
    const evts = re.body?.data?.events ?? re.body?.events ?? [];
    check("agenda : événement relu (persisté)", Array.isArray(evts) && evts.some((e: any) => e.title === title), `n=${evts.length}`);
  }

  // ── Écriture CRM : #09 → approve → POST /api/crm/contacts → relecture ──
  const name = `Contact sonde ${stamp}`;
  const ap2 = await approve(cookie, "crm.contact.create", { name, email: `c-${stamp}@kelyos.test` });
  check("crm : proposition #09 créée", ap2.ok, ap2.ok ? ap2.summary : ap2.reason);
  if (ap2.ok) {
    const w = await api("/api/crm/contacts", {
      method: "POST",
      body: JSON.stringify({ name, email: `c-${stamp}@kelyos.test`, approvalId: ap2.approvalId }),
    }, cookie);
    check("crm : création approuvée 200", w.status === 200, `status=${w.status} ${JSON.stringify(w.body)?.slice(0, 100)}`);
    const re = await api("/api/crm/contacts", {}, cookie);
    const rows = re.body?.data?.contacts ?? re.body?.contacts ?? [];
    check("crm : contact relu (persisté)", Array.isArray(rows) && rows.some((c: any) => c.name === name), `n=${rows.length}`);
  }

  console.log(`\n=== ${pass} PASS / ${fail} FAIL ===`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("SONDE_ERREUR", e); process.exit(1); });
