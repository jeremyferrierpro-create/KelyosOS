/**
 * KelyOS kernel — persistence port + adapters (Phase 1).
 *
 * A narrow read port so the authorization edge is independent of the storage
 * engine. Two adapters are provided:
 *  - InMemoryKernelStore: dev/test/deterministic security proofs (no external DB).
 *  - postgresKernelStore: Neon/Drizzle-backed, used when DATABASE_URL is set.
 * The kernel never invents a session: an unknown/expired/revoked credential
 * resolves to null and the edge fails closed.
 */
import { eq } from "drizzle-orm";
import { getDb, isDatabaseConfigured, kernelSessions, kernelPrincipals, kernelTenants } from "@/lib/db";
import type { Session, Principal, Tenant } from "./types";

export interface KernelStore {
  findSessionByTokenHash(tokenHash: string): Promise<Session | null>;
  findPrincipal(id: string): Promise<Principal | null>;
  findTenant(id: string): Promise<Tenant | null>;
  /** Reads the isolated demo tenants (isDemo = true) — for the Phase 1 demo path. */
  listDemoTenants(limit: number): Promise<Tenant[]>;
}

function toSession(r: typeof kernelSessions.$inferSelect): Session {
  return {
    id: r.id,
    principalId: r.principalId,
    tenantId: r.tenantId,
    tokenHash: r.tokenHash,
    createdAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
  };
}
function toPrincipal(r: typeof kernelPrincipals.$inferSelect): Principal {
  return { id: r.id, tenantId: r.tenantId, label: r.label, kind: r.kind as Principal["kind"], scopes: r.scopes };
}
function toTenant(r: typeof kernelTenants.$inferSelect): Tenant {
  return { id: r.id, slug: r.slug, name: r.name, isDemo: r.isDemo, createdAt: r.createdAt.toISOString() };
}

/** Neon/Drizzle adapter. Throws KernelError.unavailable upstream if DB is unset. */
export function postgresKernelStore(): KernelStore {
  return {
    async findSessionByTokenHash(tokenHash) {
      const [row] = await getDb().select().from(kernelSessions).where(eq(kernelSessions.tokenHash, tokenHash)).limit(1);
      return row ? toSession(row) : null;
    },
    async findPrincipal(id) {
      const [row] = await getDb().select().from(kernelPrincipals).where(eq(kernelPrincipals.id, id)).limit(1);
      return row ? toPrincipal(row) : null;
    },
    async findTenant(id) {
      const [row] = await getDb().select().from(kernelTenants).where(eq(kernelTenants.id, id)).limit(1);
      return row ? toTenant(row) : null;
    },
    async listDemoTenants(limit) {
      const rows = await getDb()
        .select()
        .from(kernelTenants)
        .where(eq(kernelTenants.isDemo, true))
        .orderBy(kernelTenants.createdAt)
        .limit(limit);
      return rows.map(toTenant);
    },
  };
}

/** Deterministic in-memory adapter for dev + security tests. */
export class InMemoryKernelStore implements KernelStore {
  private sessions: Session[] = [];
  private principals: Map<string, Principal> = new Map();
  private tenants: Map<string, Tenant> = new Map();

  addTenant(t: Tenant) {
    this.tenants.set(t.id, t);
    return this;
  }
  addPrincipal(p: Principal) {
    this.principals.set(p.id, p);
    return this;
  }
  addSession(s: Session) {
    this.sessions.push(s);
    return this;
  }

  async findSessionByTokenHash(tokenHash: string): Promise<Session | null> {
    return this.sessions.find((s) => s.tokenHash === tokenHash) ?? null;
  }
  async findPrincipal(id: string): Promise<Principal | null> {
    return this.principals.get(id) ?? null;
  }
  async findTenant(id: string): Promise<Tenant | null> {
    return this.tenants.get(id) ?? null;
  }
  async listDemoTenants(limit: number): Promise<Tenant[]> {
    return Array.from(this.tenants.values())
      .filter((t) => t.isDemo)
      .slice(0, limit);
  }
}

/** Selects the real store when Neon is configured, else null (edge fails closed). */
export function defaultStore(): KernelStore | null {
  return isDatabaseConfigured() ? postgresKernelStore() : null;
}
