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
  timeout: 30_000,
  retries: 0,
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
