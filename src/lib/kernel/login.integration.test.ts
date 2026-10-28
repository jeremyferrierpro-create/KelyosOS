/**
 * Feature 005 / US1 — REAL integration tests (non-prod DB ONLY).
 *
 * Unlike the offline unit tests, these exercise the WHOLE path against an actual
 * database: provisioning a real (non-demo) account, Argon2id verification, session
 * mint into `kernel_sessions`, and re-resolution through `resolveAuth`. This is the
 * only place that can approach PROVEN-LIVE behavior — and it runs ONLY when a
 * `DATABASE_URL` (dev/test) is configured AND migration 0012 has been applied.
 *
 * It is intentionally `skipIf`-gated so an absent/migrated DB never produces a fake
 * pass, and never touches a production database (LOT 35 §5–§7). B5 stays NOT_PROVEN.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  getDb,
  isDatabaseConfigured,
  kernelCredentials,
  kernelIdentities,
  kernelPrincipals,
  kernelTenants,
} from "@/lib/db";
import { login } from "./login";
import { provisionRealUser } from "./identities";
import { hashPassword } from "./credentials";
import { resolveAuth } from "./auth";
import { defaultStore } from "./store";

const SECRET = "integration-test-secret-0123456789abcdef-0123456789abcdef";
const GENERIC = "Identifiants invalides.";

const dbConfigured = isDatabaseConfigured();

describe.skipIf(!dbConfigured)(
  "login — intégration RÉELLE (base dev/test, migration 0012 appliquée)",
  () => {
    const run = crypto.randomUUID().slice(0, 8);
    const slug = `itest-${run}`;
    const goodEmail = `good-${run}@example.test`;
    const pendingEmail = `pending-${run}@example.test`;
    const goodPassword = "correct horse battery staple";
    let tenantId = "";
    // Throwaway ISOLATED demo tenant (its own slug) — NEVER the shared cockpit demo tenant.
    const demoSlug = `itest-demo-${run}`;
    const demoEmail = `demo-${run}@example.test`;
    let demoTenantId = "";

    beforeAll(async () => {
      vi.stubEnv("KELYOS_RUNTIME_SECRET", SECRET);
      const good = await provisionRealUser({
        email: goodEmail,
        password: goodPassword,
        tenantSlug: slug,
        label: "IT Good",
        status: "active",
        verified: true,
        scopes: ["identity:read", "mission:read"],
      });
      tenantId = good.tenantId;
      await provisionRealUser({
        email: pendingEmail,
        password: goodPassword,
        tenantSlug: slug,
        label: "IT Pending",
        status: "pending",
        verified: false,
      });

      // Seed a VALID, active, verified credential that lives in a DEMO tenant, to prove
      // the real login path refuses it solely because the tenant is a demo tenant.
      const [dt] = await getDb()
        .insert(kernelTenants)
        .values({ slug: demoSlug, name: demoSlug, isDemo: true })
        .returning({ id: kernelTenants.id });
      demoTenantId = dt.id;
      const [dp] = await getDb()
        .insert(kernelPrincipals)
        .values({ tenantId: dt.id, label: "IT Demo Principal", kind: "human", scopes: ["identity:read", "mission:read"], status: "active" })
        .returning({ id: kernelPrincipals.id });
      await getDb()
        .insert(kernelIdentities)
        .values({ principalId: dp.id, tenantId: dt.id, email: demoEmail, emailVerifiedAt: new Date() });
      await getDb().insert(kernelCredentials).values({ principalId: dp.id, passwordHash: await hashPassword(goodPassword) });
    });

    afterAll(async () => {
      // Cascade removes principals/identities/credentials/sessions of BOTH test tenants.
      // Only the self-created throwaway tenants are deleted — no shared/demo data touched.
      const db = getDb();
      if (tenantId) await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantId));
      if (demoTenantId) await db.delete(kernelTenants).where(eq(kernelTenants.id, demoTenantId));
      vi.unstubAllEnvs();
    });

    it("correct password mints a session that resolves to the server-owned principal", async () => {
      const res = await login({ email: goodEmail, password: goodPassword });
      expect(res.token).toMatch(/^[0-9a-f]{64}$/);
      expect(res.tenantId).toBe(tenantId);
      expect(res.scopes).toEqual(["identity:read", "mission:read"]);

      const auth = await resolveAuth(`Bearer ${res.token}`, defaultStore());
      expect(auth.principal.id).toBe(res.principalId);
      expect(auth.tenant.id).toBe(tenantId);
      expect(auth.principal.scopes).toContain("mission:read");
    });

    it("normalizes case/whitespace on the e-mail key", async () => {
      const res = await login({ email: `  ${goodEmail.toUpperCase()}  `, password: goodPassword });
      expect(res.principalId).toBeTruthy();
    });

    it("wrong password → generic 401", async () => {
      await expect(login({ email: goodEmail, password: "totally-wrong" })).rejects.toMatchObject({
        code: "unauthorized",
        publicMessage: GENERIC,
      });
    });

    it("unknown e-mail → the SAME generic 401 (no existence leak)", async () => {
      let known = "";
      let unknown = "";
      try {
        await login({ email: goodEmail, password: "totally-wrong" });
      } catch (e) {
        known = (e as { publicMessage: string }).publicMessage;
      }
      try {
        await login({ email: `nope-${run}@example.test`, password: "whatever-xx" });
      } catch (e) {
        unknown = (e as { publicMessage: string }).publicMessage;
      }
      expect(known).toBe(GENERIC);
      expect(unknown).toBe(GENERIC);
    });

    it("pending/unverified account → generic 401 (B4-bis)", async () => {
      await expect(login({ email: pendingEmail, password: goodPassword })).rejects.toMatchObject({
        publicMessage: GENERIC,
      });
    });

    it("a VALID credential in a DEMO tenant is still refused (#6 real-vs-demo separation)", async () => {
      // Correct password, active, verified — refused ONLY because the tenant is a demo one.
      await expect(login({ email: demoEmail, password: goodPassword })).rejects.toMatchObject({
        code: "unauthorized",
        publicMessage: GENERIC,
      });
    });

    it("resolved scopes are server-owned and minimal, no tool:execute, tenant coherent (#9/#10)", async () => {
      const res = await login({ email: goodEmail, password: goodPassword });
      const auth = await resolveAuth(`Bearer ${res.token}`, defaultStore());
      // Exactly the grants the SERVER provisioned — the client supplied no scopes anywhere.
      expect(auth.principal.scopes).toEqual(["identity:read", "mission:read"]);
      expect(auth.principal.scopes).not.toContain("tool:execute");
      expect(auth.principal.tenantId).toBe(auth.tenant.id); // principal/tenant coherence
      expect(auth.tenant.isDemo).toBe(false);
    });
  },
);
