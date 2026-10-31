import fs from 'node:fs';
import path from 'node:path';

/**
 * Store disk layer of TaskFlow.
 * Invariants (P-1, FR-5): a corrupted file is never overwritten — loadStore
 * throws DataError and the caller exits with code 2; saveStore writes
 * atomically (temp file + rename).
 */

export class DataError extends Error {
  constructor(file, cause) {
    super(`Fichier de données illisible: ${file}. Corrigez-le ou sauvegardez-le sous un autre nom; rien n'a été écrit.`);
    this.name = 'DataError';
    this.exitCode = 2;
    this.cause = cause;
  }
}

export function defaultStore() {
  return { nextId: 1, items: [] };
}

export function loadStore(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return defaultStore();
    throw err;
  }
  if (raw.trim() === '') return defaultStore();
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || !Array.isArray(data.items) || typeof data.nextId !== 'number') {
      return defaultStore();
    }
    return data;
  } catch (cause) {
    throw new DataError(file, cause);
  }
}

export function saveStore(file, store) {
  const dir = path.dirname(file);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
