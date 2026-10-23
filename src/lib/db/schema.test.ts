import { describe, it, expect } from "vitest";
import { projects, missions, artifacts, settings, dwwmModules } from "./schema";
import { isDatabaseConfigured } from "./index";
import crypto from "node:crypto";

describe("Database Schema & Configuration", () => {
  it("should have valid Drizzle table definitions", () => {
    expect(projects).toBeDefined();
    expect(missions).toBeDefined();
    expect(artifacts).toBeDefined();
    expect(settings).toBeDefined();
    expect(dwwmModules).toBeDefined();
  });

  it("should report database as unconfigured when DATABASE_URL is empty", () => {
    const originalUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    expect(isDatabaseConfigured()).toBe(false);
    if (originalUrl) process.env.DATABASE_URL = originalUrl;
  });

  it("should compute valid SHA-256 checksum for artifact integrity check", () => {
    const sampleContent = "# Spécification Navbar\n\nComposant React 19 complet.";
    const hash = crypto.createHash("sha256").update(sampleContent, "utf8").digest("hex");
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
  });
});
