/**
 * Kelyos — Phase 4 · Campagne B/C : cockpit gouverné de bout en bout (HTTP + Neon).
 *
 * Prouve le parcours réellement approuvé :
 *   cockpit → session démo (cookie HttpOnly) → BFF → kernel → outil RÉEL
 *   → persistance kernel_missions → relecture → révocation.
 *
 * Campagne B (intégration + persistance) et Campagne C (sécurité / adversarial)
 * sont regroupées dans un seul harnais reproductible car elles partagent le même
 * parcours ; chaque assertion est étiquetée B ou C.
 *
 * Le cookie est géré MANUELLEMENT (undici/fetch natif ne stocke pas les cookies) :
 * on extrait la valeur `kelyos_session` de Set-Cookie et on la renvoie via l'en-tête
 * `Cookie`. Aucun bearer n'est manipulé par le « navigateur » simulé — seul le cookie
 * circule, exactement comme dans cockpitClient.ts.
 *
 * Prérequis : serveur de dev en marche (KELYOS_DEMO_ENABLED=1) + Neon de dev.
 *   BASE_URL              (défaut http://localhost:3000)
 *   KELYOS_DEMO_TOKEN     (bearer d'un AUTRE tenant, pour l'isolation inter-tenant)
 *   FOREIGN_B_MISSION     (id d'une mission du tenant B, attendue 404 via cookie démo)
 */
const BASE = process.env.BASE_URL || "http://localhost:3000";
const TOKEN_A = process.env.KELYOS_DEMO_TOKEN || "";
const FOREIGN_B_MISSION = process.env.FOREIGN_B_MISSION || "";
const COOKIE = "kelyos_session";

let pass = 0;
let fail = 0;
const results = [];

function check(name, cond, detail) {
  if (cond) {
    pass++;
    results.push(`  PASS  ${name}`);
  } else {
    fail++;
    results.push(`  FAIL  ${name}${detail ? " :: " + detail : ""}`);
  }
}

/** Parse the raw token out of a Set-Cookie header value. */
function extractCookie(setCookieArr) {
  for (const c of setCookieArr || []) {
    const m = new RegExp(`${COOKIE}=([^;]+)`).exec(c);
    if (m) return m[1];
  }
  return null;
}

/** Low-level fetch that does NOT auto-handle cookies; caller passes/reads them. */
async function call(method, path, { cookie, bearer, body, headers: extra = {} } = {}) {
  const headers = { ...extra };
  if (cookie) headers["cookie"] = cookie;
  if (bearer) headers["authorization"] = `Bearer ${bearer}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON */
  }
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie")].filter(Boolean);
  return { status: res.status, corr: res.headers.get("x-kelyos-correlation-id"), json, text, setCookies };
}

const leakRe = /KELYOS_RUNTIME_SECRET|tokenHash|BEGIN (RSA|PRIVATE)|password|at .*\.ts:\d+/;

async function main() {
  check("setup · BASE accessible", !!BASE, `BASE=${BASE}`);
  check("setup · tokens isolation présents", !!TOKEN_A && !!FOREIGN_B_MISSION, "KELYOS_DEMO_TOKEN / FOREIGN_B_MISSION requis");

  // ── B1 · émission de session : bon cookie, aucun bearer dans le corps ──────────
  const mint = await call("POST", "/api/session");
  check("B · POST /api/session → 200", mint.status === 200, `status=${mint.status}`);
  check("B · réponse corrélée + enveloppe ok", mint.status === 200 && mint.json?.ok === true && !!mint.corr, `corr=${mint.corr}`);
  const raw = extractCookie(mint.setCookies);
  check("B · cookie de session émis", !!raw, `setCookie=${JSON.stringify(mint.setCookies)}`);
  const sc = (mint.setCookies.find((c) => c.includes(`${COOKIE}=`)) || "").toLowerCase();
  check("C · cookie HttpOnly", sc.includes("httponly"), sc);
  check("C · cookie SameSite=lax", sc.includes("samesite=lax"), sc);
  check("C · cookie Path=/", sc.includes("path=/"), sc);
  check("C · cookie Max-Age borné (>0)", /max-age=\d+/.test(sc) && parseInt(/max-age=(\d+)/.exec(sc)?.[1] || "0", 10) > 0 && parseInt(/max-age=(\d+)/.exec(sc)?.[1] || "0", 10) <= 1800, sc);
  const cookie = raw ? `${COOKIE}=${raw}` : "";
  check("C · aucun bearer/jeton dans le corps JSON", !mint.text.includes(raw || "\u0000") && !/bearer/i.test(mint.text), mint.text.slice(0, 160));
  check("B · identité démo nommée côté serveur (cockpit-demo)", mint.json?.data?.principal === "cockpit-demo", JSON.stringify(mint.json?.data));

  // ── B2 · création d'une mission gouvernée via le BFF (cookie → resolveAuth) ─────
  const key = `camp4-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const create = await call("POST", "/api/cockpit/missions", { cookie, body: { request: "Phase 4 · faits système réels", idempotencyKey: key } });
  check("B · POST /api/cockpit/missions → 200", create.status === 200, `status=${create.status} body=${create.text.slice(0, 160)}`);
  const missionId = create.json?.data?.mission?.id;
  check("B · mission créée → état `queued`", create.json?.data?.mission?.state === "queued", `state=${create.json?.data?.mission?.state}`);

  // ── B3 · idempotence : même clé → même mission, pas de doublon ─────────────────
  const replay = await call("POST", "/api/cockpit/missions", { cookie, body: { request: "Phase 4 · faits système réels", idempotencyKey: key } });
  check("B · re-soumission idempotente → même id (pas de doublon)", replay.json?.data?.mission?.id === missionId, `${replay.json?.data?.mission?.id} vs ${missionId}`);

  // ── B4 · exécution RÉELLE d'un outil autorisé (system.info) ─────────────────────
  const exec = await call("POST", `/api/cockpit/missions/${missionId}/execute`, { cookie, body: { tool: "system.info" } });
  const em = exec.json?.data?.mission;
  check("B · execute system.info → 200", exec.status === 200, `status=${exec.status} body=${exec.text.slice(0, 200)}`);
  check("B · mission `completed` confirmée par le serveur", em?.state === "completed", `state=${em?.state}`);
  check("B · résultat marqué RÉEL + audit outil", em?.result?.audit?.real === true && em?.result?.audit?.tool === "system.info", JSON.stringify(em?.result?.audit));
  check("B · sortie réelle = faits système Node (plateforme + version)", typeof em?.result?.output?.platform === "string" && /^v\d+/.test(em?.result?.output?.nodeVersion || ""), JSON.stringify(em?.result?.output));

  // ── B5 · persistance + relecture par une REQUÊTE DISTINCTE ──────────────────────
  const reread = await call("GET", `/api/cockpit/missions/${missionId}`, { cookie });
  const rm = reread.json?.data?.mission;
  check("B · résultat relu via nouvelle requête (persisté Neon)", rm?.state === "completed" && rm?.result?.output?.platform === em?.result?.output?.platform, `state=${rm?.state}`);
  const hist = await call("GET", `/api/cockpit/missions/${missionId}?history=1`, { cookie });
  const types = (hist.json?.data?.events ?? []).map((e) => e.type);
  check("B · journal créé→démarré→terminé", ["created", "started", "completed"].every((t) => types.includes(t)), types.join(","));

  // ── C1 · double exécution sur mission terminale → 409 ──────────────────────────
  const again = await call("POST", `/api/cockpit/missions/${missionId}/execute`, { cookie, body: { tool: "system.info" } });
  check("C · seconde exécution (terminale) → 409", again.status === 409, `status=${again.status}`);

  // ── C2 · requête sans cookie → 401 (masquer un bouton n'autorise rien) ──────────
  const anonCreate = await call("POST", "/api/cockpit/missions", { body: { request: "anon" } });
  check("C · création sans cookie → 401", anonCreate.status === 401 && anonCreate.json?.ok === false, `status=${anonCreate.status}`);
  const anonExec = await call("POST", `/api/cockpit/missions/${missionId}/execute`, { body: { tool: "system.info" } });
  check("C · exécution sans cookie → 401", anonExec.status === 401, `status=${anonExec.status}`);
  const anonRead = await call("GET", `/api/cockpit/missions/${missionId}`);
  check("C · lecture sans cookie → 401", anonRead.status === 401, `status=${anonRead.status}`);

  // ── C3 · Origin hostile / Sec-Fetch-Site cross-site sur mutation → 403 ──────────
  const evilOrigin = await call("POST", "/api/cockpit/missions", { cookie, body: { request: "csrf" }, headers: { origin: "https://evil.example" } });
  check("C · Origin hostile sur création → 403", evilOrigin.status === 403, `status=${evilOrigin.status}`);
  const crossSite = await call("POST", "/api/cockpit/missions", { cookie, body: { request: "csrf" }, headers: { "sec-fetch-site": "cross-site" } });
  check("C · Sec-Fetch-Site cross-site → 403", crossSite.status === 403, `status=${crossSite.status}`);

  // ── C4 · champs client injectés ignorés (tenantId/principalId/scopes) ───────────
  const injected = await call("POST", "/api/cockpit/missions", {
    cookie,
    body: { request: "injection", tenantId: "kelyos-demo", principalId: "attacker", scopes: ["admin"], role: "admin", idempotencyKey: `inj-${Date.now()}` },
  });
  const injId = injected.json?.data?.mission?.id;
  const injOwn = await call("GET", `/api/cockpit/missions/${injId}`, { cookie });
  // Le BFF cockpit ignore l'en-tête authorization (cookie only) → un bearer étranger n'y
  // a jamais accès (401). La preuve d'isolation passe par la route RUNTIME (bearer) :
  const injForeign = await call("GET", `/api/runtime/missions/${injId}`, { bearer: TOKEN_A });
  check("C · BFF cockpit ignore un bearer étranger (cookie-only) → 401", injOwn.status === 200 && (await call("GET", `/api/cockpit/missions/${injId}`, { bearer: TOKEN_A })).status === 401, `cookie=${injOwn.status}`);
  check("C · mission injectée reste lisible par le cookie démo (tenant serveur)", injOwn.status === 200, `status=${injOwn.status}`);
  check("C · tenantId/principalId injectés IGNORÉS (invisible pour tenant A via runtime → 404)", injForeign.status === 404, `status=${injForeign.status}`);

  // ── C5 · isolation inter-tenant : mission d'un autre tenant → 404 (non-divulgation)
  const cross = await call("GET", `/api/cockpit/missions/${FOREIGN_B_MISSION}`, { cookie });
  check("C · lecture mission tenant B via cookie démo → 404", cross.status === 404, `status=${cross.status}`);

  // ── C6 · échecs honnêtes avant/pendant dispatch (jamais de faux succès) ─────────
  const uq = await call("POST", "/api/cockpit/missions", { cookie, body: { request: "unknown tool", idempotencyKey: `uq-${Date.now()}` } });
  const uqId = uq.json?.data?.mission?.id;
  const badTool = await call("POST", `/api/cockpit/missions/${uqId}/execute`, { cookie, body: { tool: "outil.fantome" } });
  check("C · outil inconnu → 400", badTool.status === 400, `status=${badTool.status}`);
  const uqAfter = await call("GET", `/api/cockpit/missions/${uqId}`, { cookie });
  check("C · mission reste `queued` après 400 (non bloquée en running)", uqAfter.json?.data?.mission?.state === "queued", `state=${uqAfter.json?.data?.mission?.state}`);

  const trv = await call("POST", "/api/cockpit/missions", { cookie, body: { request: "traversal", idempotencyKey: `trv-${Date.now()}` } });
  const trvId = trv.json?.data?.mission?.id;
  const trvExec = await call("POST", `/api/cockpit/missions/${trvId}/execute`, { cookie, body: { tool: "project.analyze", args: { subpath: "../../../../Windows" } } });
  const trvM = trvExec.json?.data?.mission;
  check("C · traversée de chemin → mission `failed` (jamais completed)", trvM?.state === "failed", `state=${trvM?.state}`);
  check("C · échec porte une erreur structurée (invalid_input)", trvM?.error?.code === "invalid_input", JSON.stringify(trvM?.error));
  check("C · aucun résultat produit sur un échec", trvM?.result == null, JSON.stringify(trvM?.result));

  // ── B6 · logout : révocation persistée, puis refus avec l'ancien jeton ──────────
  const oldCookie = cookie;
  const logout = await call("DELETE", "/api/session", { cookie, headers: { origin: BASE } });
  check("B · DELETE /api/session → 200 révoqué", logout.status === 200 && logout.json?.data?.revoked === true, `status=${logout.status} body=${logout.text.slice(0, 120)}`);
  const cleared = (logout.setCookies.find((c) => c.includes(`${COOKIE}=`)) || "").toLowerCase();
  check("B · cookie purgé (Max-Age=0 ou vide)", /max-age=0/.test(cleared) || `${COOKIE}=;`.test(cleared) || `${COOKIE}=`.test(cleared), cleared || JSON.stringify(logout.setCookies));
  const afterRevoke = await call("GET", `/api/cockpit/missions/${missionId}`, { cookie: oldCookie });
  check("B · accès refusé après révocation → 401 (session révoquée en base)", afterRevoke.status === 401, `status=${afterRevoke.status}`);

  // ── C7 · absence de secret/stack dans TOUTES les réponses observées ─────────────
  const allText = [mint, create, replay, exec, reread, hist, again, anonCreate, anonExec, anonRead, evilOrigin, crossSite, injected, injForeign, cross, badTool, trvExec, logout, afterRevoke].map((r) => r.text || "").join("\n");
  check("C · aucun secret/bearer/stack dans les réponses", !leakRe.test(allText), (leakRe.exec(allText) || [""])[0]);

  console.log(results.join("\n"));
  console.log(`\nCAMPAGNE B/C · COCKPIT GOUVERNÉ (HTTP + Neon) · PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("CAMPAGNE_BCOCKPIT_CRASH", err);
  process.exit(1);
});
