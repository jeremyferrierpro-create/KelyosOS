/**
 * KELYOS LOT 16 — E2E: step execution journal read API + access rights.
 *
 * Uses the real dev server + Neon (if configured) via the demo session.
 * Scenarios:
 *  S1: Sync mission (?sync=1) is journaled — steps endpoint returns one entry per step
 *  S2: Ordered view with state, tool, and duration available
 *  S3: Unauthenticated request → 401 (fail-closed)
 *  S4: Unknown mission id → 404 (no existence leak across tenants)
 *  S5: Raw tool result / secrets are not exposed by the endpoint
 *
 * Crash-recovery "reprise" is verified separately by scripts/journal-crash-recovery.mjs.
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
 * Ancre d'atelier (039/C-118, rejeu T019) — pointeur SERVEUR de l'atelier de démo déjà
 * provisionné par le semis. Le chemin orchestré confine chaque mission à un projet : une
 * soumission sans ancre est refusée `project_root_missing`. `null` si absent → corps inchangé.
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

test.describe("LOT 16 E2E: Step journal read API", () => {
  test("S1/S2/S5: sync mission is journaled and readable via steps endpoint", async ({ request }) => {
    const sessionToken = await loginAsDemo(request);
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "LOT16 E2E journal",
        ...(await atelierAncre(request, sessionToken)),
        steps: [
          { id: "a", tool: "system.info", args: {}, dependsOn: [] },
          { id: "b", tool: "project.analyze", args: {}, dependsOn: ["a"] },
        ],
      },
    });
    expect(createRes.status()).toBe(200);
    const created = await createRes.json();
    expect(created.ok).toBe(true);
    const missionId = created.data.mission.id;
    expect(created.data.mission.state).toBe("succeeded");

    const stepsRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${missionId}/steps`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE } },
    );
    expect(stepsRes.status()).toBe(200);
    const body = await stepsRes.json();
    expect(body.ok).toBe(true);
    const steps = body.data.steps;
    expect(Array.isArray(steps)).toBe(true);
    expect(steps.length).toBe(2);

    // Ordered by declaration index; each entry exposes state/tool/duration, no raw result.
    expect(steps[0].stepId).toBe("a");
    expect(steps[1].stepId).toBe("b");
    expect(steps[0].order).toBe(0);
    expect(steps[0].state).toBe("succeeded");
    expect(steps[0].tool).toBe("system.info");
    for (const s of steps) {
      expect(s).toHaveProperty("durationMs");
      expect(s).toHaveProperty("error");
      expect(s).not.toHaveProperty("result"); // raw tool result never exposed
      expect(s).not.toHaveProperty("executorId");
    }

    // Cleanup is handled by the caller (test leaves a terminal mission, like other E2E specs).
  });

  test("S3: unauthenticated steps request → 401 (fail-closed)", async ({ request }) => {
    // A syntactically valid UUID so the route reaches the auth guard before any lookup.
    const res = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/00000000-0000-0000-0000-000000000000/steps`,
      { headers: { Origin: BASE } },
    );
    expect(res.status()).toBe(401);
  });

  test("S4: unknown/foreign mission id → 404 (no existence leak)", async ({ request }) => {
    const sessionToken = await loginAsDemo(request);
    const res = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/00000000-0000-0000-0000-000000000000/steps`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE } },
    );
    expect(res.status()).toBe(404);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("not_found");
  });
});
