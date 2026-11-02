/**
 * Feature 004 (PHASE MOTEUR 07, `workflow-persistent`) — T012 : PREUVE BOUT-EN-BOUT
 * RÉELLE de la reprise contrôlée (continuation) sur serveur réel + Neon.
 *
 * Aucune simulation : le parent `partial` est créé par le VRAI chemin gouverné
 * (s1 system.info réussit ; s2 outil inexistant → FAILED au dispatch — échec
 * persisté, pas moqué). La proposition est relue depuis la mission + le journal
 * PERSISTÉS ; l'acceptation passe par le MÊME submit gouverné (202) et l'enfant
 * est exécuté pour de vrai. La persistance de la lignée (0011) est relue en base.
 *
 * Scénarios :
 *  A. parent `partial` (réel) → GET proposition : éligible, replay [s2],
 *     réutilisées [s1] avec preuve journal ;
 *  B. POST override s2→system.info → 202 enfant → enfant `succeeded` (réel),
 *     filiation persistée (parentMissionId, conversationId, parent stampé) ;
 *  C. second POST → 409 avec l'enfant EXISTANT — une seule mission enfant créée
 *     (aucune seconde exécution déclenchée) ;
 *  D. parent `succeeded` → proposition inéligible `already_succeeded`, POST 409 ;
 *     mission non terminale → proposition `not_terminal` (jamais une relance auto) ;
 *  E. sécurité : sans session → 401 (GET et POST) ; id inconnu → 404 sans fuite.
 *
 * Traçabilité : goals préfixés « LOT20-E2E-<run> ». Nettoyage STRICTEMENT borné
 * aux UUID collectés par ce spec (journal + missions), autres données intactes.
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import * as dotenv from "dotenv";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const goalFor = (tag: string) => `LOT20-E2E-${Date.now()}-${tag}`;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const TERMINAL = ["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"];

async function loginAsDemo(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${BASE}/api/session`, {
    data: { email: "demo@kelyos.dev", password: "demo" },
  });
  expect(res.ok()).toBeTruthy();
  const setCookie = res.headers()["set-cookie"] ?? "";
  const match = setCookie.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : "";
}

const authHeaders = (token: string) => ({
  Cookie: `kelyos_session=${token}`,
  Origin: BASE,
});

/**
 * Ancre d'atelier (039/C-118, rejeu T019) — pointeur SERVEUR de l'atelier de démo semé.
 * Le chemin orchestré confine chaque mission à un projet : sans ancre, `project_root_missing`.
 */
async function atelierAncre(request: APIRequestContext, token: string): Promise<Record<string, string>> {
  const res = await request.get(`${BASE}/api/cockpit/demo-atelier`, {
    headers: authHeaders(token),
  });
  if (!res.ok()) return {};
  const body = await res.json();
  const projectId = body?.data?.projectId;
  return typeof projectId === "string" ? { projectId } : {};
}

/** Submit gouverné réel (202) — même route que le cockpit LOT 19, ancre atelier incluse. */
async function submitMission(
  request: APIRequestContext,
  token: string,
  data: Record<string, unknown>,
): Promise<{ id: string; state: string }> {
  const res = await request.post(`${BASE}/api/cockpit/missions/orchestrated`, {
    headers: authHeaders(token),
    data: { ...(await atelierAncre(request, token)), ...data },
  });
  expect(res.status()).toBe(202);
  const mission = (await res.json()).data.mission;
  return { id: mission.id, state: mission.state };
}

/** Polling borné de l'état PERSISTÉ via l'API (relecture kernel, pas de devinette). */
async function waitTerminal(
  request: APIRequestContext,
  token: string,
  id: string,
  timeoutMs = 60_000,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<Record<string, any>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${id}`, {
      headers: authHeaders(token),
    });
    expect(res.status()).toBe(200);
    const mission = (await res.json()).data.mission;
    if (TERMINAL.includes(mission.state)) return mission;
    if (Date.now() > deadline) {
      throw new Error(`mission ${id} non terminale après ${timeoutMs} ms (état ${mission.state})`);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

/**
 * Parent déterministe `partial` SUR LE VRAI SERVEUR : s1 system.info (succeed),
 * s2 outil inexistant en catalogue → FAILED `unknown_tool` au dispatch (validateMission
 * n'a jamais exigé l'existence de l'outil — échec persisté, pas simulé).
 */
async function createPartialParent(request: APIRequestContext, token: string, tag: string) {
  const goal = goalFor(tag);
  const { id } = await submitMission(request, token, {
    goal,
    steps: [
      { id: "s1", tool: "system.info", args: {} },
      { id: "s2", tool: "lot20.nonexistent.tool", args: {}, dependsOn: ["s1"] },
    ],
    limits: { maxSteps: 8, stepTimeoutMs: 15000, missionTimeoutMs: 40000 },
    idempotencyKey: `lot20-parent-${tag}-${Date.now()}`,
  });
  const mission = await waitTerminal(request, token, id);
  return { goal, id, mission };
}

const createdMissionIds: string[] = [];
let parentAId = "";

test.describe.configure({ mode: "serial" });

test.describe("LOT 20 — Reprise contrôlée workflow-persistent (preuve réelle)", () => {
  test.setTimeout(180_000);

  test("A : parent `partial` RÉEL → proposition éligible calculée depuis le journal persisté", async ({
    request,
  }) => {
    const token = await loginAsDemo(request);
    const { goal, id, mission } = await createPartialParent(request, token, "A");
    parentAId = id;
    createdMissionIds.push(id);
    expect(mission.state, "l'échec réel de s2 doit persister un `partial`").toBe("partial");

    const res = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${id}/continuation`, {
      headers: authHeaders(token),
    });
    expect(res.status()).toBe(200);
    const data = (await res.json()).data;
    expect(data.parentGoal).toBe(goal);
    const p = data.proposal;
    expect(p.eligible).toBe(true);
    expect(p.parentState).toBe("partial");
    expect(p.reusedStepIds).toEqual(["s1"]);
    expect(p.replaySteps.map((s: { id: string }) => s.id)).toEqual(["s2"]);
    // Outil inconnu CONSERVÉ tel que déclaré (le kernel ne s'auto-corrige pas).
    expect(p.replaySteps[0].tool).toBe("lot20.nonexistent.tool");
    // s1 a une preuve journal réussie — c'est elle qui fonde la réutilisation.
    expect(data.reusedEvidence).toHaveLength(1);
    expect(data.reusedEvidence[0].stepId).toBe("s1");
    expect(p.stepStates).toMatchObject({ s1: "succeeded", s2: "failed" });
    // La dépendance vers l'étape réutilisée est retirée ET consignée.
    expect(p.droppedDependsOn).toEqual({ s2: ["s1"] });
  });

  test("B : POST acceptation (override opérateur) → enfant gouverné réel `succeeded` + lignée persistée", async ({
    request,
  }) => {
    test.skip(!parentAId, "dépend du scénario A");
    const token = await loginAsDemo(request);

    const res = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${parentAId}/continuation`,
      {
        headers: authHeaders(token),
        data: { overrides: { s2: { tool: "system.info", args: {} } } },
      },
    );
    expect(res.status(), "l'acceptation explicite suit le chemin submit (202)").toBe(202);
    const data = (await res.json()).data;
    const childId: string = data.mission.id;
    expect(childId).toMatch(UUID_RE);
    createdMissionIds.push(childId);
    expect(data.parentMissionId).toBe(parentAId);
    expect(data.reusedStepIds).toEqual(["s1"]);

    // L'enfant est exécuté POUR DE VRAI par le même orchestrateur gouverné.
    const child = await waitTerminal(request, token, childId);
    expect(child.state).toBe("succeeded");
    const stepsRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${childId}/steps`,
      { headers: authHeaders(token) },
    );
    const steps = (await stepsRes.json()).data.steps;
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ stepId: "s2", tool: "system.info", state: "succeeded" });

    // Lignée 0011 PERSISTÉE, relue côté serveur (jamais fabriquée par le client).
    expect(child.parentMissionId).toBe(parentAId);
    expect(child.conversationId).toBeTruthy();
    expect(data.conversationId).toBe(child.conversationId);
    const parentRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${parentAId}`,
      { headers: authHeaders(token) },
    );
    const parent = (await parentRes.json()).data.mission;
    expect(parent.conversationId, "le parent est filé par la première reprise").toBe(
      child.conversationId,
    );
    // Le but de l'enfant dérive du parent + reprend son id (traçabilité humaine).
    expect(child.goal).toContain("reprise");
  });

  test("C : second POST → 409 avec l'enfant EXISTANT — une seule mission enfant, aucune 2ᵉ exécution", async ({
    request,
  }) => {
    test.skip(!parentAId, "dépend du scénario A");
    const token = await loginAsDemo(request);
    const before = await request.get(`${BASE}/api/cockpit/missions/orchestrated?limit=50`, {
      headers: authHeaders(token),
    });
    const countBefore = (await before.json()).data.missions.length;

    const res = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${parentAId}/continuation`,
      { headers: authHeaders(token), data: { overrides: { s2: { tool: "system.info", args: {} } } } },
    );
    expect(res.status()).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");

    // Aucune mission de plus n'a été créée (la clé `continuation:<parentId>` protège).
    const after = await request.get(`${BASE}/api/cockpit/missions/orchestrated?limit=50`, {
      headers: authHeaders(token),
    });
    const missions = (await after.json()).data.missions;
    expect(missions.length).toBe(countBefore);
    expect(missions.filter((m: { idempotencyKey: string }) => m.idempotencyKey === `continuation:${parentAId}`)).toHaveLength(1);
  });

  test("D : `succeeded` → inéligible `already_succeeded` (GET 200 + POST 409) ; non terminale → `not_terminal`", async ({
    request,
  }) => {
    const token = await loginAsDemo(request);

    // Parent réellement réussi (2× system.info — chemin LOT 19).
    const okGoal = goalFor("D-ok");
    const { id: okId } = await submitMission(request, token, {
      goal: okGoal,
      steps: [
        { id: "s1", tool: "system.info", args: {} },
        { id: "s2", tool: "system.info", args: {}, dependsOn: ["s1"] },
      ],
      limits: { maxSteps: 8, stepTimeoutMs: 15000, missionTimeoutMs: 40000 },
      idempotencyKey: `lot20-D-ok-${Date.now()}`,
    });
    createdMissionIds.push(okId);
    const ok = await waitTerminal(request, token, okId);
    expect(ok.state).toBe("succeeded");

    const getRes = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${okId}/continuation`, {
      headers: authHeaders(token),
    });
    expect(getRes.status()).toBe(200); // la lecture d'une inéligibilité n'est pas une erreur
    const proposal = (await getRes.json()).data.proposal;
    expect(proposal.eligible).toBe(false);
    expect(proposal.reason).toBe("already_succeeded");

    const postRes = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${okId}/continuation`,
      { headers: authHeaders(token), data: {} },
    );
    expect(postRes.status()).toBe(409);
    expect((await postRes.json()).error.details.reason).toBe("already_succeeded");

    // Mission NON terminale → inéligible `not_terminal` : la reprise n'est JAMAIS
    // une relance automatique (gouvernance LOT 13/17).
    const slow = await submitMission(request, token, {
      goal: goalFor("D-running"),
      steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 6000 } }],
      limits: { maxSteps: 8, stepTimeoutMs: 20000, missionTimeoutMs: 30000 },
      idempotencyKey: `lot20-D-running-${Date.now()}`,
    });
    createdMissionIds.push(slow.id);
    const runGet = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${slow.id}/continuation`, {
      headers: authHeaders(token),
    });
    expect(runGet.status()).toBe(200);
    const rp = (await runGet.json()).data.proposal;
    expect(rp.eligible).toBe(false);
    // `pending` comme `running` sont non terminaux : l'un comme l'autre ⇒ `not_terminal`.
    expect(rp.reason).toBe("not_terminal");
  });

  test("E : sécurité — 401 sans session (GET/POST), 404 id inconnu sans fuite d'existence", async ({
    request,
  }) => {
    const anonGet = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${parentAId || "x"}/continuation`);
    expect(anonGet.status()).toBe(401);
    const anonPost = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${parentAId || "x"}/continuation`,
      { headers: { Origin: BASE }, data: {} },
    );
    expect(anonPost.status()).toBe(401);

    const token = await loginAsDemo(request);
    const ghost = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/00000000-0000-0000-0000-000000000000/continuation`,
      { headers: authHeaders(token) },
    );
    expect(ghost.status()).toBe(404);
    const ghostPost = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/00000000-0000-0000-0000-000000000000/continuation`,
      { headers: authHeaders(token), data: {} },
    );
    expect(ghostPost.status()).toBe(404);
  });
});

/**
 * Nettoyage STRICTEMENT borné aux missions orchestrées créées par ce spec
 * (UUID collectés — enfant et parent ; journal steps inclus). Modèle : LOT 19.
 */
test.afterAll(async () => {
  dotenv.config({ path: ".env.local" });
  if (createdMissionIds.length === 0) return;
  try {
    const { getDb, isDatabaseConfigured } = await import("../src/lib/db");
    const { orchestratedMissions, orchestratedMissionSteps } = await import(
      "../src/lib/db/schema"
    );
    if (!isDatabaseConfigured()) {
      console.warn(`[LOT20 e2e] DATABASE_URL absent — ${createdMissionIds.length} mission(s) de test non nettoyées (goals LOT20-E2E-*).`);
      return;
    }
    const { inArray } = await import("drizzle-orm");
    const db = getDb();
    await db
      .delete(orchestratedMissionSteps)
      .where(inArray(orchestratedMissionSteps.missionId, createdMissionIds));
    const del = await db
      .delete(orchestratedMissions)
      .where(inArray(orchestratedMissions.id, createdMissionIds))
      .returning({ id: orchestratedMissions.id });
    console.log(`[LOT20 e2e] nettoyage : ${del.length} mission(s) de test supprimée(s) (+ journal). Autres données intactes.`);
  } catch (e) {
    console.error("[LOT20 e2e] nettoyage échoué :", e instanceof Error ? e.message : String(e));
  }
});
