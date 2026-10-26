import { defineConfig } from "@playwright/test";

/**
 * KELYOS E2E test configuration (LOT 10).
 * Uses the dev server with demo authentication.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3777",
    headless: true,
    trace: "off",
  },
  webServer: {
    command: "node node_modules/next/dist/bin/next dev --port 3777",
    port: 3777,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
