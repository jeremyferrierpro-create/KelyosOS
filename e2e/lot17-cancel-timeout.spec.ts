/**
 * KELYOS LOT 17 — E2E : annulations, timeouts et états prudents sur le moteur réel.
 *
 * These run against the real dev server (playwright.config webServer → next dev :3777)
 * and the configured store (Neon if DATABASE_URL present, else the dev server's own
 * in-memory store). They exercise the FULL HTTP chain, unlike the vitest suite which
 * runs in memory only.
 *
 * Scenarios (LOT 17 §2/§4) :
 *  E1 : annulation pendant une mission asynchrone (outil coopératif test.sleep)
 *       → état final démonstratif (`cancelled`, jamais un faux succès).
 *  E2 : annulation APRÈS terminal → 409 (refus idempotent, pas d'écrasement tardif).
 *  E3 : timeout d'un outil coopératif (`?sync=1`) → mission `timed_out`, et le JOURNAL
 *       de l'étape porte l'état PRUDENT `uncertain` (TIMED_OUT ↦ uncertain, §2).
 *  E4 : `?sync=1` — non-régression du journal (une ligne par étape déclarée).
 *
 * test.sleep is registered only when NODE_ENV !== production (LOT 13 gate); `next dev`
 * satisfies that. It is cooperative (honors AbortSignal), so a demonstrated stop is
 * reported as a confirmed cancellation rather than an uncertain one.
 */
import { test, expect, type APIRequestContext } from "@playwright/test";

const BASE = "http://localhost:3777";

async function loginAsDemo(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${BASE}/api/session`, {
    data: { email: "demo@kelyos.dev", password: "demo" },
  });
  expect(res.ok()).toBeTruthy();
  const setCookie = res.headers()["set-cookie"] ?? "";
  const match = setCookie.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : "";
}

/**
 * Ancre d'atelier (039/C-118, rejeu T019) — pointeur SERVEUR de l'atelier de démo semé.
 * Le chemin orchestré confine chaque mission à un projet : sans ancre, `project_root_missing`.
 */
async function atelierAncre(request: APIRequestContext, token: string): Promise<Record<string, string>> {
  const res = await request.get(`${BASE}/api/cockpit/demo-atelier`, {
    headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
  });
  if (!res.ok()) return {};
  const body = await res.json();
  const projectId = body?.data?.projectId;
  return typeof projectId === "string" ? { projectId } : {};
}

async function getMission(request: APIRequestContext, token: string, id: string) {
  const res = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${id}`, {
    headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  return body.data.mission as { id: string; state: string; error?: { code?: string } | null };
}

/** Polls the mission until it reaches a terminal state or the deadline elapses. */
async function waitForTerminal(request: APIRequestContext, token: string, id: string, timeoutMs = 15_000) {
  const terminal = new Set(["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled"]);
  const deadline = Date.now() + timeoutMs;
  let mission = await getMission(request, token, id);
  while (!terminal.has(mission.state) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 150));
    mission = await getMission(request, token, id);
  }
  return mission;
}

test.describe("LOT 17 E2E — annulations & timeouts", () => {
  test("E1: async mission cancelled while running → terminal `cancelled` (démonstratif)", async ({ request }) => {
    const token = await loginAsDemo(request);
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "LOT17 E1 cancel during",
        ...(await atelierAncre(request, token)),
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 2500 }, dependsOn: [] }],
        limits: { stepTimeoutMs: 8_000, missionTimeoutMs: 12_000 },
      },
    });
    expect(createRes.status()).toBe(202);
    const created = await createRes.json();
    const missionId = created.data.mission.id as string;

    // Give execution a moment to enter the running/in-flight phase, then cancel.
    await new Promise((r) => setTimeout(r, 300));
    const cancelRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated/${missionId}/cancel`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
    });
    expect(cancelRes.ok()).toBeTruthy();

    const final = await waitForTerminal(request, token, missionId, 12_000);
    // Cancelled-before-start (db_check claim reject) and cancelled-during (in-flight abort)
    // BOTH finalize to `cancelled` — a cooperative tool never yields a false success.
    expect(final.state).toBe("cancelled");
  });

  test("E2: cancel AFTER terminal → 409 (no late overwrite)", async ({ request }) => {
    const token = await loginAsDemo(request);
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "LOT17 E2 cancel after",
        ...(await atelierAncre(request, token)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
      },
    });
    expect(createRes.status()).toBe(200);
    const created = await createRes.json();
    const missionId = created.data.mission.id as string;
    expect(created.data.mission.state).toBe("succeeded");

    const cancelRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated/${missionId}/cancel`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
    });
    expect(cancelRes.status()).toBe(409);

    // Still succeeded — the terminal result was NOT overwritten by the late cancel.
    const after = await getMission(request, token, missionId);
    expect(after.state).toBe("succeeded");
  });

  test("E3: cooperative tool timeout (?sync=1) → mission `timed_out`, journal step `uncertain`", async ({ request }) => {
    const token = await loginAsDemo(request);
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "LOT17 E3 timeout uncertain",
        ...(await atelierAncre(request, token)),
        steps: [{ id: "slow", tool: "test.sleep", args: { durationMs: 30_000 }, dependsOn: [] }],
        limits: { stepTimeoutMs: 300, missionTimeoutMs: 5_000 },
      },
    });
    expect(createRes.status()).toBe(200);
    const created = await createRes.json();
    const missionId = created.data.mission.id as string;
    expect(created.data.mission.state).toBe("timed_out");

    // The step journal carries the PRUDENT `uncertain` state (§2 : a duration limit
    // crossed during an external op does not claim the op stopped).
    const stepsRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${missionId}/steps`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    expect(stepsRes.status()).toBe(200);
    const body = await stepsRes.json();
    const steps = body.data.steps as Array<{ stepId: string; state: string }>;
    expect(steps.find((s) => s.stepId === "slow")?.state).toBe("uncertain");
  });

  test("E4: sync journal non-regression — one journal row per declared step", async ({ request }) => {
    const token = await loginAsDemo(request);
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "LOT17 E4 journal regression",
        ...(await atelierAncre(request, token)),
        steps: [
          { id: "a", tool: "system.info", args: {}, dependsOn: [] },
          { id: "b", tool: "project.analyze", args: { subpath: "src/lib" }, dependsOn: ["a"] },
        ],
      },
    });
    expect(createRes.status()).toBe(200);
    const created = await createRes.json();
    expect(created.data.mission.state).toBe("succeeded");
    const missionId = created.data.mission.id as string;

    const stepsRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${missionId}/steps`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    expect(stepsRes.status()).toBe(200);
    const body = await stepsRes.json();
    const steps = body.data.steps as Array<{ stepId: string; state: string }>;
    expect(steps.length).toBe(2);
    expect(steps.map((s) => s.stepId).sort()).toEqual(["a", "b"]);
    for (const s of steps) expect(s.state).toBe("succeeded");
  });
});
