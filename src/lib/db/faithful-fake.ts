/**
 * Helper de TEST uniquement (aucune route, aucun écran ne l'importe) : un faux **fidèle** au pilote
 * Neon HTTP, pour tester un dépôt SQL sans base.
 *
 * POURQUOI UN FICHIER ET PAS UNE TROIZIÈME COPIE : `notifications/repository.test.ts` et
 * `mail/repository.test.ts` portent chacun leur version de ce dépileur, avec la leçon écrite dessus :
 * « Un Proxy qui renvoie la chaîne n'exécute rien : mes premières assertions sur le SQL rendu portaient
 * donc sur du vide, mesuré au premier lancement (19 tests rouges) ». Une troisième copie de cette
 * mécanique — dont la forme de réponse (`{ rows, fields }`, jamais un tableau nu, défaut mesuré en
 * feature 018) — serait une règle pouvant diverger juste au moment où elle sert. Le vrai `drizzle(...)`
 * de `drizzle-orm/neon-http` est donc monté ici sur une fausse fonction HTTP de **même signature** que
 * ce que le pilote appelle (`session.cjs:95`), et les lignes scriptées sont en **noms de colonnes SQL**,
 * comme les rend neon-http et comme le mappeur du pilote les lit (`mapResultRow` indexe sur le nom de
 * colonne, pas sur la propriété camelCase du schéma).
 *
 * CE QUE CE FAUX PROUVE ET CE QU'IL NE PROUVE PAS, écrit d'emblée : les `CHECK`, la FK composite,
 * l'index unique partiel, le verrou de ligne et la concurrence entre deux requêtes ne sont établis que
 * sur Neon **réel** (`scripts/verify-*.ts`, `apply-*.mjs`). Ce fichier verrouille ce que la preuve live
 * ne regarde pas : l'**ordre** des instructions, la **garde** écrite dans chaque `WHERE`, le **comptage**
 * des appels réseau et ce que le dépôt **rend** quand la base lui oppose un code SQLSTATE.
 */
import { drizzle } from "drizzle-orm/neon-http";

import * as schema from "./schema";

export type FakeStep = { rows?: unknown[]; error?: unknown };

export interface FaithfulFake {
  /** Programme les lignes que rendra le prochain appel (file d'attente, dans l'ordre des instructions). */
  rows: (v: unknown[]) => void;
  /** Programme une exception sur le prochain appel (forme : une erreur de pilote, pas un code nu). */
  fail: (e: unknown) => void;
  /** Remet la file, le journal d'instructions et les appels de domaine à zéro. */
  reset: () => void;
  /** Instances de `getDb()` fabriquées par le dépôt testé. */
  db: () => unknown;
  /** Le nombre d'instructions **restées** dans la file : détecte un dépôt qui envoie plus que prévu. */
  pending: () => number;
  statements: () => Array<{ sql: string; params: unknown[] }>;
  /** SQL rendu, dans l'ordre d'exécution. */
  sqlAt: (index: number) => string;
  allSql: () => string;
  paramsAt: (index: number) => unknown[];
  count: () => number;
  /** Lectures de **domaine** simulées (les fonctions importées d'un autre dépôt) : nom + jeu de lignes. */
  data: Record<string, unknown>;
  calls: () => string[];
  read: <T>(name: string, rows: T[]) => Promise<T[]>;
  /** Point d'appel du pilote : signature et **forme de réponse** mesurées sur neon-http. */
  client: (sqlText: string, params?: unknown[], config?: { arrayMode?: boolean }) => Promise<unknown>;
}

/**
 * L'ORDRE des colonnes telles que le SQL est rendu — c'est cet ordre que le mappeur du pilote utilise
 * pour indexer une ligne TABLEAU. Trois formes suffisent aux dépôts du dépôt : `select <liste> from`,
 * `insert into … values … returning <liste>`, `update … returning <liste>`. Un alias `"x" as "y"` et une
 * expression `count(*)::int as "c"` rendent leur **dernier** nom qualifié.
 */
function columnOrderOf(sqlText: string): string[] {
  const returningAt = sqlText.search(/\breturning\b/i);
  const source =
    returningAt >= 0
      ? sqlText.slice(returningAt + "returning".length)
      : /^\s*select\b/i.test(sqlText)
        ? sqlText.slice("select".length, sqlText.search(/\bfrom\b/i))
        : "";
  const names: string[] = [];
  let depth = 0;
  let chunk = "";
  const flush = () => {
    const quoted = [...chunk.matchAll(/"([^"]+)"/g)].pop();
    if (quoted) names.push(quoted[1]);
    chunk = "";
  };
  for (const ch of source) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      flush();
      continue;
    }
    chunk += ch;
  }
  if (chunk.trim()) flush();
  return names;
}

export function createFaithfulFake(): FaithfulFake {
  const steps: FakeStep[] = [];
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const domainCalls: string[] = [];
  const data: Record<string, unknown> = {};

  const take = (): FakeStep => steps.shift() ?? { rows: [] };
  let instance: unknown = null;

  const client = async (sqlText: string, params?: unknown[], config?: { arrayMode?: boolean }) => {
    statements.push({ sql: sqlText, params: params ?? [] });
    const step = take();
    if (step.error) throw step.error;
    const rows = (step.rows ?? []) as Array<Record<string, unknown>>;
    // `db.execute` nu (le dépôt passe par `executeRows`) rend des **objets** ; une requête mappée par
    // Drizzle rend des lignes **tableau** dans l'ordre des colonnes (`arrayMode: true` implicite).
    if (config?.arrayMode === false) return { rows, fields: [] };
    const columns = columnOrderOf(sqlText);
    return {
      rows: rows.map((r) => columns.map((c) => r[c] ?? null)),
      fields: columns.map((name) => ({ name })),
    };
  };

  return {
    rows: (v: unknown[]) => steps.push({ rows: v }),
    fail: (e: unknown) => steps.push({ error: e }),
    reset: () => {
      steps.length = 0;
      statements.length = 0;
      domainCalls.length = 0;
      for (const k of Object.keys(data)) delete data[k];
    },
    db: () => (instance ??= drizzle(client as never, { schema })),
    pending: () => steps.length,
    statements: () => statements.slice(),
    sqlAt: (index: number) => statements[index]?.sql ?? "",
    allSql: () => statements.map((s) => s.sql).join("\n"),
    paramsAt: (index: number) => statements[index]?.params ?? [],
    count: () => statements.length,
    data,
    calls: () => domainCalls.slice(),
    read: async <T,>(name: string, rows: T[]): Promise<T[]> => {
      domainCalls.push(name);
      if (data[`fail:${name}`] === true) throw new Error(`lecture en échec : ${name}`);
      return rows;
    },
    client,
  };
}

/** Reproduit la forme **réellement** observée en base : le code SQLSTATE est sur `.cause` (feature 016). */
export function wrappedPgError(code: string, message: string): Error {
  const driver = Object.assign(new Error(message), { code });
  const drizzleError = new Error(`Failed query: … ${code}`, { cause: driver });
  return Object.assign(drizzleError, { name: "DrizzleQueryError" });
}
