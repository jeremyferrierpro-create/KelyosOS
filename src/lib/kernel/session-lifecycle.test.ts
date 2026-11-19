/**
 * Feature 005 / US2 — session-lifecycle unit tests (REAL logic, OFFLINE, no DB).
 *
 * Two deterministic, DB-free layers are proven here:
 *  - `resolveAuth` fail-closed behavior for valid / expired / revoked / unknown /
 *    malformed bearers, using the in-memory store (contract only — NOT PROVEN-LIVE);
 *  - the PURE server-authoritative sliding computation `computeRenewedExpiry`
 *    (extends, clamps to the absolute cap, never downgrades, never for a dead session,
 *    and reasons ONLY about time so it cannot change identity/tenant/scopes).
 * The real persistence path (create → read → targeted/global revoke → refuse → cleanup)
 * is proven live in `session-lifecycle.integration.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveAuth } from "./auth";
import { InMemoryKernelStore } from "./store";
import { hashToken } from "./token";
import { computeRenewedExpiry, DEMO_SCOPES } from "./session";
import { DEFAULT_REAL_USER_SCOPES } from "./identities";
import { demoSessionTtlMs, realSessionAbsoluteTtlMs, realSessionTtlMs } from "./config";
import type { Principal, Session, Tenant } from "./types";
import { SCOPE } from "./types";

const SECRET = "unit-lifecycle-secret-0123456789abcdef-0123456789abcdef";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Builds an in-memory store holding one REAL (non-demo) principal + a session for `token`. */
async function seed(opts: { expiresAt?: Date | null; revokedAt?: Date | null } = {}) {
  const store = new InMemoryKernelStore();
  const tenant: Tenant = { id: "t1", slug: "real-co", name: "Real Co", isDemo: false, createdAt: new Date(0).toISOString() };
  const principal: Principal = { id: "p1", tenantId: "t1", label: "u1", kind: "human", scopes: ["identity:read", "mission:read"] };
  store.addTenant(tenant).addPrincipal(principal);
  const token = "b".repeat(64);
  const session: Session = {
    id: "s1",
    principalId: "p1",
    tenantId: "t1",
    tokenHash: await hashToken(token),
    createdAt: new Date(Date.now() - HOUR).toISOString(),
    expiresAt:
      opts.expiresAt === undefined
        ? new Date(Date.now() + HOUR).toISOString()
        : opts.expiresAt === null
          ? null
          : opts.expiresAt.toISOString(),
    revokedAt: opts.revokedAt ? opts.revokedAt.toISOString() : null,
  };
  store.addSession(session);
  return { store, token };
}

describe("resolveAuth — US2 lifecycle states (offline, in-memory)", () => {
  beforeEach(() => vi.stubEnv("KELYOS_RUNTIME_SECRET", SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it("valid live session resolves to the SERVER-owned principal + scopes", async () => {
    const { store, token } = await seed();
    const auth = await resolveAuth(`Bearer ${token}`, store);
    expect(auth.principal.id).toBe("p1");
    expect(auth.tenant.id).toBe("t1");
    expect(auth.principal.scopes).toEqual(["identity:read", "mission:read"]);
  });

  it("expired session → refused (401 'Session expirée.')", async () => {
    const { store, token } = await seed({ expiresAt: new Date(Date.now() - 1000) });
    await expect(resolveAuth(`Bearer ${token}`, store)).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("revoked session → refused (401 'Session révoquée.')", async () => {
    const { store, token } = await seed({ revokedAt: new Date(Date.now() - 1000) });
    await expect(resolveAuth(`Bearer ${token}`, store)).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("an expired session is refused even when ALSO not revoked (expiry is authority)", async () => {
    const { store, token } = await seed({ expiresAt: new Date(Date.now() - DAY) });
    await expect(resolveAuth(`Bearer ${token}`, store)).rejects.toBeTruthy();
  });

  it("unknown / malformed bearer → refused (fail-closed)", async () => {
    const { store } = await seed();
    await expect(resolveAuth(`Bearer ${"c".repeat(64)}`, store)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(resolveAuth("not-a-bearer-header", store)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(resolveAuth(null, store)).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("a revoked REAL session does not fall back to any other identity (no demo bypass)", async () => {
    const { store, token } = await seed({ revokedAt: new Date() });
    // The refused bearer must never resolve to a demo principal or a default identity.
    await expect(resolveAuth(`Bearer ${token}`, store)).rejects.toMatchObject({ code: "unauthorized" });
  });
});

describe("computeRenewedExpiry — pure sliding renewal + 30-day absolute cap", () => {
  const now = 1_000_000_000_000; // fixed epoch for determinism
  const ttl = 8 * HOUR;
  const abs = 30 * DAY;

  it("extends a soon-to-expire live session to now+ttl", () => {
    const r = computeRenewedExpiry({ nowMs: now, createdAtMs: now - DAY, currentExpiresAtMs: now + 60_000, ttlMs: ttl, absoluteTtlMs: abs });
    expect(r.shouldRenew).toBe(true);
    expect(r.newExpiresAtMs).toBe(now + ttl);
  });

  it("does NOT renew when already at/after the candidate (no needless writes)", () => {
    const r = computeRenewedExpiry({ nowMs: now, createdAtMs: now - DAY, currentExpiresAtMs: now + ttl, ttlMs: ttl, absoluteTtlMs: abs });
    expect(r.shouldRenew).toBe(false);
    expect(r.newExpiresAtMs).toBeNull();
  });

  it("never downgrades a session that expires after the candidate", () => {
    const r = computeRenewedExpiry({ nowMs: now, createdAtMs: now - DAY, currentExpiresAtMs: now + 10 * HOUR, ttlMs: ttl, absoluteTtlMs: abs });
    expect(r.shouldRenew).toBe(false);
  });

  it("CLAMPS the renewal to createdAt + absolute when nearing the 30-day cap", () => {
    const createdAt = now - (abs - 2 * HOUR); // 2h before the absolute deadline
    const r = computeRenewedExpiry({ nowMs: now, createdAtMs: createdAt, currentExpiresAtMs: now + 30 * 60_000, ttlMs: ttl, absoluteTtlMs: abs });
    expect(r.shouldRenew).toBe(true);
    expect(r.newExpiresAtMs).toBe(createdAt + abs); // capped, NOT now+ttl
    expect(r.newExpiresAtMs!).toBeLessThanOrEqual(createdAt + abs);
  });

  it("refuses renewal once the absolute lifetime has passed (must re-authenticate)", () => {
    const createdAt = now - (abs + 60_000);
    const r = computeRenewedExpiry({ nowMs: now, createdAtMs: createdAt, currentExpiresAtMs: null, ttlMs: ttl, absoluteTtlMs: abs });
    expect(r.shouldRenew).toBe(false);
    expect(r.newExpiresAtMs).toBeNull();
  });

  it("treats a null current expiry as renewable (bounded by the cap)", () => {
    const r = computeRenewedExpiry({ nowMs: now, createdAtMs: now - DAY, currentExpiresAtMs: null, ttlMs: ttl, absoluteTtlMs: abs });
    expect(r.shouldRenew).toBe(true);
    expect(r.newExpiresAtMs).toBeLessThanOrEqual(now - DAY + abs);
  });

  it("renewal NEVER exceeds createdAt + absolute across a sweep of states", () => {
    for (let ageDays = 0; ageDays <= 31; ageDays++) {
      for (const curOffset of [-DAY, 0, HOUR, 10 * HOUR]) {
        const createdAt = now - ageDays * DAY;
        const r = computeRenewedExpiry({ nowMs: now, createdAtMs: createdAt, currentExpiresAtMs: now + curOffset, ttlMs: ttl, absoluteTtlMs: abs });
        if (r.shouldRenew && r.newExpiresAtMs !== null) {
          expect(r.newExpiresAtMs).toBeLessThanOrEqual(createdAt + abs);
          expect(r.newExpiresAtMs).toBeGreaterThan(now); // always a future expiry
        }
      }
    }
  });

  it("uses the ratified server defaults (≈8h sliding / 30d absolute) — config contract", () => {
    expect(realSessionTtlMs()).toBe(8 * HOUR);
    expect(realSessionAbsoluteTtlMs()).toBe(30 * DAY);
  });
});

describe("real ↔ demo separation — bounded lifecycle boundaries", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("a real session's server TTL can never collapse into the demo clamp", () => {
    // Demo is hard-clamped to [60s, 30min]; a real session lives ~8h — structurally distinct.
    vi.stubEnv("KELYOS_DEMO_TTL_MS", "999999999");
    expect(demoSessionTtlMs()).toBe(30 * 60 * 1000); // demo ceiling
    expect(realSessionTtlMs()).toBeGreaterThan(demoSessionTtlMs()); // real default strictly greater
  });

  it("real and demo carry distinct, non-confusable scope sets (least privilege)", () => {
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain("tool:execute");
    expect(DEMO_SCOPES).toContain("tool:execute");
    expect(DEFAULT_REAL_USER_SCOPES).not.toEqual(DEMO_SCOPES);
  });

  it("Features 021 + 022 : les listes RÉELLES sont épinglées, et aucun domaine métier n'est ouvert en écriture", () => {
    // Ce test importe le module véritable : c'est LUI qui tient la promesse, pas la copie
    // mockée de `scripts/provision-operator.test.ts`.
    expect(DEMO_SCOPES).toEqual([
      "mission:read",
      "mission:write",
      "tool:execute",
      "notification:read",
      "notification:write",
      // Feature 022 : LECTURE seule de la boîte d'envoi. `mail:write` exige `erp:read`.
      "mail:read",
      // Feature 046 : le catalogue runtime exige désormais une session ; la démo lit, n'écrit pas.
      "runtime:read",
      // Spec 060 : voix démontrable (voice:read/write) — os:execute exclu.
      "voice:read",
      "voice:write",
    ]);
    expect(DEFAULT_REAL_USER_SCOPES).toEqual([
      "identity:read",
      "mission:read",
      "notification:read",
      // Feature 022 : lire la boîte d'envoi, jamais décider un envoi.
      "mail:read",
    ]);

    // L'élargissement de la portée de réveil ne donne AUCUNE lecture métier : sans `erp:read`,
    // `production:read` ou `crm:read`, le scan doit déclarer ces sources non lues. `mail:read`
    // (022) est la SEULE ouverture ajoutée, et elle ne lit que la boîte d'envoi du tenant —
    // aucune donnée ERP, CRM ni production n'est atteignable autrement que par ces portées.
    for (const s of DEMO_SCOPES) {
      expect(s.startsWith("erp:")).toBe(false);
      expect(s.startsWith("production:")).toBe(false);
      expect(s.startsWith("crm:")).toBe(false);
      expect(s.startsWith("project:")).toBe(false);
      // Feature 046 : `runtime:read` entre en LECTURE seule (le catalogue était anonyme avant).
      // La promesse tenue est l'absence de toute ÉCRITURE runtime et de tout domaine métier.
      expect(s.startsWith("identity:")).toBe(false);
    }
    // Toute autre portée nouvelle est une LECTURE : c'est la règle que 021 puis 022 ont suivie.
    expect(DEMO_SCOPES.filter((s) => s.startsWith("mail:"))).toEqual(["mail:read"]);
    expect(DEFAULT_REAL_USER_SCOPES.filter((s) => s.startsWith("mail:"))).toEqual(["mail:read"]);
    // `mail:read` (022) n'ouvre pas l'écriture : décider un envoi exige `mail:write`, accordé
    // uniquement en base aux porteurs de `mission:write` ET `erp:read` (migration 0021).
    expect(DEMO_SCOPES).not.toContain("mail:write");
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain("mail:write");
    expect(SCOPE.mailWrite).toBe("mail:write");
    // Le compte provisionné « moindre privilège » ne peut ni écrire une alerte ni exécuter.
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain("notification:write");
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain("mission:write");
  });

  it("Feature 025 (T001) : `connector:read` existe mais n'entre JAMAIS dans la liste par défaut (A3)", () => {
    // La promesse d'admission : la portée de passerelle est délivrée explicitement, au
    // compte-gouttes (script d'opérateur), jamais implicitement. Ce test échoue si quiconque
    // l'ajoute à DEFAULT_REAL_USER_SCOPES — c'est ce qui distingue 025 des ouvertures 021/022.
    // Écart consigné : T001 écrivait « 18 → 19 » ; la mesure fraîche donne 20 clés avant, 21 après.
    expect(SCOPE.connectorRead).toBe("connector:read");
    // Feature 046 : quatre portées de plus (`settings:read|write`, `storage:read|write`) → 21 → 25.
    // Spec 060 : deux portées vocales (`voice:read|write`) → 25 → 27, dans la
    // MÊME décision que la migration 0035_voice_scopes, comme la règle ci-dessus l'exige.
    // 060 (T030) : `os:execute` → 27 → 28, migration 0037_os_execute_scope.
    // 065 (phase 3, FR-009) : `aidf:read|write` → 28 → 30, migration 0045_aidf_scopes.
    // 069 (P097, T001) : `atelier:read|write` → 30 → 32, migration 0050_atelier_projects.
    expect(Object.keys(SCOPE)).toHaveLength(32);
    expect(DEFAULT_REAL_USER_SCOPES).not.toContain("connector:read");
    // Épingler la liste réelle telle qu'elle reste après 025 : quatre portées, pas cinq.
    expect(DEFAULT_REAL_USER_SCOPES).toEqual([
      "identity:read",
      "mission:read",
      "notification:read",
      "mail:read",
    ]);
  });
});
