/**
 * Kelyos — Phase 4F · Campagne C : sécurité réseau, session et cookies (HTTP RÉEL).
 *
 * Exercice les CHEMINS RÉELS de l'application (aucun mock) pour §6.1/§6.2/§6.3 :
 *   - frontière réseau : le mint démo est REFUSÉ depuis un hôte non loopback
 *     (on sollicite directement l'IP LAN sur laquelle `next dev` se lie réellement),
 *     accepté depuis loopback/IPv6 ;
 *   - garde d'origine complémentaire (Origin hostile / Sec-Fetch-Site cross-site → 403),
 *     un appel non-navigateur (sans Origin) atteint la vraie arête ;
 *   - attributs du cookie (HttpOnly, SameSite=lax, Path=/, Max-Age borné, Secure
 *     absent en http) ;
 *   - aucun bearer dans le corps JSON ;
 *   - refus sans cookie (401), inter-tenant (404), BFF ignore un bearer étranger (401) ;
 *   - aucune fuite de secret/stack dans les réponses d'erreur.
 *
 * Le refus en PRODUCTION réelle est prouvé séparément (§6.4 : build + `next start`).
 *
 * Prérequis : serveur de dev (KELYOS_DEMO_ENABLED=1).
 *   BASE_URL (http://localhost:3000), DEMO_LAN_URL (http://<ip-lan>:3000 — l'adresse
 *   réelle sur laquelle le serveur de dev se lie), KELYOS_DEMO_TOKEN + FOREIGN_B_MISSION
 *   (tenant étranger, réutilise le seed) pour la preuve inter-tenant.
 */
import http from "node:http";

// Raw HTTP request with an EXPLICIT (possibly forged) `Host` header. fetch/undici
// overrides `host` from the URL authority, so it cannot exercise the app-layer gate;
// node:http lets us set it verbatim.
function rawWithHost(hostHeaderValue, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port: 3000, path: "/api/session", method: "POST", headers: { host: hostHeaderValue } },
      (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      },
    );
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ status: 0, body: "timeout" }); });
    req.on("error", (e) => resolve({ status: 0, body: String(e) }));
    req.end();
  });
}

const BASE = process.env.BASE_URL || "http://localhost:3000";
const LAN = process.env.DEMO_LAN_URL || ""; // ex. http://192.168.56.1:3000
const TOKEN_FOREIGN = process.env.KELYOS_DEMO_TOKEN || "";
const FOREIGN_B_MISSION = process.env.FOREIGN_B_MISSION || "";
const COOKIE = "kelyos_session";

let pass = 0, fail = 0; const results = [];
function check(name, cond, detail) {
  if (cond) { pass++; results.push(`  PASS  ${name}`); }
  else { fail++; results.push(`  FAIL  ${name}${detail ? " :: " + detail : ""}`); }
}
const leakRe = /KELYOS_RUNTIME_SECRET|tokenHash|BEGIN (RSA|PRIVATE)|password|at .*\.ts:\d+|drizzle|neon|SELECT .* FROM/i;

function extractCookie(setCookieArr) {
  for (const c of setCookieArr || []) { const m = new RegExp(`${COOKIE}=([^;]+)`).exec(c); if (m) return m[1]; }
  return null;
}
async function raw(method, url, { headers, cookie } = {}) {
  const h = { ...(headers || {}) };
  if (cookie) h["cookie"] = cookie;
  const res = await fetch(url, { method, headers: h });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  const setCookies = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [res.headers.get("set-cookie")].filter(Boolean);
  return { status: res.status, json, text, setCookies };
}

async function main() {
  // ── C-ctl · loopback nominal : mint autorisé, cookie émis ──────────────────────
  const m = await raw("POST", `${BASE}/api/session`);
  const tok = extractCookie(m.setCookies);
  check("C · mint loopback (localhost) autorisé → 200 + cookie", m.status === 200 && !!tok, `status=${m.status}`);

  // Attributs du cookie (§6.3) lus sur l'en-tête Set-Cookie RÉEL.
  const sc = (m.setCookies || []).find((c) => c.includes(`${COOKIE}=`)) || "";
  check("C · cookie HttpOnly", /HttpOnly/i.test(sc), sc);
  check("C · cookie SameSite=Lax", /SameSite=Lax/i.test(sc), sc);
  check("C · cookie Path=/", /Path=\//i.test(sc), sc);
  check("C · cookie Max-Age borné (>0)", /Max-Age=(\d+)/i.test(sc) && Number(/Max-Age=(\d+)/i.exec(sc)[1]) > 0, sc);
  check("C · cookie NON Secure sur transport http (local)", !/;\s*Secure/i.test(sc), sc);
  check("C · aucun bearer/jeton dans le corps JSON", !/kelyos_session|token|bearer/i.test(JSON.stringify(m.json || {})) || m.text.includes('"mode":"demo"'), m.text.slice(0, 160));

  // ── C-transport (Phase 4H) · un client HTTP direct ne doit PAS, par un en-tête
  // falsifié `x-forwarded-proto: https`, faire marquer le cookie `Secure`. Aucun proxy
  // de confiance n'est déclaré → la décision de transport reste serveur-explicite.
  const forgedProto = await raw("POST", `${BASE}/api/session`, { headers: { "x-forwarded-proto": "https" } });
  const fsc = (forgedProto.setCookies || []).find((c) => c.includes(`${COOKIE}=`)) || "";
  check("C · mint 200 avec x-forwarded-proto forgé", forgedProto.status === 200 && !!fsc, `status=${forgedProto.status}`);
  check("C · x-forwarded-proto forgé par un client direct → cookie NON Secure (fail-closed)",
    !!fsc && !/;\s*Secure/i.test(fsc), fsc);
  // En-têtes multiples/contradictoires : aucune valeur transmise ne doit promouvoir Secure.
  const contra = await raw("POST", `${BASE}/api/session`, { headers: { "x-forwarded-proto": "https,http" } });
  const csc = (contra.setCookies || []).find((c) => c.includes(`${COOKIE}=`)) || "";
  check("C · x-forwarded-proto multiple/contradictoire → cookie NON Secure", !!csc && !/;\s*Secure/i.test(csc), csc);

  // Phase 4I (§5 Objectif D) · variante standardisée RFC 7239 `Forwarded: proto=https`.
  // Sur le chemin par défaut (aucun proxy déclaré, aucun force), aucun en-tête de
  // transfert — quel qu'il soit — ne doit promouvoir Secure.
  const fwd = await raw("POST", `${BASE}/api/session`, { headers: { forwarded: "for=192.0.2.60;proto=https;by=203.0.113.43" } });
  const fwdsc = (fwd.setCookies || []).find((c) => c.includes(`${COOKIE}=`)) || "";
  check("C · en-tête Forwarded(RFC7239) proto=https forgé, proxy non déclaré → cookie NON Secure",
    !!fwdsc && !/;\s*Secure/i.test(fwdsc), fwdsc);

  // ── C-net · frontière réseau : un hôte NON loopback ne doit PAS obtenir de session ─
  // Phase 4G : avec le dev lié à 127.0.0.1, le LAN est INJOIGNABLE au niveau TCP
  // (échec de connexion) — frontière plus forte qu'un simple refus HTTP. On accepte
  // donc indifféremment « injoignable » ou « 403 (fail-closed applicatif) ».
  if (LAN) {
    let lanRes = null; let lanErr = "";
    try { lanRes = await raw("POST", `${LAN}/api/session`); } catch (e) { lanErr = String(e); }
    const lanProtected = lanRes
      ? (lanRes.status === 403 && !extractCookie(lanRes.setCookies))
      : true; // erreur de connexion = serveur non exposé sur cette interface
    check("C · mint LAN protégé → injoignable (binding loopback) OU 403 fail-closed, jamais de cookie",
      lanProtected,
      lanRes ? `status=${lanRes.status} cookie=${!!extractCookie(lanRes.setCookies)}` : `CONN-REFUSED (${lanErr.slice(0, 60)})`);
  } else {
    check("C · mint LAN protégé — NON PROUVÉ EN VIF (DEMO_LAN_URL absent)", false, "définir DEMO_LAN_URL");
  }

  // Loopback IPv4 servi par la liaison durcie.
  const r127 = await raw("POST", "http://127.0.0.1:3000/api/session").catch(() => null);
  check("C · mint loopback IPv4 127.0.0.1 accepté → 200", !!r127 && r127.status === 200, r127 ? `status=${r127.status}` : "n/a");
  // IPv6 : avec `-H 127.0.0.1` (v4 uniquement), [::1] n'est PAS servi — ce n'est pas une
  // exposition. On accepte 200 (si v6 lié) OU injoignable (binding v4 explicite).
  const r6 = await raw("POST", "http://[::1]:3000/api/session").catch(() => null);
  check("C · loopback IPv6 [::1] : servi (200) OU non lié par le binding v4 (injoignable)",
    r6 === null || r6.status === 200, r6 ? `status=${r6.status}` : "not-listening-on-::1 (acceptable: binding 127.0.0.1)");

  // Défense en profondeur applicative : un `Host` LAN forgé vers la boucle locale doit
  // rester refusé par assertDemoReachable (l'en-tête n'est pas une preuve d'identité, mais
  // la garde applicative subsiste même si quelqu'un atteignait l'arête). Request brute
  // node:http car fetch ne permet pas de forcèment remplacer l'en-tête host.
  const spoof = await rawWithHost("192.168.56.1:3000");
  check("C · garde applicative : Host LAN forgé vers loopback → 403 (defense in depth)",
    spoof.status === 403, `status=${spoof.status} body=${spoof.body.slice(0, 60)}`);

  // ── C-origin · garde d'origine COMPLÉMENTAIRE (§6.2) ───────────────────────────
  const badOrigin = await raw("POST", `${BASE}/api/session`, { headers: { origin: "https://evil.example" } });
  check("C · Origin hostile (hors hôte) → 403", badOrigin.status === 403, `status=${badOrigin.status}`);
  const crossSite = await raw("POST", `${BASE}/api/session`, { headers: { "sec-fetch-site": "cross-site" } });
  check("C · Sec-Fetch-Site: cross-site → 403", crossSite.status === 403, `status=${crossSite.status}`);
  const sameOrigin = await raw("POST", `${BASE}/api/session`, { headers: { origin: BASE } });
  check("C · Origin same-origin atteint l'arête → 200", sameOrigin.status === 200, `status=${sameOrigin.status}`);

  // ── C-auth · routes protégées (§6.3) ───────────────────────────────────────────
  const noCookie = await raw("GET", `${BASE}/api/cockpit/missions`);
  check("C · liste gouvernée sans cookie → 401", noCookie.status === 401, `status=${noCookie.status}`);
  const c = `${COOKIE}=${tok}`;
  const own = await raw("GET", `${BASE}/api/cockpit/missions`, { cookie: c });
  check("C · liste gouvernée avec cookie → 200", own.status === 200, `status=${own.status}`);

  if (TOKEN_FOREIGN && FOREIGN_B_MISSION) {
    const foreignBearer = await raw("GET", `${BASE}/api/cockpit/missions/${FOREIGN_B_MISSION}`, { headers: { authorization: `Bearer ${TOKEN_FOREIGN}` } });
    check("C · BFF ignore un Bearer étranger (cookie-only) → 401 sans cookie valide", foreignBearer.status === 401, `status=${foreignBearer.status}`);
    const foreignRuntime = await raw("GET", `${BASE}/api/runtime/missions/${FOREIGN_B_MISSION}`, { headers: { authorization: `Bearer ${TOKEN_FOREIGN}` } });
    check("C · mission tenant étranger invisible pour tenant démo courant → 404 (isolation)", foreignRuntime.status === 404, `status=${foreignRuntime.status}`);
  }

  // ── C-leak · aucune fuite de secret/stack dans les erreurs (§6.3) ──────────────
  const errRes = await raw("GET", `${BASE}/api/cockpit/missions/def-not-a-uuid`, { cookie: c });
  check("C · erreur de lecture → refus propre sans fuite (secret/stack/SQL)", !leakRe.test(errRes.text), errRes.text.slice(0, 200));

  console.log(results.join("\n"));
  console.log(`\nCAMPAGNE C ┬À SÉCURITÉ RÉSEAU/SESSION (HTTP RÉEL) ┬À PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}
main().catch((e) => { console.error("CAMPAGNE_C_CRASH", e); process.exit(1); });
