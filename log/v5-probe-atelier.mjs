// Sonde d'EFFET ÉCRAN (invariant 11) — specs/041 / C-120.
// Lit la voie réelle `/api/runtime/engines` (celle que le panneau Catalogue consomme via
// src/components/apps/CatalogueSection.tsx) avec une session de démo obtenue en HTTP, puis rend
// ce que l'écran afficherait : population, et le TEXTE des limitations.
// Lecture seule. Aucune valeur d'environnement affichée.
const BASE = process.env.E2E_BASE_URL || "http://127.0.0.1:3777";
const ORIGIN = { Origin: BASE, "Sec-Fetch-Site": "same-origin", "content-type": "application/json" };

const session = await fetch(`${BASE}/api/session`, { method: "POST", headers: ORIGIN, body: JSON.stringify({ label: "sonde-v5" }) });
const cookie = (session.headers.getSetCookie?.()[0] || "").split(";")[0];
console.log(`POST /api/session → ${session.status} · cookie ${cookie ? "obtenu" : "ABSENT"}`);
if (!cookie) process.exit(2);

const res = await fetch(`${BASE}/api/runtime/engines`, { headers: { ...ORIGIN, cookie } });
const text = await res.text();
console.log(`GET /api/runtime/engines → ${res.status} · ${text.length} octets`);
const payload = JSON.parse(text);
const list = Array.isArray(payload) ? payload : payload.engines;
const s = JSON.stringify(list);
console.log(`forme du payload                    : ${Array.isArray(payload) ? "tableau nu" : "objet · clés " + Object.keys(payload).join(",")}`);

const count = (re) => (s.match(re) || []).length;
console.log(`engines servis                      : ${list.length}`);
console.log(`limitations niant un committment    : ${count(/non committ/gi)}   (attendu 0 — SC-001)`);
console.log(`limitations « arbre de travail »    : ${count(/arbre de travail/gi)}`);
console.log(`phrases corrigées datées 35635f6    : ${count(/consolidation .35635f6./g)}`);
console.log(`allégations « non poussée » (VII)   : ${count(/non pouss/gi)}`);
console.log(`moteurs PLANNED                     : ${list.filter((e) => e.implementationStatus === "PLANNED").length}`);
console.log(`families                            : ${JSON.stringify(list.reduce((a, e) => ((a[e.family] = (a[e.family] || 0) + 1), a), {}))}`);

for (const id of ["decision-engine", "context-engine", "rag-knowledge", "local-llm"]) {
  const e = list.find((x) => x.id === id);
  const l = (e.limitations || []).find((x) => /35635f6/.test(x));
  console.log(`  ${id} → ${l ? l.slice(0, 120) : "AUCUNE phrase datée"}`);
}

const summary = await fetch(`${BASE}/api/runtime/catalogue`, { headers: { ...ORIGIN, cookie } });
const body = await summary.json();
console.log(`GET /api/runtime/catalogue → ${summary.status} · totals ${JSON.stringify(body.totals)}`);
console.log(`issues (garde)                      : ${(body.issues || []).length}`);
