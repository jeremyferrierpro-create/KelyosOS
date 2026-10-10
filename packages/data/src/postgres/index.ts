// @kelyos/data/postgres — real PostgreSQL data plane (FOUNDATION-03).
// Public surface of the persistence layer. Business code depends only on the
// DataStorePort; this module supplies the concrete Postgres implementation.

export {
  isDatabaseConfigured,
  readDatabaseConfig,
  readTlsConfig,
  describeDatabaseTarget,
  PostgresConfigError,
  type PostgresConfig,
  type PostgresTls,
} from "./config.js";
export {
  PostgresPool,
  createPgDriver,
  type PgClient,
  type PgDriver,
  type QueryResult,
  type QueryResultRow,
} from "./pool.js";
export {
  computeChecksum,
  MigrationError,
  planMigrations,
  readMigrationFiles,
  runMigrations,
  stripTransactionWrappers,
  versionFromFilename,
  type AppliedMigration,
  type MigrationFile,
  type MigrationPlan,
  type MigrationResult,
} from "./migrate.js";
export * as repositories from "./repositories.js";
export { PgDataStore } from "./pg-store.js";

import { join } from "node:path";
import { readDatabaseConfig, type PostgresConfig } from "./config.js";
import { PostgresPool } from "./pool.js";
import { runMigrations } from "./migrate.js";
import { PgDataStore } from "./pg-store.js";

export interface ConnectedDataPlane {
  store: PgDataStore;
  pool: PostgresPool;
  config: PostgresConfig;
  migrationsDir: string;
  applied: string[];
  alreadyApplied: string[];
  shutdown(): Promise<void>;
}

/**
 * Opens a real data plane: validates env config, connects the pool, applies the
 * migration chain (idempotent), and returns a ready PgDataStore. Any failure to
 * reach PostgreSQL propagates as a typed error so callers record BLOCKED — this
 * never silently degrades to a fake success path.
 */
export async function connectDataPlane(
  opts: { env?: NodeJS.ProcessEnv; migrationsDir?: string } = {},
): Promise<ConnectedDataPlane> {
  const config = readDatabaseConfig(opts.env ?? process.env);
  const migrationsDir = opts.migrationsDir ?? join(process.cwd(), "database", "migrations");
  const pool = await PostgresPool.open(config);
  await pool.health();
  const result = await runMigrations(pool, migrationsDir);
  const store = new PgDataStore(pool);
  return {
    store,
    pool,
    config,
    migrationsDir,
    applied: result.applied,
    alreadyApplied: result.alreadyApplied,
    shutdown: () => pool.shutdown(),
  };
}
