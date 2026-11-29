import { defineConfig } from "@playwright/test";

/**
 * KELYOS E2E test configuration (LOT 10).
 * Uses the dev server with demo authentication.
 * Default target: loopback dev server on port 3777 (started on demand).
 * E2E_BASE_URL may point at an already-running dev server (Next 16 allows
 * only ONE dev server per project directory — an existing instance is reused
 * thanks to reuseExistingServer, instead of failing to spawn a second one).
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3777";
const port = Number(new URL(baseURL).port || 80);

export default defineConfig({
  testDir: "./e2e",
  // specs/074 — 30 s était structurellement intenable ici : le bureau
  // n'apparaît qu'après le boot (POST d'intégrité + 15 s de lecture mini,
  // Boot.tsx) puis les pages lourdes compilent à froid sous 4 workers.
  // 8 échecs « timeout 30 s » sur le run complet étaient TOUS verts en
  // série — budget relevé, assertions inchangées (aucun affaiblissement).
  timeout: 60_000,
  retries: 0,
  // specs/074 — dette E2E : les specs `audit-*` et `voice-debug` sont des
  // sondes d'audit MANUELLES (en-tête « Usage : npx playwright test … »,
  // timeouts 4–5 min, pilotage voix complet avec faux périphérique). Ce ne
  // sont pas des portes de régression : les laisser dans la suite par défaut
  // faisait échouer `playwright test` sur de la dette exploratoire. Elles
  // restent exécutables explicitement (`npx playwright test e2e/audit-…`).
  testIgnore: ["**/audit-*.spec.ts", "**/voice-debug.spec.ts"],
  // specs/074 — mesure : à 4 workers (défaut), la suite rend 2–8 échecs
  // ALÉATOIRES par passe, tous des timeouts internes (5–30 s) sur des specs
  // vertes en série — le dev server Next + Neon + Ollama saturent. À 2
  // workers la contention retombe sous les budgets ; les assertions sont
  // inchangées (aucun affaiblissement, seule la concurrence diminue).
  workers: 2,
  use: {
    baseURL,
    headless: true,
    trace: "off",
  },
  webServer: {
    command: `node node_modules/next/dist/bin/next dev --port ${port}`,
    port,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
