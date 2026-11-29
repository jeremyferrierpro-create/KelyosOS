/**
 * KELYOS LOT 10 — E2E Playwright test: cockpit orchestrated missions lifecycle.
 *
 * Uses real browser + real dev server + real Neon (if configured).
 * Auth: demo session via /api/session (officially supported test mechanism).
 *
 * Scenarios:
 * 1. API authentication → session cookie
 * 2. List missions (GET) → valid response
 * 3. Create + execute mission → succeeds with report
 * 4. Get single mission → state = succeeded
 * 5. Cancel terminal mission → 409 conflict
 * 6. Cancel with no auth → 401
 * 7. Cross-origin request → rejected
 * 8. Page loads → cockpit renders
 */
import { test, expect, type APIRequestContext } from "@playwright/test";

const BASE = "http://localhost:3777";

/** Authenticates via the demo session endpoint and returns the cookie value. */
async function loginAsDemo(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${BASE}/api/session`, {
    data: { email: "demo@kelyos.dev", password: "demo" },
  });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.ok).toBe(true);
  // Extract cookie from Set-Cookie header
  const setCookie = res.headers()["set-cookie"] ?? "";
  const match = setCookie.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : "";
}

/**
 * Ancre d'atelier (039/C-118, rejeu T019) — pointeur SERVEUR de l'atelier de démo semé.
 * Le chemin orchestré confine chaque mission à un projet : sans ancre, `project_root_missing`.
 * Atelier absent → corps inchangé (le refus nommé reste le comportement gouverné attendu).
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

test.describe("LOT 10 E2E: Cockpit API + Orchestrated Missions", () => {
  let sessionToken: string;

  test.beforeEach(async ({ request }) => {
    sessionToken = await loginAsDemo(request);
    expect(sessionToken.length).toBeGreaterThan(10);
  });

  test("E1: List orchestrated missions returns valid envelope", async ({ request }) => {
    const res = await request.get(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.data.storage).toBe("database");
    expect(Array.isArray(body.data.missions)).toBe(true);
  });

  test("E2: Create and execute a mission with system.info", async ({ request }) => {
    const res = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "E2E test LOT 10",
        ...(await atelierAncre(request, sessionToken)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
      },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    const mission = body.data.mission;
    expect(mission.goal).toBe("E2E test LOT 10");
    expect(mission.state).toBe("succeeded");
    expect(mission.report).toBeTruthy();
    expect(mission.report.steps[0].state).toBe("SUCCEEDED");

    // Verify it can be fetched individually
    const getRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE } },
    );
    expect(getRes.status()).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.data.mission.id).toBe(mission.id);
    expect(getBody.data.mission.state).toBe("succeeded");
  });

  test("E3: Cancel terminal mission returns 409", async ({ request }) => {
    // First create and execute (sync mode for immediate result)
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "E2E cancel test",
        ...(await atelierAncre(request, sessionToken)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
      },
    });
    expect(createRes.status()).toBe(200);
    const { mission } = (await createRes.json()).data;

    // Try to cancel (it's already succeeded → terminal)
    const cancelRes = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}/cancel`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE }, data: {} },
    );
    expect(cancelRes.status()).toBe(409);
    const cancelBody = await cancelRes.json();
    expect(cancelBody.ok).toBe(false);
    expect(cancelBody.error.code).toBe("conflict");
    expect(cancelBody.error.message).toContain("terminal");
  });

  test("E4: Idempotent cancel on already-cancel_requested state", async ({ request }) => {
    const createRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "E2E idempotent cancel",
        ...(await atelierAncre(request, sessionToken)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
      },
    });
    const { mission } = (await createRes.json()).data;
    // Mission is terminal → cancel returns 409
    const res = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}/cancel`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE }, data: {} },
    );
    expect(res.status()).toBe(409);
  });

  test("E5: Unauthenticated request returns 401", async ({ playwright }) => {
    // Use a FRESH context without the session cookie
    const freshCtx = await playwright.request.newContext({ baseURL: BASE });
    const res = await freshCtx.get(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Origin: BASE },
    });
    expect(res.status()).toBe(401);
    await freshCtx.dispose();
  });

  test("E6: Unauthenticated cancel returns 401", async ({ playwright }) => {
    // Use a FRESH context without the session cookie
    const freshCtx = await playwright.request.newContext({ baseURL: BASE });
    const res = await freshCtx.post(
      `${BASE}/api/cockpit/missions/orchestrated/fake-id/cancel`,
      { headers: { Origin: BASE }, data: {} },
    );
    expect(res.status()).toBe(401);
    await freshCtx.dispose();
  });

  test("E7: POST with non-trusted origin is rejected", async ({ playwright }) => {
    // Origin check applies to mutations (POST). Use a fresh context.
    const freshCtx = await playwright.request.newContext({ baseURL: BASE });
    // First login
    const loginRes = await freshCtx.post(`${BASE}/api/session`, {
      data: { email: "demo@kelyos.dev", password: "demo" },
    });
    const setCookie = loginRes.headers()["set-cookie"] ?? "";
    const token = (setCookie.match(/kelyos_session=([^;]+)/) ?? [])[1] ?? "";
    // POST with evil origin
    const res = await freshCtx.post(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: "http://evil.example.com" },
      data: { goal: "test", steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }] },
    });
    expect(res.status()).toBe(403);
    await freshCtx.dispose();
  });

  test("E8: Page loads with boot sequence", async ({ page }) => {
    await page.goto(BASE);
    // The desktop OS shows a boot sequence → eventually renders the desktop
    await page.waitForSelector("text=/KELYOS|KelyOS|kelyos|Dock|desktop/", { timeout: 15_000 })
      .catch(() => page.waitForLoadState("networkidle"));
    // Verify something rendered
    const title = await page.title();
    expect(title.length).toBeGreaterThan(0);
  });

  test("E9: Dashboard section renders (session required)", async ({ page, context }) => {
    // ROUGE JOUÉE en suite à deux workers (`log/v9-gate-g7-rouge2.log`) : budget de 30 000 ms dépassé,
    // navigateur fermé pendant `waitForTimeout`. Le même parcours rejoué SEUL rend **12,5 s**
    // (`log/v9-g7-e9-seul.log`). `waitForLoadState("networkidle")` attend une fenêtre calme sur une
    // application qui **polle** : elle se raréfie quand le serveur de dev compile pour deux workers.
    // **Aucun budget n'est relevé ici** — `specs/030/plan.md` § 5.8 l'interdit pour une rouge de
    // contention : l'attribution se joue par `--workers=1`, consignée à T027.
    // Set auth cookie before page load
    const token = await loginAsDemo(context.request);
    await context.addCookies([{
      name: "kelyos_session",
      value: token,
      domain: "localhost",
      path: "/",
    }]);

    await page.goto(BASE);
    await page.waitForLoadState("networkidle");
    // The app may need a click to proceed past the boot screen
    // Look for any interactive element or wait for boot
    const boot = page.locator("text=/Press|Click|Enter|boot/i");
    if (await boot.count() > 0) {
      await boot.first().click().catch(() => {});
    }
    // Wait for main content
    await page.waitForTimeout(2000);
    // The page should have SOME content
    const body = await page.textContent("body");
    expect(body?.length).toBeGreaterThan(10);
  });

  test("E10: Dashboard OrchestratedSection renders missions list", async ({ page, context }) => {
    // Login and set cookie
    const token = await loginAsDemo(context.request);
    await context.addCookies([{ name: "kelyos_session", value: token, domain: "localhost", path: "/" }]);

    // Create a mission via API so it shows in the Dashboard
    const createRes = await context.request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "E10 dashboard test mission",
        ...(await atelierAncre(context.request, token)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
        idempotencyKey: `e10-${Date.now()}`,
      },
    });
    expect(createRes.ok()).toBeTruthy();
    const { mission: e10 } = (await createRes.json()).data;

    // Navigate to the app — le bureau n'apparaît qu'après le boot (POST
    // d'intégrité + 15 s de lecture min, ou clic « Entrer dans Kelyos ») :
    // specs/074 — 4 s + 10 s ne couvraient pas ce délai (échec E10/E11/E13/E17).
    await page.goto(BASE);
    const dockBtn = page.locator("[data-dock-item='dashboard']");
    await dockBtn.waitFor({ state: "visible", timeout: 60_000 });
    await dockBtn.click();

    // Wait for Orchestrated Section to appear
    const section = page.locator("text=Orchestrated Missions");
    await expect(section).toBeVisible({ timeout: 10_000 });

    // La mission créée PAR ce test est rendue, annexée à son identifiant serveur :
    // « la section affiche du contenu » ne prouverait pas que le panel sert la bonne mission.
    // specs/074 — le rafraîchissement de la section peut dépasser 15 s sous
    // charge parallèle (API + rendu) : budget aligné sur le timeout global.
    await expect(page.getByTestId(`dashboard-mission-${e10.id}`)).toBeVisible({ timeout: 45_000 });
    const errorText = page.locator("text=Erreur API");
    await expect(errorText).not.toBeVisible();
  });

  test("E11: Cancel button click triggers confirm dialog and API call", async ({ page, context }) => {
    const token = await loginAsDemo(context.request);
    await context.addCookies([{ name: "kelyos_session", value: token, domain: "localhost", path: "/" }]);

    // Create a mission (sync mode → immediately terminal, so cancel will return 409)
    const createRes = await context.request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "E11 cancel test",
        ...(await atelierAncre(context.request, token)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
        idempotencyKey: `e11-${Date.now()}`,
      },
    });
    expect(createRes.ok()).toBeTruthy();
    const { mission: e11 } = (await createRes.json()).data;

    // Navigate and open Dashboard (boot complet requis — voir E10)
    await page.goto(BASE);
    const dockBtn = page.locator("[data-dock-item='dashboard']");
    await dockBtn.waitFor({ state: "visible", timeout: 60_000 });
    await dockBtn.click();
    await page.locator("text=Orchestrated Missions").waitFor({ timeout: 10_000 });

    // Since execution is synchronous, all missions are terminal (succeeded).
    // The Cancel button should NOT appear for terminal missions.
    // Vérifié SUR LA LIGNE DE CETTE MISSION : compter les « Cancel » de tout le panneau
    // dépendrait des missions encore actives des autres workers du même atelier de démo.
    const e11Row = page.getByTestId(`dashboard-mission-${e11.id}`);
    await expect(e11Row).toBeVisible({ timeout: 15_000 });
    await expect(e11Row.getByTestId(`dashboard-mission-cancel-${e11.id}`)).toHaveCount(0);
    // L'état rendu est terminal : c'est ce qui rend le bouton absent, et il est lu à l'écran.
    await expect(e11Row).toContainText(/succeeded|failed|cancelled/);
  });

  test("E12: Terminal mission conflict via direct API (verified through UI state)", async ({ context }) => {
    const token = await loginAsDemo(context.request);
    await context.addCookies([{ name: "kelyos_session", value: token, domain: "localhost", path: "/" }]);

    // Create + execute a mission (sync mode → immediately terminal)
    const createRes = await context.request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "E12 conflict test",
        ...(await atelierAncre(context.request, token)),
        steps: [{ id: "s1", tool: "system.info", args: {}, dependsOn: [] }],
        idempotencyKey: `e12-${Date.now()}`,
      },
    });
    const { mission } = (await createRes.json()).data;

    // Attempt cancel → 409
    const cancelRes = await context.request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}/cancel`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE }, data: {} },
    );
    expect(cancelRes.status()).toBe(409);
    const cancelBody = await cancelRes.json();
    expect(cancelBody.error.code).toBe("conflict");

    // Verify mission state via API (confirms UI would show "succeeded")
    const getRes = await context.request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    const { mission: fetched } = (await getRes.json()).data;
    expect(fetched.state).toBe("succeeded");
  });

  test("E13: Cancel button accessibility (title, disabled state)", async ({ page, context }) => {
    const token = await loginAsDemo(context.request);
    await context.addCookies([{ name: "kelyos_session", value: token, domain: "localhost", path: "/" }]);

    await page.goto(BASE);
    const dockBtn = page.locator("[data-dock-item='dashboard']");
    await dockBtn.waitFor({ state: "visible", timeout: 60_000 });
    await dockBtn.click();
    await page.locator("text=Orchestrated Missions").waitFor({ timeout: 10_000 });

    // Check the accessible title attribute on cancel buttons (if any exist)
    const cancelBtns = page.locator('button[title="Annuler la mission"]');
    const count = await cancelBtns.count();
    if (count > 0) {
      const first = cancelBtns.first();
      await expect(first).toHaveAttribute("title", "Annuler la mission");
      await expect(first).toBeEnabled();
    }
  });

  /* ─────── LOT 12: Async execution and real cancel ─────── */

  test("E14: POST returns 202 with pending mission", async ({ request }) => {
    const res = await request.post(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "LOT12 async test",
        ...(await atelierAncre(request, sessionToken)),
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 5000 }, dependsOn: [] }],
        idempotencyKey: `lot12-e14-${Date.now()}`,
      },
    });
    // Must return 202 Accepted (not 200)
    expect(res.status()).toBe(202);
    const body = await res.json();
    expect(body.ok).toBe(true);
    const mission = body.data.mission;
    // Mission must be in 'pending' at response time (not 'running' or 'succeeded')
    expect(mission.state).toBe("pending");
    expect(mission.goal).toBe("LOT12 async test");
    expect(mission.id).toBeTruthy();

    // The mission will eventually reach terminal state — verify via GET after delay
    await new Promise((r) => setTimeout(r, 7000));
    const getRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE } },
    );
    const { mission: final } = (await getRes.json()).data;
    // Should be succeeded (the sleep tool completes after 5s)
    expect(["succeeded", "running", "timed_out"]).toContain(final.state);
  });

  test("E15: Async mission transitions to running", async ({ request }) => {
    const res = await request.post(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "LOT12 running check",
        ...(await atelierAncre(request, sessionToken)),
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 8000 }, dependsOn: [] }],
        idempotencyKey: `lot12-e15-${Date.now()}`,
      },
    });
    expect(res.status()).toBe(202);
    const { mission } = (await res.json()).data;

    // Wait a bit for the executor to claim it
    await new Promise((r) => setTimeout(r, 1500));
    const getRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE } },
    );
    const { mission: m } = (await getRes.json()).data;
    // Should be 'running' (claimed and executing) since sleep is 8s
    expect(["running", "cancel_requested"]).toContain(m.state);

    // Clean up: cancel it so we don't leave it running
    await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}/cancel`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE }, data: {} },
    );
  });

  test("E16: Real cancel of running mission via API", async ({ request }) => {
    // Create a long-running async mission
    const res = await request.post(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE },
      data: {
        goal: "LOT12 cancel running",
        ...(await atelierAncre(request, sessionToken)),
        steps: [{ id: "s1", tool: "test.sleep", args: { durationMs: 10_000 }, dependsOn: [] }],
        idempotencyKey: `lot12-e16-${Date.now()}`,
      },
    });
    expect(res.status()).toBe(202);
    const { mission } = (await res.json()).data;
    expect(mission.state).toBe("pending");

    // Wait for it to transition to running
    await new Promise((r) => setTimeout(r, 2000));

    // Cancel via API
    const cancelRes = await request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}/cancel`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE }, data: {} },
    );
    expect(cancelRes.status()).toBe(200);
    const cancelBody = await cancelRes.json();
    const cancelData = cancelBody.data;
    // Should either be confirmed (abort sent) or requested (DB state)
    expect(cancelData.state).toBe("cancel_requested");

    // Wait for finalization
    await new Promise((r) => setTimeout(r, 2000));

    // Verify final state is cancelled
    const getRes = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${mission.id}`,
      { headers: { Cookie: `kelyos_session=${sessionToken}`, Origin: BASE } },
    );
    const { mission: final } = (await getRes.json()).data;
    expect(["cancelled", "cancel_requested"]).toContain(final.state);
  });

  test("E17: Dashboard real Cancel click on running mission", async ({ page, context }) => {
    const token = await loginAsDemo(context.request);
    await context.addCookies([{ name: "kelyos_session", value: token, domain: "localhost", path: "/" }]);

    // Create async mission with long-running test.sleep. specs/074 : la
    // borne de l'outil est 60 s (`tools.ts` z.max(60_000)) — deux sommeil
    // ENCHAÎNÉS donnent ~120 s de fenêtre running, car sous 4 workers le
    // chemin UI (boot ≥15 s + navigation) dépasse les 30 s d'origine et la
    // mission `succeeded` honnêtement avant que le clic n'arrive.
    const createRes = await context.request.post(`${BASE}/api/cockpit/missions/orchestrated`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: "LOT12 E17 UI cancel target",
        ...(await atelierAncre(context.request, token)),
        steps: [
          { id: "s1", tool: "test.sleep", args: { durationMs: 60_000 }, dependsOn: [] },
          { id: "s2", tool: "test.sleep", args: { durationMs: 60_000 }, dependsOn: ["s1"] },
        ],
        idempotencyKey: `lot12-e17-${Date.now()}`,
      },
    });
    expect(createRes.status()).toBe(202);
    const { mission: created } = (await createRes.json()).data;

    // Navigate to Dashboard (boot complet requis — voir E10)
    await page.goto(BASE);
    const dockBtn = page.locator("[data-dock-item='dashboard']");
    await dockBtn.waitFor({ state: "visible", timeout: 60_000 });
    await dockBtn.click();
    await page.locator("text=Orchestrated Missions").waitFor({ timeout: 10_000 });

    // Wait for the mission to appear and be cancellable (running state → Cancel button visible).
    // LA ligne de CETTE mission : le cockpit rend les dix missions les plus récentes du
    // porteur et les autres suites E2E (même atelier de démo) roulent en parallèle ; un
    // `.first()` non annexé cliquerait sur la mission d'un autre worker et la preuve
    // mentirait sur celle qu'elle prétend annuler.
    const missionRow = page.getByTestId(`dashboard-mission-${created.id}`);
    // specs/074 — budget porté à 45 s : sous 4 workers la section met plus
    // de 15 s à refléter la mission fraîchement créée (API + rendu).
    await expect(missionRow).toBeVisible({ timeout: 45_000 });
    const cancelBtn = missionRow.getByTestId(`dashboard-mission-cancel-${created.id}`);
    await expect(cancelBtn).toBeVisible({ timeout: 30_000 });

    // Handle the confirm dialog
    page.on("dialog", (dialog) => {
      expect(dialog.type()).toBe("confirm");
      void dialog.accept();
    });

    // Click Cancel
    await cancelBtn.click();

    // Verify via API that the mission was actually cancelled. Le poll borne l'attente au
    // lieu de figer un délai : l'état demandé est lu tel que le kernel le rend, jamais supposé.
    await expect
      .poll(
        async () => {
          const res = await context.request.get(
            `${BASE}/api/cockpit/missions/orchestrated/${created.id}`,
            { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
          );
          const body = await res.json();
          return (body?.data?.mission?.state as string | undefined) ?? `(lecture impossible : ${res.status()})`;
        },
        {
          timeout: 20_000,
          message: "annulation déclenchée depuis le cockpit : le kernel ne l'a pas appliquée à la mission ciblée",
        },
      )
      .toMatch(/^(cancelled|cancel_requested)$/);
  });
});
