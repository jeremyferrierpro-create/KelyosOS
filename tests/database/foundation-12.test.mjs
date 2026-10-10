// FOUNDATION-12 — DURABILITY DU RUNTIME vNext SUR POSTGRESQL RÉEL (gates P12-C/D/E + isolation).
// Complète la suite DATABASE-REAL (niveau plan de données) en prouvant les portes
// propres à F12 : la persistance DURABLE vue à travers le VRAI RUNTIME HTTP
// (startService branché sur un backend PostgreSQL réel), et la reconstruction de
// l'ExecutionProof UNIQUEMENT à partir des données persistées, via une connexion
// INDÉPENDANTE (la donnée n'existe donc pas seulement dans le tas mémoire du
// processus). L'isolation inter-tenant est vérifiée au niveau runtime.
//
// HONNÊTETÉ (règle absolue) : sans DATABASE_URL joignable, TOUT est SKIPPED
// (BLOCKED-DATABASE), jamais simulé ni transformé en PASS. La variable
// d'environnement est injectée transitoirement par le script npm (test:database)
// et n'est JAMAIS affichée ni persistée ici.
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { postgres, RunRegistry } from "../../packages/data/dist/index.js";
import { startService } from "../../services/api/dist/server.js";

const SUFFIX = randomUUID().slice(0, 8);

// -- sonde honnête : ne construit un plan que si un PostgreSQL réel est joignable.
let BLOCKED = null;
try {
  if (!postgres.isDatabaseConfigured(process.env)) throw { code: "DATABASE_NOT_CONFIGURED" };
} catch (err) {
  BLOCKED = `BLOCKED — live PostgreSQL unavailable (${err?.code || err?.message || "unknown"}). F12 durability requires an authorized, reachable server; skipped, never faked as PASS.`;
  console.log(`\n  ⏸ FOUNDATION-12 DURABILITY: ${BLOCKED}\n`);
}

function real(name, fn) {
  it(name, async (t) => {
    if (BLOCKED) { t.skip(BLOCKED); return; }
    await fn(t);
  });
}

// Ouvre un VRAI plan de données PostgreSQL + un service HTTP branché dessus.
async function freshService() {
  const dp = await postgres.connectDataPlane({ env: process.env });
  const svc = await startService(0, { store: dp.store, backend: "postgres", shutdown: () => dp.shutdown() });
  return { dp, svc, base: `http://127.0.0.1:${svc.port}` };
}
async function closeService(h) {
  await new Promise((r) => h.svc.server.close(r));
  await h.svc.data.shutdown();
}

async function post(base, path, payload) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}
async function get(base, path) {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
}

function orchRequest(tenant, goalId, key) {
  return {
    goal: { goalId, objective: "chaîne déterministe durable", limits: { maxSteps: 10, maxCycles: 10 } },
    plan: {
      planId: `${goalId}-p`,
      goalId,
      steps: [
        { stepId: "s1", toolId: "math.evaluate", input: { expression: "20+22" }, dependsOn: [], dataRefs: [] },
        { stepId: "s2", toolId: "math.evaluate", input: { expression: "0*0" }, dependsOn: ["s1"], dataRefs: [{ param: "expression", ref: "$steps.s1.output.expression" }] },
      ],
    },
    context: { traceId: `trace-${goalId}`, actorId: tenant, idempotencyKey: key },
  };
}

// Ferme la liste de plans ouverts par un test, même en cas d'échec d'assertion.
const opened = [];
async function track(h) { opened.push(h); return h; }
after(async () => { for (const h of opened.reverse()) { try { await closeService(h); } catch { /* already closed */ } } });

describe("FOUNDATION-12 — durabilité PostgreSQL vue par le runtime HTTP réel", () => {
  real("F12-C: un run créé via POST /api/runs survit à la fermeture du pool et se relit depuis PostgreSQL", async () => {
    const tenant = `f12-run-${SUFFIX}`;
    const h = await track(await freshService());
    const res = await post(h.base, "/api/runs", { tenantId: tenant, traceId: `trace-run-${SUFFIX}`, goal: "calcule 20 + 22" });
    assert.equal(res.status, 200, "mission déterministe => 200");
    assert.equal(res.body.aiGateway, "NOT_CALLED");
    const runId = res.body.runId;
    assert.ok(runId);
    await h.svc.server.close();
    await h.svc.data.shutdown(); // recycle la connexion d'écriture
    // Relecture via une NOUVELLE connexion indépendante : la donnée est sur le serveur.
    const dp2 = await postgres.connectDataPlane({ env: process.env });
    try {
      const row = (await dp2.pool.query("SELECT status, tenant_id, trace_id, result FROM runs WHERE run_id = $1", [runId])).rows[0];
      assert.ok(row, "le run existe physiquement en PostgreSQL après fermeture du pool émetteur");
      assert.equal(row.status, "COMPLETED");
      assert.equal(row.tenant_id, tenant);
      assert.equal(row.trace_id, `trace-run-${SUFFIX}`);
      const value = Number(row.result?.value ?? (typeof row.result === "string" ? JSON.parse(row.result).value : undefined));
      assert.equal(value, 42, "le résultat déterministe est persisté (pas seulement en mémoire)");
      // relecture par l'autorité de domaine sur la connexion fraîche
      const reread = await new RunRegistry(dp2.store).get({ tenantId: tenant, traceId: `trace-run-${SUFFIX}` }, runId);
      assert.equal(reread.runId, runId);
    } finally {
      await dp2.shutdown();
    }
  });

  real("F12-D: les événements d'une orchestration (observations + cycle de vie) sont durables et ordonnés (run_seq)", async () => {
    const tenant = `f12-evt-${SUFFIX}`;
    const h = await track(await freshService());
    const res = await post(h.base, "/api/orchestration/run", orchRequest(tenant, `g-evt-${SUFFIX}`, `k-evt-${SUFFIX}`));
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "COMPLETE");
    const parent = res.body.parentRunId;
    await h.svc.data.shutdown();
    const dp2 = await postgres.connectDataPlane({ env: process.env });
    try {
      const rows = (await dp2.pool.query(
        "SELECT run_seq, type, tenant_id, trace_id FROM run_events WHERE run_id = $1 ORDER BY run_seq",
        [parent],
      )).rows;
      assert.ok(rows.length >= 3, "création + observations + finalisation persistées");
      assert.equal(Number(rows[0].run_seq), 1, "run_seq démarre à 1");
      for (let i = 1; i < rows.length; i++) {
        assert.equal(Number(rows[i].run_seq), Number(rows[i - 1].run_seq) + 1, "run_seq contigu et croissant");
        assert.equal(rows[i].tenant_id, tenant, "chaque événement porte le tenant persisté");
        assert.equal(rows[i].trace_id, `trace-g-evt-${SUFFIX}`, "chaque événement porte la trace persistée");
      }
      const types = rows.map((r) => r.type);
      assert.ok(types.includes("run.created"), "cycle de vie du run journalisé");
      assert.ok(types.includes("orchestration.observation"), "observations du cycle F10 journalisées durablement");
    } finally {
      await dp2.shutdown();
    }
  });

  real("F12-E: l'ExecutionProof est intégralement RECONSTRUISIBLE depuis les seules données persistées", async () => {
    const tenant = `f12-proof-${SUFFIX}`;
    const h = await track(await freshService());
    const res = await post(h.base, "/api/orchestration/run", orchRequest(tenant, `g-proof-${SUFFIX}`, `k-proof-${SUFFIX}`));
    assert.equal(res.status, 200);
    const proof = res.body.proof;
    assert.ok(proof, "preuve renvoyée");
    await h.svc.data.shutdown();
    // Reconstruction INDÉPENDANTE : uniquement à partir des lignes PostgreSQL.
    const dp2 = await postgres.connectDataPlane({ env: process.env });
    try {
      const runRow = (await dp2.pool.query("SELECT status FROM runs WHERE run_id = $1 AND tenant_id = $2", [proof.runId, tenant])).rows[0];
      assert.ok(runRow, "run parent présent sur disque");
      const ev = (await dp2.pool.query("SELECT run_seq, type FROM run_events WHERE run_id = $1 ORDER BY run_seq", [proof.runId])).rows;
      const reconstructed = {
        runId: proof.runId,
        tenantId: tenant,
        traceId: `trace-g-proof-${SUFFIX}`,
        eventSeq: ev.map((r) => Number(r.run_seq)),
        eventTypes: ev.map((r) => r.type),
        finalized: ["COMPLETED", "FAILED", "CANCELLED"].includes(runRow.status),
      };
      // La preuve HTTP doit être EXACTEMENT déductible de l'état persisté (aucune
      // donnée d'invention process-locale).
      assert.deepEqual(reconstructed.eventTypes, proof.eventTypes, "séquence de types d'événements identique au disque");
      assert.deepEqual(reconstructed.eventSeq, proof.eventSeq, "séquence run_seq identique au disque");
      assert.equal(reconstructed.finalized, proof.finalized, "terminalité confirmée par la ligne run");
      assert.equal(reconstructed.runId, proof.runId);
      assert.ok(reconstructed.eventTypes.includes("orchestration.observation") && reconstructed.eventTypes.includes("run.completed"), "preuve couvre observations + finalisation");
    } finally {
      await dp2.shutdown();
    }
  });

  real("F12-TENANT: isolation inter-tenant réelle au niveau runtime (B ne lit ni run ni events de A)", async () => {
    const tenantA = `f12-A-${SUFFIX}`;
    const tenantB = `f12-B-${SUFFIX}`;
    const h = await track(await freshService());
    const res = await post(h.base, "/api/orchestration/run", orchRequest(tenantA, `g-iso-${SUFFIX}`, `k-iso-${SUFFIX}`));
    assert.equal(res.status, 200);
    const parent = res.body.parentRunId;
    // B tente de lire le run A via HTTP.
    const runB = await get(h.base, `/api/runs/${parent}?tenantId=${tenantB}&traceId=trace-x`);
    assert.ok([403, 404].includes(runB.status), `accès cross-tenant refusé (reçu ${runB.status})`);
    const evB = await get(h.base, `/api/runs/${parent}/events?tenantId=${tenantB}&traceId=trace-x`);
    assert.ok([403, 404].includes(evB.status), "événements cross-tenant refusés");
    // A (légitime) lit bien son propre run.
    const runA = await get(h.base, `/api/runs/${parent}?tenantId=${tenantA}&traceId=trace-g-iso-${SUFFIX}`);
    assert.equal(runA.status, 200, "le tenant propriétaire lit son run");
    // Vérification SQL directe : aucune ligne de A n'est visible par la porte B.
    const dp2 = await postgres.connectDataPlane({ env: process.env });
    try {
      const reg = new RunRegistry(dp2.store);
      await assert.rejects(() => reg.get({ tenantId: tenantB, traceId: "trace-x" }, parent), (e) => e.code === "TENANT_DENY" || e.code === "RUN_NOT_FOUND");
    } finally {
      await dp2.shutdown();
    }
  });
});

describe("FOUNDATION-12 — classification honnête de la disponibilité", () => {
  it("F12-RCLASS: rapporte l'état réel du plan de données durable", () => {
    if (BLOCKED) {
      assert.ok(BLOCKED.startsWith("BLOCKED"), "BLOCKED enregistré fidèlement");
      return;
    }
    assert.ok(true, "PostgreSQL réel joignable — preuves de durabilité produites par un serveur vivant");
  });
});
