// @kelyos/data/postgres/migrate — versioned, checksummed, idempotent,
// transactional migration runner (mission §7). Discovers *.sql in the
// migrations directory, applies only new ones, refuses an incoherent chain
// (checksum mismatch on an already-applied version), and records
// version + checksum in schema_migrations. Each file runs in its own
// transaction (PostgreSQL DDL is transactional) so a partial failure rolls
// back cleanly and never leaves a half-migrated schema.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PostgresPool } from "./pool.js";

export interface MigrationFile {
  version: string;
  content: string;
  checksum: string;
}

export interface AppliedMigration {
  version: string;
  checksum: string | null;
}

export type MigrationPlan =
  | { ok: true; toApply: MigrationFile[]; alreadyApplied: string[] }
  | { ok: false; conflicts: { version: string; expected: string; found: string | null }[] };

export class MigrationError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "MigrationError";
    this.code = code;
  }
}

export function computeChecksum(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Migration version = file basename without extension. Sorted lexicographically. */
export function versionFromFilename(filename: string): string {
  return filename.replace(/\.sql$/i, "");
}

/**
 * Remove top-level BEGIN/COMMIT wrappers so the runner can open its own
 * transaction and record the checksum atomically with the DDL. Comment lines
 * are preserved. Idempotent: strips only the first BEGIN and last COMMIT.
 */
export function stripTransactionWrappers(sql: string): string {
  const lines = sql.split(/\r?\n/);
  const out: string[] = [];
  let removedBegin = false;
  for (const line of lines) {
    const trimmed = line.trim().replace(/;$/, "").toUpperCase();
    if (!removedBegin && trimmed === "BEGIN") {
      removedBegin = true;
      continue;
    }
    out.push(line);
  }
  // Strip a trailing COMMIT (ignore trailing blank/comment-only lines).
  for (let i = out.length - 1; i >= 0; i--) {
    const t = out[i]?.trim();
    if (!t || t.startsWith("--")) continue;
    if (t.replace(/;$/, "").toUpperCase() === "COMMIT") {
      out.splice(i, 1);
    }
    break;
  }
  return out.join("\n");
}

/** Read + order migration files from a directory (filename version). */
export function readMigrationFiles(dir: string): MigrationFile[] {
  const names = readdirSync(dir)
    .filter((f) => /\.sql$/i.test(f))
    .sort((a, b) => versionFromFilename(a).localeCompare(versionFromFilename(b)));
  return names.map((f) => {
    const content = readFileSync(join(dir, f), "utf8");
    return { version: versionFromFilename(f), content, checksum: computeChecksum(content) };
  });
}

/** Pure planner: decides what to apply, what is already applied, and conflicts. */
export function planMigrations(files: MigrationFile[], applied: AppliedMigration[]): MigrationPlan {
  const appliedBy = new Map(applied.map((a) => [a.version, a.checksum]));
  const toApply: MigrationFile[] = [];
  const alreadyApplied: string[] = [];
  const conflicts: { version: string; expected: string; found: string | null }[] = [];
  for (const file of files) {
    if (!appliedBy.has(file.version)) {
      toApply.push(file);
      continue;
    }
    const found = appliedBy.get(file.version) ?? null;
    // An applied migration without a recorded checksum (pre-0002 bootstrap) is
    // back-filled rather than treated as a conflict.
    if (found !== null && found !== file.checksum) {
      conflicts.push({ version: file.version, expected: file.checksum, found });
    } else {
      alreadyApplied.push(file.version);
    }
  }
  if (conflicts.length > 0) return { ok: false, conflicts };
  return { ok: true, toApply, alreadyApplied };
}

const ENSURE_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT;
`;

async function getApplied(client: { query: (t: string, p?: readonly unknown[]) => Promise<{ rows: unknown[] }> }): Promise<AppliedMigration[]> {
  const res = await client.query("SELECT version, checksum FROM schema_migrations ORDER BY version");
  return (res.rows as AppliedMigration[]).map((r) => ({ version: String(r.version), checksum: r.checksum == null ? null : String(r.checksum) }));
}

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

/**
 * Runs the migration chain against a live pool. Idempotent and transactional:
 * each new migration + its schema_migrations record commit together.
 */
export async function runMigrations(pool: PostgresPool, dir: string): Promise<MigrationResult> {
  const files = readMigrationFiles(dir);
  if (files.length === 0) throw new MigrationError("NO_MIGRATIONS", `no .sql migrations found in ${dir}`);

  await pool.transaction(async (c) => c.query(ENSURE_TABLE));
  const applied = await pool.transaction(async (c) => getApplied(c));
  const plan = planMigrations(files, applied);
  if (!plan.ok) {
    const c = plan.conflicts[0]!;
    throw new MigrationError(
      "MIGRATION_INCOHERENT",
      `migration ${c.version} checksum mismatch (recorded ${c.found?.slice(0, 12)}…, file ${c.expected.slice(0, 12)}…)`,
    );
  }

  for (const file of plan.toApply) {
    const body = stripTransactionWrappers(file.content);
    await pool.transaction(async (client) => {
      await client.query(body);
      await client.query(
        `INSERT INTO schema_migrations(version, checksum) VALUES ($1, $2)
         ON CONFLICT (version) DO UPDATE SET checksum = EXCLUDED.checksum`,
        [file.version, file.checksum],
      );
    });
  }
  return { applied: plan.toApply.map((f) => f.version), alreadyApplied: plan.alreadyApplied };
}
