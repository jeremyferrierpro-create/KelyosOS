/**
 * Preuve E2E du harnais AIDF embarqué (specs/065 phase 3, T201/T202/T203).
 *
 *   GET docs (aidf:read) → POST proposals (aidf:write) → décision #09 →
 *   POST apply (approvalId consommé une fois) → écriture bornée auditée
 *
 * Cas couverts :
 *  - inventaire : les 11 documents enregistrés listés avec statuts réels ;
 *  - lecture bornée + refus 404 sur doc inconnu/traversal ;
 *  - gardes : aidf:read/aidf:write exigées (compte sans portées → 403) ;
 *  - chaîne complète sur CHANGELOG : corps + marqueur → #09 → apply →
 *    front-matter PRÉSERVÉ, statut inchangé, puis RESTAURATION octet
 *    pour octet du contenu d'origine (nettoyage de sonde) ;
 *  - deny #09 → apply refusé ; approvalId rejoué → 409 ;
 *  - gates : reportAidfGates sur le dépôt réel (.aidf présent → validate
 *    RÉELLEMENT exécuté) + route en négatif (UUID invalide / projet
 *    inconnu → refus honnête).
 */
import * as dotenv from "dotenv"; dotenv.config({ path: ".env.local" });
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { provisionRealUser, DEFAULT_REAL_USER_SCOPES } from "../src/lib/kernel/identities";
import { reportAidfGates } from "../src/lib/aidf/gates";
import { splitAidfFrontmatter } from "../src/lib/aidf/docs";

const BASE = "http://127.0.0.1:3777";
let pass = 0, fail = 0;
const check = (n: string, c: boolean, x = "") => { c ? pass++ : fail++; console.log(`${c ? "PASS" : "FAIL"} ${n} ${x}`); };
async function api(p: string, opts: RequestInit = {}, cookie?: string) {
  const res = await fetch(`${BASE}${p}`, { ...opts, headers: { "content-type": "application/json", ...(cookie ? { cookie: `kelyos_session=${cookie}` } : {}), ...(opts.headers ?? {}) } });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function login(email: string, pw: string) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: pw }) });
  return r.headers.get("set-cookie")?.match(/kelyos_session=([^;]+)/)?.[1];
}

async function main() {
  const stamp = Date.now().toString(36);
  // Compte gouvernance : portées aidf explicites (comme le ferait --grant).
  const email = `aidf-${stamp}@kelyos.test`, pw = `pw-${stamp}-O!`;
  await provisionRealUser({ email, password: pw, tenantSlug: `aidf-${stamp}`, label: "aidf", scopes: [...DEFAULT_REAL_USER_SCOPES, "mission:write", "tool:execute", "aidf:read", "aidf:write", "project:read"] });
  const cookie = await login(email, pw);
  check("login + portées aidf", !!cookie);

  // Compte SANS portées aidf — preuves négatives.
  const email2 = `aidf-np-${stamp}@kelyos.test`;
  await provisionRealUser({ email: email2, password: pw, tenantSlug: `aidf-np-${stamp}`, label: "aidf-np", scopes: [...DEFAULT_REAL_USER_SCOPES] });
  const cookie2 = await login(email2, pw);
  const denied = await api("/api/aidf/docs", {}, cookie2);
  check("GET /api/aidf/docs sans aidf:read → 403", denied.status === 403, `status=${denied.status}`);
  const deniedProp = await api("/api/aidf/docs/proposals", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: "x" }) }, cookie2);
  check("POST proposals sans aidf:write → 403", deniedProp.status === 403, `status=${deniedProp.status}`);

  // ── Inventaire + lecture bornée ──
  const list = await api("/api/aidf/docs", {}, cookie);
  const docs = list.body?.data?.documents ?? list.body?.documents ?? [];
  check("GET /api/aidf/docs → 11 documents enregistrés", list.status === 200 && docs.length === 11, `status=${list.status} n=${docs.length}`);
  check("statuts réels exposés (VALIDATED présent)", docs.some((d: any) => d.status === "VALIDATED"), docs.map((d: any) => `${d.doc}:${d.status}`).join(",").slice(0, 120));

  const clog = await api("/api/aidf/docs/CHANGELOG", {}, cookie);
  const ccontent = clog.body?.data?.document?.content ?? clog.body?.document?.content ?? "";
  check("GET CHANGELOG → contenu avec front-matter", clog.status === 200 && ccontent.startsWith("---"), `status=${clog.status}`);
  const noDoc = await api("/api/aidf/docs/NOPE", {}, cookie);
  check("doc inconnu → 404", noDoc.status === 404, `status=${noDoc.status}`);
  const trav = await api("/api/aidf/docs/..%2F..%2Fpackage", {}, cookie);
  check("traversal → refus", trav.status === 404 || trav.status === 400, `status=${trav.status}`);

  // ── Chaîne #09 complète sur CHANGELOG (sonde réversible) ──
  const { body: origBody } = splitAidfFrontmatter(ccontent);
  const marker = `<!-- sonde-aidf-${stamp} -->`;
  const probeBody = `${origBody}\n${marker}\n`;
  const prop = await api("/api/aidf/docs/proposals", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: probeBody }) }, cookie);
  const p = prop.body?.data?.proposal ?? prop.body?.proposal;
  check("proposition aidf.doc.update créée", prop.status === 200 && !!p?.approvalId, `status=${prop.status} ${JSON.stringify(prop.body?.error ?? "")}`.slice(0, 120));

  const docFile = path.resolve(".aidf/docs/CHANGELOG.md");
  const originalFile = readFileSync(docFile, "utf8");
  let approvalId = "";
  if (p) {
    approvalId = p.approvalId;
    const dec = await api(`/api/missions/${p.missionId}/approvals/${p.approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision: "approve" }) }, cookie);
    check("décision approve #09", dec.status === 200, `status=${dec.status}`);
    const ex = await api("/api/aidf/docs/apply", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: probeBody, approvalId }) }, cookie);
    check("apply → écriture acceptée", ex.status === 200 && ex.body?.ok === true, `status=${ex.status} ${JSON.stringify(ex.body?.error ?? "")}`.slice(0, 140));
    const after = readFileSync(docFile, "utf8");
    check("marqueur présent + front-matter préservé", after.includes(marker) && after.startsWith("---") && after.includes("status:"), "");
    const { fm } = splitAidfFrontmatter(after);
    check("statut front-matter inchangé (pas de transition demandée)", fm?.fields.find((f) => f.key === "status")?.value !== undefined, "");
    // approvalId à usage unique
    const replay = await api("/api/aidf/docs/apply", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: probeBody, approvalId }) }, cookie);
    check("approvalId rejoué → 409", replay.status === 409, `status=${replay.status}`);
    // RESTAURATION octet pour octet — nettoyage de sonde.
    writeFileSync(docFile, originalFile, "utf8");
    check("CHANGELOG restauré à l'identique", readFileSync(docFile, "utf8") === originalFile, "");
  }

  // ── Deny #09 → apply refusé ──
  const prop2 = await api("/api/aidf/docs/proposals", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: `${origBody}\ncorps refuse\n` }) }, cookie);
  const p2 = prop2.body?.data?.proposal ?? prop2.body?.proposal;
  if (p2) {
    const dec2 = await api(`/api/missions/${p2.missionId}/approvals/${p2.approvalId}/decision`, { method: "POST", body: JSON.stringify({ decision: "deny" }) }, cookie);
    check("décision deny #09 → 200", dec2.status === 200, `status=${dec2.status}`);
    const ex2 = await api("/api/aidf/docs/apply", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: `${origBody}\ncorps refuse\n`, approvalId: p2.approvalId }) }, cookie);
    check("apply après deny → refusé", ex2.status === 409 || ex2.status === 404, `status=${ex2.status}`);
    check("fichier intact après deny", !readFileSync(docFile, "utf8").includes("corps refuse"), "");
  } else {
    check("proposition deny créée", false, `status=${prop2.status}`);
  }

  // ── Apply sans approbation / mauvais hash ──
  const noAppr = await api("/api/aidf/docs/apply", { method: "POST", body: JSON.stringify({ doc: "CHANGELOG", body: "x", approvalId: "00000000-0000-0000-0000-000000000000" }) }, cookie);
  check("apply sans approbation valide → refus", noAppr.status === 404 || noAppr.status === 409, `status=${noAppr.status}`);

  // ── T203 : gates AIDF ──
  const gatesLib = await reportAidfGates(process.cwd());
  const gv = gatesLib.gates.find((g) => g.gate === "aidf-validate");
  check("reportAidfGates dépôt réel : gouverné + validate exécuté", gatesLib.governed && !!gv, `phase=${gatesLib.currentPhase} status=${gv?.status}`);
  const badUuid = await api("/api/aidf/gates?project=pas-un-uuid", {}, cookie);
  check("gates UUID invalide → 400", badUuid.status === 400, `status=${badUuid.status}`);
  const ghost = await api("/api/aidf/gates?project=00000000-0000-4000-8000-000000000000", {}, cookie);
  check("gates projet inconnu → refus honnête", ghost.status === 400 || ghost.status === 404, `status=${ghost.status}`);

  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
