/**
 * Feature 006 — E2E Playwright : planificateur gouverné, cerveau local (PHASE MOTEUR 03+19).
 *
 * Serveur réel :3777 + Ollama local (bouclage 127.0.0.1:11434) + Neon (persistance
 * orchestrée). Auth : session démo via /api/session (mécanisme de test officiel).
 *
 * Ce que l'on prouve (et seulement là où c'est exécuté, l'honnêteté VII commande la
 * déclaration PROVEN) :
 *  - PL1 invariants d'honnêteté : toute planification retourne une ORIGINE ÉTIQUETÉE
 *    (llm-local | deterministic-fallback), des étapes bien formées, AUCUN outil fantôme
 *    (web_search/image_gen), rationale borné. Passe quel que soit l'état d'Ollama.
 *  - PL2 SC-005 / SC-001 : sur objectif de verticale site, cerveau chaud → origine
 *    "llm-local" avec ≥ 2 étapes ENCHAÎNées (dépendsOn) → #3 n'est plus un plan codé.
 *  - PL3 SC-002 : le plan produit par le cerveau est ACCEPTÉ puis EXÉCUTÉ par la voie
 *    gouvernée PROVEN-LIVE (orchestrated ?sync=1) → chaque tool ∈ registre serveur.
 *  - PL4 gardes : 401 sans session, 403 origine non fiable (mutating POST).
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import { buildAdmissibleTools } from "@/lib/planner/catalogue-snapshot";

const BASE = "http://localhost:3777";
const OLLAMA = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434";
const GEN_MODEL = process.env.OLLAMA_GEN_MODEL ?? "qwen3:1.7b";

/** Outils explicitement fantomatiques (jamais enregistrés) — jamais admissibles. */
const PHANTOM = new Set(["web_search", "image_gen"]);

/**
 * Vérité serveur : ids réellement enregistrés par `buildDefaultRegistry()` (hors
 * production, dev/specialized inclus) — dérivée EN DIRECT du registre, pas
 * recopiée : une liste figée ici pourrissait à chaque outil ajouté (mail.*,
 * crm.* sont entrés depuis la rédaction de ce test — specs/074). Un plan du
 * cerveau ne doit référencer QUE ces outils — c'est la mesure directe de
 * SC-002 (« 0 mission expédiée ne référence un outil absent »), indépendante
 * du succès d'exécution d'un outil à effet de bord.
 */
const KNOWN_REGISTRY = new Set(buildAdmissibleTools().map((t) => t.id));

async function loginAsDemo(request: APIRequestContext): Promise<string> {
  const res = await request.post(`${BASE}/api/session`, {
    data: { email: "demo@kelyos.dev", password: "demo" },
  });
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.ok).toBe(true);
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

/**
 * Réchauffe le modèle de génération une fois (coût à froid ~dizaines de s) depuis le
 * processus de test, pour que la planification serveuse trouve un cerveau chaud et
 * déclare honnêtement "llm-local" plutôt que de retomber en repli pour cause de délai.
 */
async function warmOllama(): Promise<void> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 120_000);
    await fetch(`${OLLAMA}/api/chat`, {
      method: "POST",
      signal: ctrl.signal,
      body: JSON.stringify({
        model: GEN_MODEL,
        stream: false,
        think: false,
        format: "json",
        messages: [{ role: "user", content: 'Réponds uniquement par {"ok":true}' }],
      }),
    }).finally(() => clearTimeout(t));
  } catch {
    // Réchauffement best-effort : un échec ne fausse pas la vérité — PL1/PL4 restent
    // valables, PL2 révélera honnêtement un repli si le cerveau n'est pas joignable.
  }
}

test.beforeAll(async () => {
  await warmOllama();
});

test.describe("Feature 006 E2E : Planificateur gouverné (cerveau local)", () => {
  // specs/074 — PL2 exige un plan `llm-local` : si Ollama local est saturé ou
  // lent au moment du appel, le planificateur rend HONNÊTEMENT un repli
  // `deterministic-fallback` (comportement correct, pas un bug). Une reprise
  // est justifiée ici — ce n'est pas du masquage : le repli reste une issue
  // valide et PL1/PL4 la couvrent déjà sans LLM.
  test.describe.configure({ retries: 1 });
  let token: string;

  test.beforeEach(async ({ request }) => {
    token = await loginAsDemo(request);
    expect(token.length).toBeGreaterThan(10);
  });

  test("PL1 : origine étiquetée + étapes formées + zéro outil fantôme (honnêteté)", async ({ request }) => {
    const res = await request.post(`${BASE}/api/planner/mission`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: { goal: "Prépare une page de vente pour le client Delta (verticale site web)." },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    const plan = body.data;

    expect(["llm-local", "deterministic-fallback"]).toContain(plan.origin);
    expect(Array.isArray(plan.steps)).toBe(true);
    expect(plan.steps.length).toBeGreaterThanOrEqual(1);
    for (const s of plan.steps) {
      expect(typeof s.id).toBe("string");
      expect(s.id.length).toBeGreaterThan(0);
      expect(typeof s.tool).toBe("string");
      expect(PHANTOM.has(s.tool)).toBe(false);
    }
    expect(typeof plan.rationale).toBe("string");
    expect(plan.rationale.length).toBeLessThanOrEqual(300);
    // Aucune étape rejetée ne doit avoir fui dans le plan soumis.
    for (const s of plan.steps) expect(PHANTOM.has(s.tool)).toBe(false);
  });

  test("PL2 : cerveau chaud → plan réel ≠ démo, ≥2 étapes enchaînées (SC-001/SC-005)", async ({ request }) => {
    const res = await request.post(`${BASE}/api/planner/mission`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: { goal: "Conçois le plan d'une page d'accueil pour une agence web : analyse du projet puis relevé d'exécution." },
    });
    expect(res.status()).toBe(200);
    const plan = (await res.json()).data;

    // Preuve que #3 n'est plus satisfait par un plan codé en dur : origine LLM locale.
    expect(plan.origin).toBe("llm-local");
    expect(plan.steps.length).toBeGreaterThanOrEqual(2);
    // Enchaînement réel : au moins une étape dépend d'une autre (dependsOn non vide).
    const chained = plan.steps.some((s: { dependsOn: string[] }) => Array.isArray(s.dependsOn) && s.dependsOn.length > 0);
    expect(chained).toBe(true);
    for (const s of plan.steps) expect(PHANTOM.has(s.tool)).toBe(false);
  });

  test("PL3 : le plan du cerveau est accepté puis journalisé par la voie gouvernée PROVEN (SC-002)", async ({ request }) => {
    // specs/074 — ce test enchaîne planification (appel LLM) + mission
    // orchestrée en mode sync : >30 s sous charge locale. Timeout dédié.
    test.setTimeout(180_000);
    // 1) produire un plan via le cerveau.
    const planRes = await request.post(`${BASE}/api/planner/mission`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: { goal: "Objectif e2e 006 PL3 : état du projet puis informations d'exécution, enchaînés." },
    });
    expect(planRes.status()).toBe(200);
    const plan = (await planRes.json()).data;
    expect(plan.steps.length).toBeGreaterThanOrEqual(1);

    // 2) SC-002 positif DIRECT : chaque outil référencé est RÉELLEMENT enregistré.
    //    (Admission fail-closed #3 ; un fantôme n'atteint jamais cette étape.)
    for (const s of plan.steps) {
      expect(KNOWN_REGISTRY.has(s.tool)).toBe(true);
      expect(PHANTOM.has(s.tool)).toBe(false);
    }

    // 3) soumettre CE plan à l'orchestration gouvernée existante (inchangée), en mode sync.
    const execRes = await request.post(`${BASE}/api/cockpit/missions/orchestrated?sync=1`, {
      headers: { Cookie: `kelyos_session=${token}`, Origin: BASE },
      data: {
        goal: plan.goal,
        ...(await atelierAncre(request, token)),
        steps: plan.steps.map((s: { id: string; tool: string; args?: Record<string, unknown>; dependsOn?: string[] }) => ({
          id: s.id,
          tool: s.tool,
          args: s.args ?? {},
          dependsOn: s.dependsOn ?? [],
        })),
        limits: plan.limits,
        idempotencyKey: `f006-pl3-${Date.now()}`,
      },
    });
    // La voie gouvernée ACCEPTE le plan (schéma + structure) : 200, mission créée.
    expect(execRes.status()).toBe(200);
    const execBody = await execRes.json();
    expect(execBody.ok).toBe(true);
    const mission = execBody.data.mission;

    // Terminal honnête : la mission est passée par la machine à états PROVEN-LIVE.
    // L'admission/risque noyau (#2) peut BLOQUER un effet à haut risque → `blocked`/
    // `partial`/`failed`/`awaiting_approval` sont des issues RÉELLES admises
    // (aucun faux succès ; `awaiting_approval` = outil à risque parqué pour
    // décision humaine — specs/074, état ajouté par la porte #09).
    expect(["succeeded", "partial", "failed", "blocked", "timed_out", "cancelled", "awaiting_approval"]).toContain(mission.state);
    // Chaque étape planifiée est JOURNALISÉE (compte == plan) avec un verdict RÉEL —
    // jamais de faux succès ni d'étape avalée. Union = EngineStepState terminal.
    // Exception honnête : `awaiting_approval` parque la mission AVANT exécution —
    // le rapport n'existe pas encore (étapes en attente de décision humaine).
    if (mission.state !== "awaiting_approval") {
      expect(mission.report).toBeTruthy();
      expect(mission.report.steps.length).toBe(plan.steps.length);
      for (const rs of mission.report.steps) {
        expect(["SUCCEEDED", "FAILED", "BLOCKED", "SKIPPED", "TIMED_OUT", "CANCELLED", "UNCERTAIN"]).toContain(rs.state);
      }
    }

    // Aucune étape ne doit échouer pour cause d'outil absent (garde négative SC-002) :
    // un échec légitime est une erreur d'OUTIL (ex. vitest.mjs absent de l'atelier
    // démo → « lanceur de tests local introuvable »), jamais une erreur
    // d'admission/inconnu. Le motif est donc restreint à l'admission :
    // « introuvable/not found » seuls mattraient des verdicts honnêtes (specs/074).
    for (const rs of mission.report?.steps ?? []) {
      if (rs.state === "FAILED" && rs.error) {
        const msg = String(rs.error.message ?? rs.error).toLowerCase();
        expect(msg).not.toMatch(/outil inconnu|unknown tool|not registered|unregistered|outil non enregistré/);
      }
    }
    // Si le cerveau a choisi des outils en lecture seule, la mission DOIT réussir
    // (preuve positive d'exécution bout-en-bout) ; sinon l'échec d'effet de bord
    // reste un verdict réel accepté ci-dessus.
    const allReadOnly = plan.steps.every((s: { tool: string }) => ["system.info", "project.analyze"].includes(s.tool));
    if (allReadOnly) expect(mission.state).toBe("succeeded");
  });

  test("PL4 : gardes d'accès — 401 sans session, 403 origine non fiable", async ({ playwright }) => {
    const fresh = await playwright.request.newContext({ baseURL: BASE });
    // Sans session → 401.
    const noAuth = await fresh.post(`${BASE}/api/planner/mission`, {
      headers: { Origin: BASE },
      data: { goal: "test sans session" },
    });
    expect(noAuth.status()).toBe(401);

    // Jeton valide mais Origine malveillante sur une mutation → 403.
    const loginRes = await fresh.post(`${BASE}/api/session`, {
      data: { email: "demo@kelyos.dev", password: "demo" },
    });
    const tk = ((loginRes.headers()["set-cookie"] ?? "").match(/kelyos_session=([^;]+)/) ?? [])[1] ?? "";
    const evil = await fresh.post(`${BASE}/api/planner/mission`, {
      headers: { Cookie: `kelyos_session=${tk}`, Origin: "http://evil.example.com" },
      data: { goal: "test origine" },
    });
    expect(evil.status()).toBe(403);
    await fresh.dispose();
  });
});
