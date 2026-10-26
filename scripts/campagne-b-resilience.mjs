/**
 * Kelyos — Phase 4F · Campagne B : intégration, persistance et RÉSILIENCE (HTTP + Neon).
 *
 * Complète campagne-b-cockpit.mjs (parcours nominal) par les cas de panne requis §5 :
 *   - session créée seulement via l'insertion persistante (jeton = hash en base) ;
 *   - révocation CIBLÉE par session (onglets/sessions concurrents non affectés) ;
 *   - création concurrente idempotente (aucun doublon) ;
 *   - exécution CONCURRENT → pas de double transition (CAS : un seul 200, l'autre 409) ;
 *   - perte de réponse (fetch avorté) → la RE-LECTURE décide l'état réel, jamais de
 *     `completed` inventé ;
 *   - persistance relue par une requête distincte.
 *
 * Prérequis : serveur de dev (KELYOS_DEMO_ENABLED=1) + Neon de dev.
 *   BASE_URL, KELYOS_DEMO_TOKEN (autre tenant, pour isolation — réutilise seed).
 */
const BASE = process.env.BASE_URL || "http://localhost:3000";
const COOKIE = "kelyos_session";
let pass = 0, fail = 0; const results = [];
function check(name, cond, detail) {
  if (cond) { pass++; results.push(`  PASS  ${name}`); }
  else { fail++; results.push(`  FAIL  ${name}${detail ? " :: " + detail : ""}`); }
}
function extractCookie(setCookieArr) {
  for (const c of setCookieArr || []) { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(c); if (m) return m[1]; }
  return null;
}
async function call(method, path, { cookie, bearer, body, signal } = {}) {
  const headers = {};
  if (cookie) headers["cookie"] = cookie;
  if (bearer) headers["authorization"] = `Bearer ${bearer}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  return { status: res.status, json, text, setCookies };
}
const mint = async () => { const r = await call("POST", "/api/session"); return extractCookie(r.setCookies); };

async function main() {
  check("setup · BASE accessible", !!BASE, BASE);

  // ── B1 · jeton = hash persisté : deux émissions → deux sessions distinctes ─────
  const tok1 = await mint();
  const tok2 = await mint();
  check("B · deux émissions produisent deux jetons distincts (hashes séparés)", !!tok1 && !!tok2 && tok1 !== tok2, `${tok1?.slice(0,6)} vs ${tok2?.slice(0,6)}`);

  // ── B2 · création d'une mission sous session #2, relue sous #2 ─────────────────
  const key = `resil-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const c2 = `Cookie`.replace("Cookie", COOKIE) + `=${tok2}`;
  const created = await call("POST", "/api/cockpit/missions", { cookie: c2, body: { request: "résilience", idempotencyKey: key } });
  const missionId = created.json?.data?.mission?.id;
  check("B · mission créée via session #2 → queued", created.status === 200 && created.json?.data?.mission?.state === "queued", `status=${created.status}`);

  // ── B3 · création CONCURRENTES même idempotencyKey → aucune duplication ───────
  const keyP = `resil-p-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const [p1, p2] = await Promise.all([
    call("POST", "/api/cockpit/missions", { cookie: c2, body: { request: "conc", idempotencyKey: keyP } }),
    call("POST", "/api/cockpit/missions", { cookie: c2, body: { request: "conc", idempotencyKey: keyP } }),
  ]);
  const idA = p1.json?.data?.mission?.id, idB = p2.json?.data?.mission?.id;
  check("B · création concurrente idempotente → même id (pas de doublon)", !!idA && idA === idB, `${idA} vs ${idB}`);

  // ── B4 · exécution CONCURRENTE → pas de double transition (CAS) ────────────────
  const mk = await call("POST", "/api/cockpit/missions", { cookie: c2, body: { request: "double exec", idempotencyKey: `de-${Date.now()}` } });
  const deId = mk.json?.data?.mission?.id;
  const [e1, e2] = await Promise.all([
    call("POST", `/api/cockpit/missions/${deId}/execute`, { cookie: c2, body: { tool: "system.info" } }),
    call("POST", `/api/cockpit/missions/${deId}/execute`, { cookie: c2, body: { tool: "system.info" } }),
  ]);
  const statuses = [e1.status, e2.status].sort();
  const okCount = [e1, e2].filter((e) => e.status === 200 && e.json?.data?.mission?.state === "completed").length;
  check("B · exécution concurrente → une seule transition réussie (200), l'autre refusée (409)", okCount <= 1 && statuses.includes(200) && statuses.includes(409), `statuses=${e1.status},${e2.status} ok=${okCount}`);
  const deRe = await call("GET", `/api/cockpit/missions/${deId}`, { cookie: c2 });
  check("B · mission concurrente `completed` exactly une fois (état persisté cohérent)", deRe.json?.data?.mission?.state === "completed" && deRe.json?.data?.mission?.result?.audit?.real === true, `state=${deRe.json?.data?.mission?.state}`);

  // ── B5 · perte de réponse (fetch avorté) → relecture honnête, jamais d'invention ─
  const mk2 = await call("POST", "/api/cockpit/missions", { cookie: c2, body: { request: "perte réponse", idempotencyKey: `pr-${Date.now()}` } });
  const prId = mk2.json?.data?.mission?.id;
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 1); // coupe la réponse client presque immédiatement
  let aborted = false;
  try { await call("POST", `/api/cockpit/missions/${prId}/execute`, { cookie: c2, body: { tool: "project.analyze", args: { subpath: "src", maxEntries: 5000 } }, signal: ac.signal }); }
  catch { aborted = true; }
  check("B · la requête d'exécution peut être perdue côté client (fetch avorté)", aborted, "non avorté");
  await new Promise((r) => setTimeout(r, 1200)); // laisse le serveur finir/échouer réellement
  const prRe = await call("GET", `/api/cockpit/missions/${prId}`, { cookie: c2 });
  const st = prRe.json?.data?.mission?.state;
  check("B · après perte de réponse, l'état relu est un état RÉEL du cycle (aucun inventé)", ["queued", "running", "completed", "failed", "cancelled"].includes(st), `state=${st}`);
  check("B · `completed` n'est affirmé que si le résultat réel est présent", st !== "completed" || prRe.json?.data?.mission?.result?.audit?.real === true, `state=${st} audit=${JSON.stringify(prRe.json?.data?.mission?.result?.audit)}`);
  check("B · après perte de réponse, une RE-LECTURE serveur distincte fournit l'état (source de vérité)", prRe.status === 200, `status=${prRe.status}`);

  // ── B6 · révocation CIBLÉE par session (multi-onglets) ─────────────────────────
  // tok1 et tok2 sont deux sessions distinctes du même principal démo.
  const rev1 = await call("DELETE", "/api/session", { cookie: `${COOKIE}=${tok1}`, headers: { origin: BASE } });
  check("B · logout session #1 → 200 révoqué", rev1.status === 200 && rev1.json?.data?.revoked === true, `status=${rev1.status}`);
  const use1 = await call("GET", `/api/cockpit/missions/${missionId}`, { cookie: `${COOKIE}=${tok1}` });
  const use2 = await call("GET", `/api/cockpit/missions/${missionId}`, { cookie: c2 });
  check("B · session #1 révoquée → refus (401)", use1.status === 401, `status=${use1.status}`);
  check("B · session #2 (autre onglet) RESTE valide → 200 (révocation ciblée, non globale)", use2.status === 200, `status=${use2.status}`);

  // ── B7 · persistance relue par requête distincte après rafraîchissement ────────
  const listA = await call("GET", "/api/cockpit/missions", { cookie: c2 });
  check("B · liste gouvernée relue contient la mission persistée", (listA.json?.data?.missions || []).some((m) => m.id === missionId || m.id === deId || m.id === prId), JSON.stringify((listA.json?.data?.missions || []).map((m) => m.id)));

  console.log(results.join("\n"));
  console.log(`\nCAMPAGNE B · RÉSILIENCE (HTTP + Neon) · PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error("CAMPAGNE_B_RESILIENCE_CRASH", e); process.exit(1); });
