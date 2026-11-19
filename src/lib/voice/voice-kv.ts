/**
 * KelyOS — mémoire clé-valeur vocale (spec 060 phase 2, B4 — inspiré de
 * Jarvis `memoriser`/`oublier`/`lister_memoire` → `jarvis_memoire.json`).
 *
 * Module PUR : la persistence est INJECTÉE (`VoiceKvStore`) — ce module ne
 * connaît ni localStorage ni le kernel. L'adaptateur de persistance
 * (settings kernel ou fichier) est branché par l'appelant.
 *
 * Bornes : 200 entrées max, clé ≤ 64 car., valeur ≤ 500 car. — la mémoire
 * vocale est un aide-mémoire, pas une base de données.
 */

export interface VoiceKvEntry {
  value: string;
  /** Epoch ms de la dernière écriture. */
  updatedAt: number;
}

export interface VoiceKvStore {
  get(key: string): VoiceKvEntry | undefined;
  set(key: string, entry: VoiceKvEntry): void;
  delete(key: string): boolean;
  entries(): Iterable<[string, VoiceKvEntry]>;
}

export class MemoryVoiceKv implements VoiceKvStore {
  private map = new Map<string, VoiceKvEntry>();
  constructor(private readonly maxEntries = 200) {}
  get(key: string) { return this.map.get(key); }
  set(key: string, entry: VoiceKvEntry) {
    if (!this.map.has(key) && this.map.size >= this.maxEntries) {
      // éviction FIFO : la plus ancienne entrée part
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, entry);
  }
  delete(key: string) { return this.map.delete(key); }
  entries() { return this.map.entries(); }
}

export const KV_MAX_KEY = 64;
export const KV_MAX_VALUE = 500;

function clean(s: string, max: number): string {
  return s.trim().replace(/\s+/g, " ").slice(0, max);
}

/** `memoriser` : upsert borné. Retourne l'entrée stockée ou null si invalide. */
export function kvRemember(store: VoiceKvStore, key: string, value: string, now: number): VoiceKvEntry | null {
  const k = clean(key, KV_MAX_KEY).toLowerCase();
  const v = clean(value, KV_MAX_VALUE);
  if (!k || !v) return null;
  const entry = { value: v, updatedAt: now };
  store.set(k, entry);
  return entry;
}

/** `oublier` : true si une entrée existait. */
export function kvForget(store: VoiceKvStore, key: string): boolean {
  return store.delete(clean(key, KV_MAX_KEY).toLowerCase());
}

/** `lister` : lignes « clé : valeur » triées par clé — injectées au prompt. */
export function kvList(store: VoiceKvStore): string[] {
  return [...store.entries()]
    .map(([k, e]) => `${k} : ${e.value}`)
    .sort();
}

/** Rendu compact pour le system prompt — borné à ~40 lignes. */
export function kvPromptContext(store: VoiceKvStore): string {
  const lines = kvList(store).slice(0, 40);
  if (lines.length === 0) return "";
  return `Mémoire de l'utilisateur (faits mémorisés) :\n${lines.map((l) => `- ${l}`).join("\n")}`;
}
