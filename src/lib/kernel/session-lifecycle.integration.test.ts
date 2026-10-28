/**
 * Feature 005 / US2 — REAL session-lifecycle integration tests (non-prod dev DB ONLY).
 *
 * Exercises the true persistence path against the qualified development Neon DB (LOT 37):
 * server-side create → read/validate → targeted revoke → GLOBAL revoke → refuse revoked →
 * sliding renewal respecting the absolute cap. It runs ONLY when a `DATABASE_URL` is
 * configured; otherwise the whole suite is SKIPPED (never counted as a pass).
 *
 * ISOLATION: two throwaway NON-demo tenants/users (A multi-session, B control) with unique
 * run-scoped e-mails; the shared demo tenant is NEVER touched; afterAll deletes ONLY the
 * self-created tenants (cascade removes their sessions). No plaintext token is ever stored.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelSessions, kernelTenants } from "@/lib/db";
import { login } from "./login";
import { provisionRealUser } from "./identities";
import { resolveAuth } from "./auth";
import { defaultStore } from "./store";
import { hashToken } from "./token";
import {
  renewSession,
  revokeAllSessionsForPrincipal,
  revokeSession,
} from "./session";
import { realSessionAbsoluteTtlMs } from "./config";

const SECRET = "integration-us2-secret-0123456789abcdef-0123456789abcdef";
const HOUR = 60 * 60 * 1000;

const dbConfigured = isDatabaseConfigured();

async function sessionRow(tokenHash: string) {
  const [row] = await getDb()
    .select({ id: kernelSessions.id, tokenHash: kernelSessions.tokenHash, revokedAt: kernelSessions.revokedAt, createdAt: kernelSessions.createdAt, expiresAt: kernelSessions.expiresAt })
    .from(kernelSessions)
    .where(eq(kernelSessions.tokenHash, tokenHash))
    .limit(1);
  return row ?? null;
}

describe.skipIf(!dbConfigured)(
  "US2 — cycle de vie RÉEL des sessions (base dev/test, migration 0012 appliquée)",
  () => {
    const run = crypto.randomUUID().slice(0, 8);
    const password = "correct horse battery staple";
    const aEmail = `us2a-${run}@example.test`;
    const bEmail = `us2b-${run}@example.test`;
    let tenantA = "";
    let tenantB = "";
    let principalA = "";
    let principalB = "";

    beforeAll(async () => {
      vi.stubEnv("KELYOS_RUNTIME_SECRET", SECRET);
      const a = await provisionRealUser({ email: aEmail, password, tenantSlug: `us2a-${run}`, label: "US2 A", status: "active", verified: true, scopes: ["identity:read", "mission:read"] });
      const b = await provisionRealUser({ email: bEmail, password, tenantSlug: `us2b-${run}`, label: "US2 B", status: "active", verified: true, scopes: ["identity:read", "mission:read"] });
      tenantA = a.tenantId;
      tenantB = b.tenantId;
      principalA = a.principalId;
      principalB = b.principalId;
    });

    afterAll(async () => {
      const db = getDb();
      // Delete ONLY the self-created throwaway tenants (cascade removes their sessions).
      if (tenantA) await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantA));
      if (tenantB) await db.delete(kernelTenants).where(eq(kernelTenants.id, tenantB));
      vi.unstubAllEnvs();
    });

    it("creates a REAL session persisted server-side with NO plaintext token", async () => {
      const res = await login({ email: aEmail, password });
      const h = await hashToken(res.token);
      const row = await sessionRow(h);
      expect(row).not.toBeNull();
      expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row!.tokenHash).not.toBe(res.token); // raw bearer is NEVER stored
      expect(row!.revokedAt).toBeNull();

      const auth = await resolveAuth(`Bearer ${res.token}`, defaultStore());
      expect(auth.principal.id).toBe(principalA);
      expect(auth.tenant.id).toBe(tenantA);
    });

    it("logout revokes ONLY the current session (multi-tab preserved) and is idempotent", async () => {
      const s1 = await login({ email: aEmail, password });
      const s2 = await login({ email: aEmail, password });

      expect(await revokeSession(s1.token)).toBe(true);
      // The revoked bearer is refused by resolveAuth (server-side, not just cookie deletion).
      await expect(resolveAuth(`Bearer ${s1.token}`, defaultStore())).rejects.toMatchObject({ code: "unauthorized" });
      // A DIFFERENT live session of the SAME principal is untouched (AC5).
      const auth = await resolveAuth(`Bearer ${s2.token}`, defaultStore());
      expect(auth.principal.id).toBe(principalA);
      // Idempotent: revoking an already-revoked session is a no-op.
      expect(await revokeSession(s1.token)).toBe(false);
      // Non-destructive: the row still EXISTS (revoked flag set), never deleted.
      const row = await sessionRow(await hashToken(s1.token));
      expect(row).not.toBeNull();
      expect(row!.revokedAt).not.toBeNull();
    });

    it("GLOBAL revoke cuts ALL a principal's sessions and none other (SC-005)", async () => {
      const a1 = await login({ email: aEmail, password });
      const a2 = await login({ email: aEmail, password });
      const b1 = await login({ email: bEmail, password });

      const count = await revokeAllSessionsForPrincipal(principalA);
      expect(count).toBeGreaterThanOrEqual(2); // a1 + a2 (plus any earlier still-active)

      for (const tok of [a1.token, a2.token]) {
        await expect(resolveAuth(`Bearer ${tok}`, defaultStore())).rejects.toMatchObject({ code: "unauthorized" });
      }
      // Another principal's live session is completely unaffected.
      const bAuth = await resolveAuth(`Bearer ${b1.token}`, defaultStore());
      expect(bAuth.principal.id).toBe(principalB);
      // Idempotent: a second global revoke revokes nothing new.
      expect(await revokeAllSessionsForPrincipal(principalA)).toBe(0);
    });

    it("sliding renewal extends expiry but NEVER past the absolute cap, without changing identity", async () => {
      const res = await login({ email: aEmail, password });
      const h = await hashToken(res.token);

      // (a) Extend a nearly-expired live session.
      const nearExpiry = new Date(Date.now() + 30 * 60 * 1000);
      await getDb().update(kernelSessions).set({ expiresAt: nearExpiry, revokedAt: null }).where(eq(kernelSessions.tokenHash, h));
      const renewed = await renewSession(res.token);
      expect(renewed).not.toBeNull();
      expect(Date.parse(renewed!)).toBeGreaterThan(nearExpiry.getTime());

      // (b) Age the session close to the absolute cap, then renew → clamped, not over.
      const abs = realSessionAbsoluteTtlMs();
      const oldCreated = new Date(Date.now() - (abs - 2 * HOUR)); // 2h before the deadline
      await getDb().update(kernelSessions).set({ createdAt: oldCreated, expiresAt: new Date(Date.now() + 30 * 60 * 1000) }).where(eq(kernelSessions.tokenHash, h));
      const capped = await renewSession(res.token);
      expect(capped).not.toBeNull();
      const deadline = oldCreated.getTime() + abs;
      expect(Date.parse(capped!)).toBeLessThanOrEqual(deadline + 1000); // NEVER beyond 30d
      expect(Date.parse(capped!)).toBeGreaterThan(Date.now()); // still a valid future expiry

      // Renewal changed ONLY the expiry — identity/tenant/scopes are server-authoritative.
      const auth = await resolveAuth(`Bearer ${res.token}`, defaultStore());
      expect(auth.principal.id).toBe(principalA);
      expect(auth.tenant.id).toBe(tenantA);
      expect(auth.principal.scopes).toEqual(["identity:read", "mission:read"]);
    });

    it("a revoked session is refused; renewing it does NOT resurrect it", async () => {
      const res = await login({ email: aEmail, password });
      expect(await revokeSession(res.token)).toBe(true);
      expect(await renewSession(res.token)).toBeNull(); // revoked sessions are never renewed
      await expect(resolveAuth(`Bearer ${res.token}`, defaultStore())).rejects.toMatchObject({ code: "unauthorized" });
    });
  },
);
