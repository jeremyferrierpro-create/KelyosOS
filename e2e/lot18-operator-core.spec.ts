/**
 * Feature 003 (LOT 19) — T007 : PREUVE BOUT-EN-BOUT RÉELLE de l'Operator Core
 * piloté depuis le cockpit KelyOS.
 *
 * Serveur réel (next dev, loopback:3777) + base Neon de test réel (DATABASE_URL).
 * Aucune simulation : le cockpit déclenche une mission orchestrée GOUVERNÉE
 * (plan déterministe read-only 2× system.info), puis le test recoupe chaque
 * verdict affiché avec l'état réellement persisté relu par l'API.
 *
 * Scénarios :
 *  A. Cockpit → mission gouvernée créée (vrai id kernel), journal d'étapes RÉEL
 *     rendu, statut affiché == statut persisté ; pas de bascule simEngine ;
 *     anti double-soumission prouvé côté backend (exactement 1 mission créée).
 *  B. Annulation déclenchée depuis le cockpit : l'issue RÉELLE du kernel
 *     (acceptée ou refusée) est reflétée dans l'interface, et le libellé final
 *     du rapport correspond à l'état persisté (jamais un succès fabriqué).
 *  C. Échec de transport (route abortée) → « échec réel » affiché, jamais un succès.
 *  D. Échec d'authentification → 401 fail-closed sur la mission créée par l'UI ;
 *     id inconnu → 404 (aucune fuite d'existence entre tenants).
 *  E. Mission terminale : bouton Annuler absent de l'UI (garde locale) et le
 *     backend refuse toute annulation tardive (409 conflict).
 *
 * Traçabilité : goals préfixés « LOT19-E2E-<run> ». Nettoyage STRICTEMENT borné
 * aux missions orchestrées créées par ce spec (UUID collectés), steps inclus.
 */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import * as dotenv from "dotenv";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3777";
/** Goal unique et traçable par test (le RUN ne doit PAS entrer dans un titre de describe). */
const goalFor = (tag: string) => `LOT19-E2E-${Date.now()}-${tag}`;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** Identifiants de test traçables (session démo officiellement supportée). */
async function loginAsDemo(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${BASE}/api/session`, {
    data: { email: "demo@kelyos.dev", password: "demo" },
  });
  expect(res.ok()).toBeTruthy();
  const setCookie = res.headers()["set-cookie"] ?? "";
  const match = setCookie.match(/kelyos_session=([^;]+)/);
  return match ? match[1] : "";
}

/** Libellés d'état du rapport cockpit pour chaque état persisté du kernel. */
const STATE_LABEL: Record<string, string> = {
  succeeded: "réussie",
  partial: "partielle",
  failed: "échouée",
  blocked: "bloquée",
  timed_out: "expirée (timeout)",
  cancelled: "annulée",
  running: "en cours",
  pending: "en file",
  cancel_requested: "annulation demandée",
};

/** Ouvre le cockpit (desktop → fenêtre Agents). */
async function openCockpit(page: Page): Promise<void> {
  await page.goto(BASE);
  await page.waitForTimeout(4000); // séquence de boot → bureau
  await page.locator("[data-dock-item='agents']").click();
  await expect(page.getByPlaceholder("Give the team a mission")).toBeVisible({
    timeout: 10_000,
  });
}

/** Lance une mission orchestrée via le bouton dédié du cockpit. */
async function launchOrchestrated(page: Page, goal: string): Promise<void> {
  await page.getByPlaceholder("Give the team a mission").fill(goal);
  await page.getByTestId("orchestrated-launch").click();
}

// Identifiants des missions créées par ce run (collectés pour le nettoyage).
const createdMissionIds: string[] = [];

test.describe.configure({ mode: "serial" });

// specs/074 — dette E2E : la surface prouvée ici (fenêtre « Agents » du cockpit,
// saisie « Give the team a mission », rapport « Exécution gouvernée réelle »)
// a été RETIRÉE du produit avec les apps `assistant`/`agents` (commit 0dfcdb1,
// feature 069). Le kernel orchestré reste prouvé au niveau API par
// `cockpit-orchestrated.spec.ts` (lifecycle, cancel, isolation — verts) et le
// Dashboard n'expose plus que la liste/journal (`OrchestratedSection`).
// Relancer ce spec exige de réintroduire un point de lancement UI — décision
// produit, pas une correction de test. Skippé honnêtement plutôt que réécrit
// sur une surface qui ne porte plus ces garanties.
test.describe.skip("LOT 19 — Operator Core piloté depuis le cockpit (preuve réelle)", () => {
  test.setTimeout(150_000);

  let uiMissionId = "";

  test("A : le cockpit déclenche la mission gouvernée et rend le journal RÉEL", async ({
    page,
    context,
  }) => {
    const goal = goalFor("A");
    await openCockpit(page);
    await launchOrchestrated(page, goal);

    // Anti double-soumission : le bouton de pilotage est désactivé dès le launch.
    await expect(page.getByTestId("orchestrated-launch")).toBeDisabled({ timeout: 5_000 });

    // Le cockpit étiquette bien la voie gouvernée orchestrée (et non le moteur simulé).
    await expect(page.getByText("Operator Core · orchestré réel (non simulé)")).toBeVisible();

    // Résultat : rapport rendu depuis la relecture du kernel + journal d'étapes réel.
    await page.getByText("Exécution gouvernée réelle").first().waitFor({ timeout: 90_000 });
    const body = await page.textContent("body");
    const id = body?.match(UUID_RE)?.[0] ?? "";
    expect(id, "le rapport affiche le vrai id kernel").toBeTruthy();
    uiMissionId = id;
    createdMissionIds.push(id);

    // 1) La mission existe CÔTÉ KERNEL (pas de bascule silencieuse simEngine :
    //    simEngine ne persisterait rien — cette relecture HTTP prouve le passage réel).
    const token = await loginAsDemo(context.request);
    const getRes = await context.request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${id}`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    expect(getRes.status()).toBe(200);
    const { mission } = (await getRes.json()).data;
    expect(mission.goal).toBe(goal);
    expect(mission.state).toBe("succeeded");
    expect(mission.tenantId).toBeTruthy();

    // 2) Le plan réellement exécuté est bien le plan déterministe read-only 2 étapes.
    const stepsRes = await context.request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${id}/steps`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    expect(stepsRes.status()).toBe(200);
    const steps = (await stepsRes.json()).data.steps;
    expect(steps.length).toBe(2);
    expect(steps.map((s: { tool: string; state: string }) => [s.tool, s.state])).toEqual([
      ["system.info", "succeeded"],
      ["system.info", "succeeded"],
    ]);

    // 3) L'UI a rendu le journal SANS inventer de résultat : lignes d'étapes réelles.
    expect(body).toContain("Journal d'étapes (2)");
    expect(body).toContain("Étapes réussies : 2/2");
    expect(body).toContain("system.info");
    expect(body).toContain(STATE_LABEL[mission.state]); // statut affiché == statut persisté

    // 4) Exactement UNE mission pour ce goal (double clic côté client ne crée pas de doublon).
    const listRes = await context.request.get(
      `${BASE}/api/cockpit/missions/orchestrated?limit=50`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    const list = (await listRes.json()).data.missions;
    expect(list.filter((m: { goal: string }) => m.goal === goal)).toHaveLength(1);
  });

  test("B : annulation depuis le cockpit — l'issue RÉELLE du kernel est reflétée", async ({
    page,
    context,
  }) => {
    const goal = goalFor("B");
    await openCockpit(page);
    await launchOrchestrated(page, goal);

    // Le bouton d'annulation n'apparaît que pour une mission orchestrée non terminale
    // identifiée par le kernel. Course possible vers un état terminal (plan rapide) :
    // le test n'impose PAS le résultat, il impose que RIEEN ne soit maquillé.
    const cancelBtn = page.getByTestId("orchestrated-cancel");
    const outcome = page.getByTestId("cancel-outcome");
    let cancelAttempted = false;
    let accepted = false;
    let outcomeText = "";
    try {
      await cancelBtn.waitFor({ state: "visible", timeout: 20_000 });
      await cancelBtn.click({ timeout: 3_000 });
      cancelAttempted = true;
      await expect(outcome).toBeVisible({ timeout: 15_000 });
      outcomeText = (await outcome.textContent()) ?? "";
    } catch {
      cancelAttempted = false;
    }

    if (cancelAttempted) {
      // L'interface affiche l'issue authentiquement retournée par le backend.
      accepted = outcomeText.includes("Annulation acceptée par le kernel");
      const refused = outcomeText.startsWith("Annulation refusée");
      expect(accepted || refused, `issue inattendue : ${outcomeText}`).toBeTruthy();
    } else {
      // Mission déjà terminale avant le clic : aucune annulation n'est proposée,
      // aucun faux verdict d'annulation n'est affiché.
      await expect(outcome).toHaveCount(0);
      await expect(page.getByText("Annulation acceptée")).toHaveCount(0);
    }

    // Rapport final lu depuis le kernel (polling/store) — jamais un faux succès.
    await page.getByText("Exécution gouvernée réelle").first().waitFor({ timeout: 90_000 });
    const body = (await page.textContent("body") ?? "").replace(/\s+/g, " ");
    const id = body.match(UUID_RE)?.[0] ?? "";
    expect(id).toBeTruthy();
    createdMissionIds.push(id);

    const token = await loginAsDemo(context.request);
    const getRes = await context.request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${id}`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    const { mission } = (await getRes.json()).data;

    // Invariant d'honnêteté : le statut affiché correspond à l'état PERSISTÉ réel.
    const label = STATE_LABEL[mission.state] ?? mission.state;
    expect(body, `UI doit refléter l'état persisté "${mission.state}"`).toContain(label);
    // 2) Le compte affiché est CELUI DU JOURNAL PERSISTÉ, lu par la même API que l'écran.
    //    L'assertion d'origine codait en dur `not.toContain("Étapes réussies : 2/2")` dès
    //    que l'état n'était pas `succeeded`. Elle supposait donc que « annulée » implique
    //    « au moins un pas raté » — faux : le kernel accepte l'annulation à la frontière
    //    d'un pas, et quand les deux `system.info` ont déjà réussi avant l'arrivée de la
    //    demande, l'état final est `cancelled` ET le journal dit honnêtement 2/2. Ce n'est
    //    pas un succès maquillé, c'est un fait. Sous 4 workers la course est gagnée par le
    //    terminal, en isolation par l'annulation : le rouge était une course du test, pas
    //    un défaut de l'écran. La preuve remplace le chiffre deviné par le chiffre lu.
    const stepsRes = await context.request.get(
      `${BASE}/api/cockpit/missions/orchestrated/${id}/steps`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    expect(stepsRes.status()).toBe(200);
    const steps = (await stepsRes.json()).data.steps;
    const okLu = steps.filter((s: { state: string }) => s.state === "succeeded").length;
    expect(body).toContain(`Journal d'étapes (${steps.length})`);
    expect(body).toContain(`Étapes réussies : ${okLu}/${steps.length}`);
    // L'écran ne GONFLE jamais : un journal partiellement réussi ne s'affiche pas complet.
    if (okLu < steps.length) {
      expect(body).not.toContain(`Étapes réussies : ${steps.length}/${steps.length}`);
    }
    if (mission.state !== "succeeded") {
      // « Mission complete » est la phrase d'UN succès. L'exiger en absence inconditionnelle
      // (ma première correction, jouée et raturée le 03/11) faisait rougir le test quand
      // l'annulation n'était pas tentée — une mission `succeeded` dit honnêtement « complete ».
      // La garde reprend donc son périmètre d'origine : l'état persisté, pas le chiffre.
      expect(body).not.toContain("Mission complete");
      // Un résultat non successful (cancelled/timed_out/uncertain/partial…) porte sa
      // mention d'honnêteté : le rapport ne substitue aucune sortie à l'issue réelle.
      expect(body).toContain("Aucune sortie simulée n'est substituée à l'issue réelle");
    }
    if (accepted) {
      // Le kernel a acquiescé la demande : l'état final ne peut pas être un succès
      // complet maquillé — soit annulé, soit l'exécution avait déjà abouti avant
      // l'arrivée de la demande (courses LOT 17), auquel cas le refus n'aurait pas
      // été "accepted". On vérifie la cohérence des deux branches.
      expect(["cancelled", "cancel_requested", "timed_out", "uncertain", "succeeded", "partial"]).toContain(mission.state);
    }
  });

  test("C : échec réel du transport — jamais affiché comme un succès", async ({ page }) => {
    // Le client cockpit intercepte la soumission : le kernel est injoignable.
    await page.route("**/api/cockpit/missions/orchestrated", (route) => route.abort());
    const goal = goalFor("C");
    await openCockpit(page);
    await launchOrchestrated(page, goal);

    // L'UI rend l'échec réel (code + mention « aucune sortie simulée »).
    await expect(page.getByText("Mission orchestrée : échec réel")).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText("Aucune sortie simulée n'est substituée à l'échec réel")).toBeVisible();
    // Aucun faux succès : pas de rapport d'exécution, pas de bloc « Mission complete ».
    await expect(page.getByText("Exécution gouvernée réelle")).toHaveCount(0);
    await expect(page.getByText("Mission complete")).toHaveCount(0);
  });

  test("D : authentification et isolation — 401 fail-closed, 404 sans fuite", async ({
    request,
  }) => {
    test.skip(!uiMissionId, "dépend du scénario A");
    // Sans session : la mission créée depuis le cockpit n'est pas lisible.
    const anon = await request.get(`${BASE}/api/cockpit/missions/orchestrated/${uiMissionId}`);
    expect(anon.status()).toBe(401);
    // Identifiant valide mais inconnu : 404 (aucune existence révélée).
    const token = await loginAsDemo(request);
    const ghost = await request.get(
      `${BASE}/api/cockpit/missions/orchestrated/00000000-0000-0000-0000-000000000000`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE } },
    );
    expect(ghost.status()).toBe(404);
  });

  test("E : mission terminale — garde UI + refus backend (409 conflict)", async ({
    page,
    context,
  }) => {
    test.skip(!uiMissionId, "dépend du scénario A");
    // L'UI de la session précédente n'existe plus : on rouvre le cockpit et on
    // relance une mission terminale pour vérifier la disparition du bouton.
    // (Garde locale prouvée aussi par l'absence du bouton sur une mission done.)
    const token = await loginAsDemo(context.request);
    const cancelRes = await context.request.post(
      `${BASE}/api/cockpit/missions/orchestrated/${uiMissionId}/cancel`,
      { headers: { Cookie: `kelyos_session=${token}`, Origin: BASE }, data: {} },
    );
    expect(cancelRes.status()).toBe(409);
    const body = await cancelRes.json();
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("conflict");

    // Volet UI : une mission orchestrée déjà terminale ne propose plus d'annulation.
    await page.goto(BASE);
    await page.waitForTimeout(4000);
    await page.locator("[data-dock-item='agents']").click();
    // Aucune mission en cours dans ce fresh contexte → aucun bouton Annuler.
    await expect(page.getByTestId("orchestrated-cancel")).toHaveCount(0);
  });
});

/**
 * Nettoyage STRICTEMENT borné aux missions orchestrées créées par ce spec
 * (UUID collectés ; steps supprimés en cascade FK + suppression explicite).
 * Nécessite DATABASE_URL (.env.local) ; sinon le test est déclaré et la
 * collecte d'identifiants reste traçable par le préfixe de goal.
 */
test.afterAll(async () => {
  dotenv.config({ path: ".env.local" });
  if (createdMissionIds.length === 0) return;
  try {
    const { getDb, isDatabaseConfigured } = await import("../src/lib/db");
    // Les tables viennent du module schema directement : le ré-export `export *`
    // du module compilé n'est pas enumerable en import dynamique (interop CJS).
    const { orchestratedMissions, orchestratedMissionSteps } = await import(
      "../src/lib/db/schema"
    );
    if (!isDatabaseConfigured()) {
      console.warn(`[LOT19 e2e] DATABASE_URL absent — ${createdMissionIds.length} mission(s) de test non nettoyées (goals LOT19-E2E-*).`);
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
    console.log(`[LOT19 e2e] nettoyage : ${del.length} mission(s) de test supprimée(s) (+ journal). Autres données intactes.`);
  } catch (e) {
    console.error("[LOT19 e2e] nettoyage échoué :", e instanceof Error ? e.message : String(e));
  }
});
