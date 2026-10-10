// @kelyos/data/postgres/pool — the SOLE owner of the PostgreSQL driver.
// Everything above this layer talks to a narrow PgDriver seam, never to `pg`.
// Responsibilities (mission §5): connection pool, transaction, query, health,
// shutdown. No business SQL lives here. The driver module is loaded lazily so
// importing @kelyos/data never requires a running server or the `pg` package.

import type { PoolConfig, QueryResult } from "pg";
import type { PostgresConfig } from "./config.js";

export type { QueryResult };

/** A single pooled client (subset of pg.PoolClient used by this layer). */
export interface PgClient {
  query<T extends { [k: string]: any } = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
  release(err?: Error | boolean): void;
}

/** A pooled connection source (subset of pg.Pool). Injectable for tests. */
export interface PgDriver {
  connect(): Promise<PgClient>;
  query<T extends { [k: string]: any } = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>>;
  end(): Promise<void>;
}

/** Generic row shape for queries whose columns are not statically known. */
export type QueryResultRow = Record<string, unknown>;

/**
 * Instantiate the real driver from the `pg` package. This is the ONLY place
 * the driver is referenced; it is loaded on demand so absent infrastructure
 * surfaces as a clear runtime error (recorded as BLOCKED by the test suites).
 */
export async function createPgDriver(config: PostgresConfig): Promise<PgDriver> {
  const pg = (await import("pg")) as unknown as {
    default?: { Pool: new (c: PoolConfig) => PgDriver };
    Pool?: new (c: PoolConfig) => PgDriver;
  };
  const Pool = pg.default?.Pool ?? pg.Pool;
  if (!Pool) {
    throw new Error("POSTGRES_DRIVER_UNAVAILABLE: the `pg` package could not be loaded");
  }
  return new Pool({
    connectionString: config.databaseUrl,
    max: config.poolMax,
    idleTimeoutMillis: config.idleTimeoutMs,
    connectionTimeoutMillis: config.connectionTimeoutMs,
    statement_timeout: config.statementTimeoutMs,
    // STATE-05 Phase 7: TLS is env-driven. When config.ssl is absent we pass nothing
    // (previous behavior). When present, verification stays ON unless explicitly
    // relaxed for a documented development environment.
    ...(config.ssl ? { ssl: { rejectUnauthorized: config.ssl.rejectUnauthorized, ca: config.ssl.ca } } : {}),
  });
}

/**
 * Wraps a PgDriver with structured transaction + tenant-scoped helpers. The
 * driver is injected (created via createPgDriver in production, faked in
 * contract tests) so this class performs no dynamic import itself.
 */
export class PostgresPool {
  constructor(private readonly driver: PgDriver) {}

  /** Opens a real pool from validated config. */
  static async open(config: PostgresConfig): Promise<PostgresPool> {
    const driver = await createPgDriver(config);
    return new PostgresPool(driver);
  }

  /** Single statement outside a transaction (observability / health only). */
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: readonly unknown[],
  ): Promise<QueryResult<T>> {
    return this.driver.query<T>(text, params);
  }

  /**
   * Runs fn inside BEGIN/COMMIT with automatic ROLLBACK on failure. The
   * connection is always returned to a clean, idle state (§7): on success it is
   * released normally; on failure the transaction is rolled back first, which
   * also clears any transaction-local `app.tenant_id` (set_config is_local).
   * If the ROLLBACK itself fails, the client is destroyed (released with an
   * error) rather than returned to the pool, so a possibly mid-transaction /
   * tenant-stained connection can never leak to another caller.
   */
  async transaction<T>(fn: (client: PgClient) => Promise<T>): Promise<T> {
    const client = await this.driver.connect();
    try {
      await client.query("BEGIN");
      const result = await fn(client);
      await client.query("COMMIT");
      client.release();
      return result;
    } catch (err) {
      let rollbackOk = true;
      try {
        await client.query("ROLLBACK");
      } catch {
        rollbackOk = false;
      }
      if (rollbackOk) {
        // ROLLBACK ended the transaction: transaction-local settings
        // (app.tenant_id) are cleared, so no tenant context persists on return.
        client.release();
      } else {
        // Unrecoverable: destroy the poisoned client instead of reusing it.
        client.release(err instanceof Error ? err : new Error("POSTGRES_TRANSACTION_UNRECOVERABLE"));
      }
      throw err;
    }
  }

  /**
   * Tenant-scoped transaction. Sets `app.tenant_id` for the transaction so
   * PostgreSQL RLS policies apply, in addition to every repository binding
   * tenant_id explicitly (defense in depth). The setting is transaction-local
   * (set_config is_local = true) so it never leaks across pooled clients.
   */
  withTenant<T>(tenantId: string, fn: (client: PgClient) => Promise<T>): Promise<T> {
    if (!tenantId || !tenantId.trim()) {
      return Promise.reject(new Error("TENANT_MISSING: withTenant requires a tenantId"));
    }
    return this.transaction(async (client) => {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      return fn(client);
    });
  }

  /** Cheap liveness probe. Throws on failure (caller classifies BLOCKED). */
  async health(): Promise<{ ok: true }> {
    const res = await this.driver.query<{ ok: number }>("SELECT 1 AS ok");
    if (res.rows.length !== 1 || res.rows[0]?.ok !== 1) {
      throw new Error("POSTGRES_UNHEALTHY: SELECT 1 did not return expected row");
    }
    return { ok: true };
  }

  /** Releases all pooled connections. Idempotent. */
  async shutdown(): Promise<void> {
    await this.driver.end();
  }
}
