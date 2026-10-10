// @kelyos/data/postgres/config — environment-driven connection config.
// NEVER hardcodes host / password / credentials / secret / token. The single
// source of truth is the environment (DATABASE_URL + optional pool sizing).
// Fail closed: an absent/blank DATABASE_URL means "no database configured"
// and callers must degrade to BLOCKED (never fabricate a real DB path).

export class PostgresConfigError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "PostgresConfigError";
    this.code = code;
  }
}

/** Optional TLS material for the PostgreSQL connection (STATE-05 Phase 7). */
export interface PostgresTls {
  readonly mode: "require" | "verify-full";
  /** Certificate verification. FALSE only when PGSSL_INSECURE=1 (documented dev only). */
  readonly rejectUnauthorized: boolean;
  /** Optional PEM CA bundle (PGSSL_CA, inline PEM or a resolved value the driver accepts). */
  readonly ca?: string;
}

export interface PostgresConfig {
  /** Connection string (never logged in full; only used to open the pool). */
  readonly databaseUrl: string;
  /** Max pool connections. Defaults to a conservative single-digit value. */
  readonly poolMax: number;
  /** Idle timeout before a client is released (ms). */
  readonly idleTimeoutMs: number;
  /** Connection acquisition timeout (ms). */
  readonly connectionTimeoutMs: number;
  /** Statement timeout per query (ms); 0 disables. */
  readonly statementTimeoutMs: number;
  /** TLS settings; absent (undefined) means the driver connects WITHOUT explicit TLS. */
  readonly ssl?: PostgresTls;
}

const envOf = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => env ?? process.env;

function intFromEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new PostgresConfigError("INVALID_CONFIG", `${key} must be a positive number`);
  }
  return Math.trunc(n);
}

/** True only when a usable DATABASE_URL is present in the environment. */
export function isDatabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const url = envOf(env).DATABASE_URL;
  return typeof url === "string" && url.trim().length > 0;
}

/**
 * Read TLS settings from the environment (STATE-05 Phase 7). ABSENT by default:
 * when PGSSLMODE is unset/disable/allow/prefer, no explicit TLS is configured and
 * the driver connects as before. `require`/`verify-full` enable TLS. Certificate
 * verification is ON unless PGSSL_INSECURE=1 (documented, development-only) — and
 * never for `verify-full`. We never disable verification implicitly to "pass tests".
 */
export function readTlsConfig(env: NodeJS.ProcessEnv = process.env): PostgresTls | undefined {
  const e = envOf(env);
  const mode = String(e.PGSSLMODE ?? "").trim().toLowerCase();
  if (mode === "" || mode === "disable" || mode === "allow" || mode === "prefer") return undefined;
  if (mode !== "require" && mode !== "verify-full") {
    throw new PostgresConfigError("INVALID_CONFIG", `unsupported PGSSLMODE '${mode}' (use disable|require|verify-full)`);
  }
  const insecure = e.PGSSL_INSECURE === "1";
  const ca = typeof e.PGSSL_CA === "string" && e.PGSSL_CA.trim() ? e.PGSSL_CA : undefined;
  const rejectUnauthorized = mode === "verify-full" ? true : !insecure;
  return { mode, rejectUnauthorized, ca };
}

/**
 * Read + validate configuration strictly from the environment. Throws a typed
 * PostgresConfigError (code DATABASE_NOT_CONFIGURED) when no URL is present —
 * the caller records this as BLOCKED, never as a successful connection.
 */
export function readDatabaseConfig(env: NodeJS.ProcessEnv = process.env): PostgresConfig {
  const e = envOf(env);
  const url = e.DATABASE_URL;
  if (!url || !url.trim()) {
    throw new PostgresConfigError(
      "DATABASE_NOT_CONFIGURED",
      "DATABASE_URL is required for the real PostgreSQL data plane",
    );
  }
  if (!/^(postgres(ql)?:\/\/)/i.test(url.trim())) {
    throw new PostgresConfigError("INVALID_CONFIG", "DATABASE_URL must be a postgres:// connection string");
  }
  return {
    databaseUrl: url.trim(),
    poolMax: intFromEnv(e, "PGPOOL_MAX", 5),
    idleTimeoutMs: intFromEnv(e, "PGPOOL_IDLE_TIMEOUT_MS", 30_000),
    connectionTimeoutMs: intFromEnv(e, "PGPOOL_CONNECT_TIMEOUT_MS", 10_000),
    statementTimeoutMs: intFromEnv(e, "PGSTATEMENT_TIMEOUT_MS", 15_000),
    ssl: readTlsConfig(e),
  };
}

/**
 * Redacted, log-safe view of the connection target (§25). Never contains the
 * password, the raw DATABASE_URL, or any credential. Used only to diagnose
 * which host/database a run connected to. The secret material stays in the
 * connection string handed to the pool driver and is otherwise never derived
 * into a printable value here.
 */
export function describeDatabaseTarget(config: PostgresConfig): {
  host: string;
  port: number;
  database: string;
  user: string;
  redactedUrl: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(config.databaseUrl);
  } catch {
    // Unparseable (should not happen post-validation): expose nothing useful.
    return { host: "<invalid>", port: 0, database: "<invalid>", user: "<invalid>", redactedUrl: "postgres://<invalid>" };
  }
  const user = decodeURIComponent(parsed.username || "<none>");
  const redactedUrl = `${parsed.protocol}//${user}@${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, "")) || "<default>",
    user,
    redactedUrl,
  };
}
