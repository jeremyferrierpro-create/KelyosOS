/**
 * Phase 2 — Campagne B : intégration réelle (HTTP + Neon).
 *
 * Exerce l'Operator Core via les routes governed sur un serveur réel, avec les tokens
 * du seed Phase 2. Prouve : authentification fermée (fail-closed), isolation inter-tenant,
 * machine à étages (transitions légales + 409 sur illégales), idempotence, journal d'événements,
 * et non-régression P1 (health/identity/demo).
 *
 * Prérequis : `next dev`/`build` en cours d'exécution + seed Phase 2 appliqué.
 */
const BASE = process.env.BASE_URL || "http://localhost:3000";
const TOKEN_A = process.env.KELYOS_DEMO_TOKEN;
const FOREIGN_B_MISSION = process.env.FOREIGN_B_MISSION;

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

async function call(method, path, { token, body, corr } = {}) {
  const headers = {};
  if (token) headers["authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (corr) headers["x-kelyos-correlation-id"] = corr;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON */ }
  return {
    status: res.status,
    corr: res.headers.get("x-kelyos-correlation-id"),
    json,
    text,
  };
}

async function main() {
  check("setup · tokens présents", !!TOKEN_A && !!FOREIGN_B_MISSION, "KELYOS_DEMO_TOKEN / FOREIGN_B_MISSION requis");

  // --- P1 non-régression -----------------------------------------------------
  const health = await call("GET", "/api/runtime/health");
  check("P1 · health 200 + corrélé", health.status === 200 && !!health.corr, `status=${health.status}`);
  const ident = await call("GET", "/api/runtime/identity", { token: TOKEN_A });
  check("P1 · identity 200", ident.status === 200 && ident.json?.data?.tenant?.isDemo === true, `status=${ident.status}`);
  const demo = await call("GET", "/api/runtime/demo", { token: TOKEN_A });
  check("P1 · demo 200", demo.status === 200, `status=${demo.status}`);

  // --- Fail-closed security --------------------------------------------------
  const noTok = await call("GET", "/api/runtime/missions");
  check("C · sans token → 401", noTok.status === 401 && noTok.json?.ok === false && !!noTok.corr, `status=${noTok.status}`);
  const badTok = await call("GET", "/api/runtime/missions", { token: "kelyos_deadbeef_nexistant" });
  check("C · token invalide → 401", badTok.status === 401, `status=${badTok.status}`);

  // --- Lecture tenant-scopée -------------------------------------------------
  const list = await call("GET", "/api/runtime/missions?limit=50", { token: TOKEN_A });
  check("B · liste A 200", list.status === 200, `status=${list.status}`);
  const missions = list.json?.data?.missions ?? [];
  check("B · missions seeds présentes (>=5)", missions.length >= 5, `count=${missions.length}`);
  const tenantA = missions[0]?.tenantId;
  check("B · toutes les missions relèvent du tenant A", missions.every((m) => m.tenantId === tenantA));
  const states = new Set(missions.map((m) => m.state));
  for (const s of ["queued", "running", "completed", "failed", "cancelled"]) {
    check(`B · état seed '${s}' persisté`, states.has(s), `states=${[...states].join(",")}`);
  }

  // --- Cross-tenant (existence non révélée) ----------------------------------
  const crossGet = await call("GET", `/api/runtime/missions/${FOREIGN_B_MISSION}`, { token: TOKEN_A });
  check("C · GET mission tenant B avec token A → 404", crossGet.status === 404, `status=${crossGet.status}`);
  const crossCancel = await call("POST", `/api/runtime/missions/${FOREIGN_B_MISSION}/cancel`, { token: TOKEN_A });
  check("C · cancel mission tenant B avec token A → 404", crossCancel.status === 404, `status=${crossCancel.status}`);

  // --- Création + idempotence ------------------------------------------------
  const key = `campb-${Date.now()}`;
  const c1 = await call("POST", "/api/runtime/missions", { token: TOKEN_A, body: { request: "campagne B create", idempotencyKey: key } });
  check("B · create → 200 queued", c1.status === 200 && c1.json?.data?.mission?.state === "queued", `status=${c1.status}`);
  const createdId = c1.json?.data?.mission?.id;
  check("B · create · correlationId propagé à la mission", c1.json?.data?.mission?.correlationId === c1.corr, `${c1.json?.data?.mission?.correlationId} vs ${c1.corr}`);
  const c2 = await call("POST", "/api/runtime/missions", { token: TOKEN_A, body: { request: "campagne B create", idempotencyKey: key } });
  check("B · idempotence · même id renvoyé", c2.json?.data?.mission?.id === createdId, `${c2.json?.data?.mission?.id} vs ${createdId}`);

  // --- Cycle de vie légal ----------------------------------------------------
  const started = await call("POST", `/api/runtime/missions/${createdId}/start`, { token: TOKEN_A });
  check("B · start queued→running", started.status === 200 && started.json?.data?.mission?.state === "running", `status=${started.status}`);
  const started2 = await call("POST", `/api/runtime/missions/${createdId}/start`, { token: TOKEN_A });
  check("C · start illégal running→running → 409", started2.status === 409, `status=${started2.status}`);
  const cancelled = await call("POST", `/api/runtime/missions/${createdId}/cancel`, { token: TOKEN_A });
  check("B · cancel running→cancelled", cancelled.status === 200 && cancelled.json?.data?.mission?.state === "cancelled", `status=${cancelled.status}`);
  const cancelAgain = await call("POST", `/api/runtime/missions/${createdId}/cancel`, { token: TOKEN_A });
  check("C · cancel terminal → 409", cancelAgain.status === 409, `status=${cancelAgain.status}`);

  // --- Mission seed 'completed' ne peut redémarrer ---------------------------
  const completed = missions.find((m) => m.state === "completed");
  if (completed) {
    const ill = await call("POST", `/api/runtime/missions/${completed.id}/start`, { token: TOKEN_A });
    check("C · start mission 'completed' → 409", ill.status === 409, `status=${ill.status}`);
  }

  // --- Journal d'événements --------------------------------------------------
  const hist = await call("GET", `/api/runtime/missions/${createdId}?history=1`, { token: TOKEN_A });
  const events = hist.json?.data?.events ?? [];
  check("B · history 200 + événements", hist.status === 200 && events.length >= 3, `events=${events.length}`);
  const types = events.map((e) => e.type);
  check("B · journal contient created + started + cancelled", ["created", "started", "cancelled"].every((t) => types.includes(t)), types.join(","));

  // --- Contrat d'entrée (validation) -----------------------------------------
  const badBody = await call("POST", "/api/runtime/missions", { token: TOKEN_A, body: { request: "" } });
  check("C · request vide → 400", badBody.status === 400, `status=${badBody.status}`);

  console.log(results.join("\n"));
  console.log(`\nCAMPAGNE B · PASS=${pass} FAIL=${fail}`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("CAMPAGNE_B_CRASH", err);
  process.exit(1);
});
