/**
 * KelyOS kernel — correlation ids (Phase 1).
 *
 * A correlation id ties a request to its traces/responses. Accepted ids are
 * constrained (length + charset) to prevent log injection / unbounded growth;
 * otherwise a fresh, URL-safe id is generated.
 */
import { customAlphabet } from "nanoid";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-.:";
const MAX_LEN = 64;
const gen = customAlphabet(ALPHABET, 21);

const SAFE = /^[0-9A-Za-z_:\-.]{1,64}$/;

/** Returns a validated inbound correlation id, or null if absent/unsafe. */
export function normalizeCorrelationId(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  if (v.length === 0 || v.length > MAX_LEN) return null;
  return SAFE.test(v) ? v : null;
}

/** Generates a fresh correlation id. */
export function newCorrelationId(): string {
  return gen();
}

/** Resolve inbound → generate when missing/unsafe. Never returns empty. */
export function resolveCorrelationId(value: string | null | undefined): string {
  return normalizeCorrelationId(value) ?? newCorrelationId();
}
