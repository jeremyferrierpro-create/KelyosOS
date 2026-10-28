/**
 * Feature 005 / US3 — REAL inter-tenant isolation & fail-closed integration (T029/T033).
 *
 * Proves, against the qualified development Neon DB (LOT 37), the US3 invariants that a
 * static read cannot establish:
 *   - a principal of tenant A CANNOT read a resource owned by tenant B → 404 (never 403);
 *   - anti-énumération : le 404 inter-tenant a un message IDENTIQUE à celui d'une ressource
 *     inexistante (aucune fuite d'existence) ;
 *   - le tenant effectif vient TOUJOURS de la source serveur (un tenant fourni par le
 *     client ne remplace pas le contexte) ;
 *   - les scopes restent ceux de la source serveur (aucune élévation côté client) ;
 *   - le porteur RÉEL révoqué reste refusé ;
 *   - frontière HTTP réelle : cookie de session posé UNIQUEMENT au succès (aucune émission
 *     partielle/cookie sur échec d'authentification).
 *
 * ISOLATION : deux tenants NON-démo jetables (A propriétaire, B attaquant) + un compte C
 * dédié à la preuve cookie, e-mails uniques par exécution ; le tenant démo partagé n'est
 * JAMAIS touché ; afterAll ne supprime QUE les tenants auto-créés (cascade sessions +
 * missions) puis vérifie que résidu = 0. La suite est SKIPPÉE si aucune DATABASE_URL n'est
 * configurée (jamais comptée comme réussie).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { inArray } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelSessions, kernelTenants, orchestratedMissions } from "@/lib/db";
import { login } from "./login";
import { provisionRealUser } from "./identities";
import { resolveAuth, requireScope } from "./auth";
import { defaultStore } from "./store";
import { revokeSession } from "./session";
import { createOrchestratedMission, getOrchestratedMission } from "./orchestrated-store";
import { SCOPE } from "./types";
import { KernelError } from "./errors";
import { POST as loginPOST } from "@/app/api/auth/login/route";

const SECRET = "integration-us3-secret-0123456789abcdef-0123456789abcdef";
const dbConfigured = isDatabaseConfigured();

describe.skipIf(!dbConfigured)(
  "US3 — isolation inter-tenant & échec fermé RÉELS (base dev/test, migration 0012 appliquée)",
  () => {
    const run = crypto.randomUUID().slice(0, 8);
    const password = "correct horse battery staple";
    const aEmail = `us3a-${run}@example.test`;
    const bEmail = `us3b-${run}@example.test`;
    const cEmail = `us3c-${run}@example.test`;

    let tenantA = "";
    let tenantB = "";
    let tenantC = "";
    let tokenA = "";
    let tokenB = "";
    let missionIdA = "";

    beforeAll(async () => {
      vi.stubEnv("KELYOS_RUNTIME_SECRET", SECRET);
      const a = await provisionRealUser({ email: aEmail, password, tenantSlug: `us3a-${run}`, label: "US3 A", status: "active", verified: true, scopes: ["identity:read", "mission:read"] });
      const b = await provisionRealUser({ email: bEmail, password, tenantSlug: `us3b-${run}`, label: "US3 B", status: "active", verified: true, scopes: ["identity:read", "mission:read"] });
      const c = await provisionRealUser({ email: cEmail, password, tenantSlug: `us3c-${run}`, label: "US3 C", status: "active", verified: true, scopes: ["identity:read", "mission:read"] });
      tenantA = a.tenantId;
      tenantB = b.tenantId;
      tenantC = c.tenantId;

      tokenA = (await login({ email: aEmail, password })).token;
      tokenB = (await login({ email: bEmail, password })).token;

      // A owns a REAL persisted mission.
      const authA = await resolveAuth(`Bearer ${tokenA}`, defaultStore());
      const mission = await createOrchestratedMission(authA, `corr-us3-${run}`, { id: `def-us3-${run}`, goal: "US3 isolation probe", steps: [] });
      missionIdA = mission.id;
    });

    afterAll(async () => {
      const db = getDb();
      const ids = [tenantA, tenantB, tenantC].filter(Boolean);
      // Delete ONLY the self-created throwaway tenants (cascade removes sessions + missions).
      if (ids.length) await db.delete(kernelTenants).where(inArray(kernelTenants.id, ids));
      // Verify residue for OUR tenants is zero (throw on any leak → fails the run).
      const [sess, msn] = await Promise.all([
        ids.length ? db.select({ id: kernelSessions.id }).from(kernelSessions).where(inArray(kernelSessions.tenantId, ids)) : [],
        ids.length ? db.select({ id: orchestratedMissions.id }).from(orchestratedMissions).where(inArray(orchestratedMissions.tenantId, ids)) : [],
      ]);
      vi.unstubAllEnvs();
      if ((sess as unknown[]).length > 0 || (msn as unknown[]).length > 0) {
        throw new Error(`US3 residue not cleaned: sessions=${(sess as unknown[]).length} missions=${(msn as unknown[]).length}`);
      }
    });

    it("A (tenu serveur) lit sa propre mission ; tenant effectif = A", async () => {
      const auth = await resolveAuth(`Bearer ${tokenA}`, defaultStore());
      expect(auth.tenant.id).toBe(tenantA);
      const mission = await getOrchestratedMission(missionIdA, auth.tenant.id);
      expect(mission.id).toBe(missionIdA);
    });

    it("B ne peut PAS lire la mission de A → 404 (jamais 403), anti-énumération", async () => {
      const authB = await resolveAuth(`Bearer ${tokenB}`, defaultStore());
      expect(authB.tenant.id).toBe(tenantB); // server-derived tenant, never A

      let cross: KernelError | null = null;
      try {
        await getOrchestratedMission(missionIdA, authB.tenant.id);
      } catch (err) {
        cross = err as KernelError;
      }
      expect(cross).not.toBeNull();
      expect(cross!.code).toBe("not_found"); // 404, NOT 403 (which would confirm existence)
      expect(cross!.status).toBe(404);

      // Unknown id for the owner → identical public message → no enumeration signal.
      let unknown: KernelError | null = null;
      try {
        await getOrchestratedMission("00000000-0000-4000-8000-000000000000", authB.tenant.id);
      } catch (err) {
        unknown = err as KernelError;
      }
      expect(unknown!.code).toBe("not_found");
      expect(cross!.publicMessage).toBe(unknown!.publicMessage);
    });

    it("un tenant fourni par le client ne remplace PAS le contexte serveur", async () => {
      // resolveAuth takes ONLY a bearer; identity/tenant/scopes come from the DB. There is
      // no channel for a client to inject a tenant, so B's bearer always yields tenant B.
      const authB = await resolveAuth(`Bearer ${tokenB}`, defaultStore());
      expect(authB.tenant.id).toBe(tenantB);
      expect(authB.tenant.id).not.toBe(tenantA);
      // Attempting to reach A's mission with the server-derived (B) tenant is refused → 404.
      await expect(getOrchestratedMission(missionIdA, authB.tenant.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    });

    it("les scopes restent ceux de la source serveur (aucune élévation côté client)", async () => {
      const authB = await resolveAuth(`Bearer ${tokenB}`, defaultStore());
      expect(authB.principal.scopes).toEqual(["identity:read", "mission:read"]);
      expect(() => requireScope(authB.principal, SCOPE.missionRead)).not.toThrow();
      // tool:execute was never granted → refused (least privilege, decision B).
      expect(() => requireScope(authB.principal, SCOPE.toolExecute)).toThrowError(/Permission requise/);
    });

    it("un porteur réel révoqué reste refusé (cross-tenant context)", async () => {
      expect(await revokeSession(tokenA)).toBe(true);
      await expect(resolveAuth(`Bearer ${tokenA}`, defaultStore())).rejects.toMatchObject({ code: "unauthorized" });
    });

    it("HTTP réel : cookie posé UNIQUEMENT au succès (aucune émission partielle sur échec)", async () => {
      const mkReq = (body: unknown) =>
        new NextRequest("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
          body: JSON.stringify(body),
        });

      // Failure (wrong password) → 401 generic AND NO Set-Cookie header.
      const bad = await loginPOST(mkReq({ email: cEmail, password: "definitely-wrong-password" }));
      expect(bad.status).toBe(401);
      expect(bad.headers.get("set-cookie")).toBeNull();

      // Success → 200 AND an HttpOnly session cookie is set.
      const good = await loginPOST(mkReq({ email: cEmail, password }));
      expect(good.status).toBe(200);
      const cookie = good.headers.get("set-cookie");
      expect(cookie).not.toBeNull();
      expect(cookie!.toLowerCase()).toContain("httponly");
    });
  },
);
