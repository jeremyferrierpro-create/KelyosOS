/**
 * KelyOS kernel — password credentials (feature 005, US1). Server-only.
 *
 * Argon2id via `@node-rs/argon2` (validated to load and produce `$argon2id$` hashes
 * on Node 24 / Windows — T001/T002). The password CLEAR is NEVER stored or logged;
 * only a self-describing hash embedding the algorithm + params is persisted.
 *
 * Verification fails CLOSED: a malformed/empty hash yields `false`, never a throw that
 * could be mistaken for success and never an info leak to the caller.
 *
 * `needsRehash` enables the opportunistic parameter upgrade (R2): when a stored hash
 * was produced with weaker parameters than the current server config, the next
 * successful login transparently re-hashes at the stronger cost.
 */
import { hash, verify } from "@node-rs/argon2";
import { argon2Params } from "./config";

/** Stored-hash parameter-set version tag (bump on any deliberate Argon2id change). */
export const CURRENT_PARAMS_VERSION = 1;

/** Minimum accepted password length, aligned with NIST 800-63B guidance. */
export const MIN_PASSWORD_LENGTH = 12;

/**
 * Hash a password with Argon2id. `hash()` defaults to Argon2id; the prefix is asserted
 * defensively so an unintended algorithm change can never silently weaken storage.
 */
export async function hashPassword(password: string): Promise<string> {
  const { memoryCost, timeCost, parallelism } = argon2Params();
  const h = await hash(password, { memoryCost, timeCost, parallelism });
  if (!h.startsWith("$argon2id$")) {
    throw new Error("Argon2id attendu — algorithme de hachage inattendu.");
  }
  return h;
}

/**
 * Constant-time verification against the stored hash. Fail-closed: any error
 * (malformed hash, empty inputs) is treated as a denial, never a crash upward.
 */
export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  if (!password || !passwordHash) return false;
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/**
 * True when a stored hash was produced with weaker parameters than the current config
 * (or is unparseable), signalling an opportunistic rehash on the next good login.
 */
export function needsRehash(passwordHash: string): boolean {
  const cur = argon2Params();
  const m = /^\$argon2id\$v=\d+\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(passwordHash);
  if (!m) return true; // unparseable → defensively treat as needing upgrade
  const memory = Number(m[1]);
  const time = Number(m[2]);
  const parallel = Number(m[3]);
  return memory < cur.memoryCost || time < cur.timeCost || parallel < cur.parallelism;
}
