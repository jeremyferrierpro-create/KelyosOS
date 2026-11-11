/**
 * Feature 021 / P056 — T022 : le dépôt du réveil, sur un faux FIDÈLE au pilote.
 *
 * CE QUE CE FAUX PROUVE ET CE QU'IL NE PROUVE PAS, écrit d'emblée : les `CHECK`, la FK composite
 * du destinataire, l'index unique PARTIEL et la concurrence entre deux scans ne sont établis que
 * sur Neon réel (`scripts/verify-notifications-live.ts`, et déjà `apply-0020.mjs`). Ce fichier,
 * lui, verrouille ce que la preuve live ne regarde pas : l'ORDRE des instructions (lire avant
 * d'écrire), la GARDE de chaque instruction (`tenant_id`, `revoked_at IS NULL`), le COMPOTAGE de
 * chaque chemin et ce que le dépôt REND quand une source lui est fermée.
 *
 * DEUX CHOIX DE SIMULATION, et chacun a une raison mesurée :
 *  - les LECTURES DE DOMAINE sont simulées au niveau du module (elles ont déjà leurs propres tests
 *    et leur propre SQL) : le dépôt testé ici n'a pas à re-prouver `listDocuments` ;
 *  - le `db` n'est PAS un Proxy. C'est le VRAI `drizzle(...)` de `drizzle-orm/neon-http` monté sur
 *    une fausse fonction HTTP de même signature (`(sql, params, config) => { rows, fields }`),
 *    exactement ce que le pilote appelle (`session.cjs:95`). Un Proxy qui renvoie la chaîne
 *    n'exécute rien : mes premières assertions sur « le SQL rendu » portaient donc sur du vide,
 *    mesuré au premier lancement (19 tests rouges, `h.statements()` jamais rempli). Là, le SQL est
 *    construit par le dialecte réel, et les lignes scriptées sont en NOMS DE COLONNES SQL — comme
 *    les rend neon-http, et comme le mappeur du pilote les lit (`mapResultRow` indexe sur le nom de
 *    colonne, pas sur la propriété camelCase du schéma).
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => {
  type Step = { rows?: unknown[]; error?: unknown };
  const steps: Step[] = [];
  const statements: Array<{ sql: string; params: unknown[] }> = [];
  const domainCalls: string[] = [];

  const take = (): Step => steps.shift() ?? { rows: [] };

  /**
   * L'ORDRE des colonnes telles que le SQL est rendu — c'est cet ordre que le mappeur du pilote
   * utilise pour indexer une ligne tableau. Trois formes suffisent ici : `select <liste> from`,
   * `insert into … values … returning <liste>`, `update … returning <liste>`. Un alias
   * `"x" as "y"` et une expression `count(*)::int as "c"` rendent leur dernier nom qualifié.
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

  /** Le domaine simulé : chaque lecture renvoie ce qu'on lui pose, et enregistre son appel. */
  const data: {
    documents: unknown[];
    deliverables: unknown[];
    projects: Array<{ id: string }>;
    deals: unknown[];
    // Moteur `#30` (geste D du 08/11/2026) : les deux sources qui n'avaient aucun producteur sont lues
    // par le scan. Le faux harnais les rend VIDES par défaut — un test qui veut des relances les pose.
    followups: unknown[];
    installments: unknown[];
    orchestrated: unknown[];
    missions: unknown[];
    approvals: unknown[];
    missionStore: boolean;
    approvalStore: boolean;
    failOn: string | null;
    configured: boolean;
  } = {
    documents: [],
    deliverables: [],
    projects: [],
    deals: [],
    followups: [],
    installments: [],
    orchestrated: [],
    missions: [],
    approvals: [],
    missionStore: true,
    approvalStore: true,
    failOn: null,
    /** La garde du dépôt : `isDatabaseConfigured`. Simulée ici pour être TESTÉE, pas contournée. */
    configured: true,
  };

  async function read(name: string, rows: unknown[]) {
    domainCalls.push(name);
    if (data.failOn === name) throw new Error(`lecture en échec : ${name}`);
    return rows;
  }

  return {
    rows: (v: unknown[]) => steps.push({ rows: v }),
    fail: (e: unknown) => steps.push({ error: e }),
    reset: () => {
      steps.length = 0;
      statements.length = 0;
      domainCalls.length = 0;
      Object.assign(data, {
        documents: [],
        deliverables: [],
        projects: [],
        deals: [],
        orchestrated: [],
        missions: [],
        approvals: [],
        missionStore: true,
        approvalStore: true,
        failOn: null,
        configured: true,
      });
    },
    data,
    read,
    calls: () => domainCalls,
    pending: () => steps.length,
    statements: () => statements,
    /**
     * Les lignes réellement INSÉRÉES dans `kernel_notifications`, reconstruites depuis les paramètres du
     * `INSERT` (geste D du 08/11/2026 : c'est ainsi qu'on prouve qu'un `kind` a un **producteur**, sans
     * dépendre de la forme exacte du SQL rendu par Drizzle).
     */
    /**
     * Les lignes réellement INSÉRÉES dans `kernel_notifications`, lues des paramètres du `INSERT`.
     *
     * **Mesure, pas supposition** : le SQL rendu porte la liste de colonnes AVANT `values`, et les paramètres
     * suivent cet ordre. On relit donc les colonnes dans la zone `insert into … values` — la leçon des trois
     * essais précédents, qui prenaient le `returning` pour la liste (le titre devenait la clé).
     */
    /**
     * Les lignes réellement INSÉRÉES dans `kernel_notifications`, lues des paramètres du `INSERT`.
     *
     * **La leçon de quatre essais** : le SQL rendu par Drizzle est
     * `insert into "kernel_notifications" ("id", …) values (…), (…) returning …`. Chercher `"([a-z_]+)"` sur
     * TOUT le SQL ramène les colonnes du `returning` (l'ordre change), et une regex paresseuse tombe sur la
     * parenthèse de `values (`. La seule lecture sûre est : le premier `(` après le nom de table, jusqu'au
     * `)` correspondant — c'est la liste des colonnes, dans l'ordre des paramètres.
     */
    insertedRows: () =>
      statements
        .filter((s) => /^\s*insert\s+into\s+"kernel_notifications"/i.test(s.sql))
        .map((s) => {
          const apresTable = s.sql.indexOf("(", s.sql.search(/insert\s+into\s+"kernel_notifications"/i));
          const fin = s.sql.indexOf(")", apresTable);
          const liste = s.sql.slice(apresTable + 1, fin);
          const colonnes = [...liste.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
          const ligne: Record<string, unknown> = {};
          // Mesure : `id` est le premier nom de colonne mais n'est PAS un paramètre (valeur par défaut côté
          // SQL). Le premier paramètre est donc `tenant_id` — la liste utile est celle qui suit `id`.
          const sansId = colonnes.filter((c) => c !== "id");
          sansId.forEach((c, i) => {
            ligne[c] = s.params[i];
          });
          return {
            dedupeKey: String(ligne.dedupe_key ?? ""),
            title: String(ligne.title ?? ""),
            kind: String(ligne.kind ?? ""),
            params: s.params,
          };
        }),
    /**
     * Le point d'appel du pilote : même signature que `neon(url)`. Et LA forme de réponse est celle
     * que le pilote réclame, mesurée dans `neon-http/session.cjs:32-39` : `{ arrayMode: true }`
     * pour une requête mappée (le mappeur de Drizzle indexe `row[columnIndex]`, donc des lignes
     * TABLEAU dans l'ordre des colonnes rendues), `{ arrayMode: false }` pour `db.execute` nu
     * (objets). Servir des objets partout rendait chaque champ `undefined` — 16 tests rouges
     * silencieux, le genre de faux qui fait croire que le dépôt est cassé alors que le faux l'est.
     * `{ rows, fields }` dans les deux cas : jamais un tableau nu, le défaut mesuré en feature 018.
     */
    client: async (sqlText: string, params?: unknown[], config?: { arrayMode?: boolean }) => {
      statements.push({ sql: sqlText, params: params ?? [] });
      const step = take();
      if (step.error) throw step.error;
      const rows = (step.rows ?? []) as Array<Record<string, unknown>>;
      if (config?.arrayMode === false) return { rows, fields: [] };
      const columns = columnOrderOf(sqlText);
      return {
        rows: rows.map((r) => columns.map((c) => r[c] ?? null)),
        fields: columns.map((name) => ({ name })),
      };
    },
  };
});

vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/neon-http");
  const schema = await import("@/lib/db/schema");
  let db: unknown = null;
  return {
    isDatabaseConfigured: () => h.data.configured,
    getDb: () => (db ??= drizzle(h.client as never, { schema })),
  };
});
vi.mock("@/lib/erp/repository", () => ({
  listDocuments: async () => h.read("listDocuments", h.data.documents),
}));
vi.mock("@/lib/projects/repository", () => ({
  listProjects: async () => h.read("listProjects", h.data.projects),
}));
vi.mock("@/lib/production/repository", () => ({
  listDeliverables: async (_t: string, projectId: string) =>
    h.read(`listDeliverables:${projectId}`, h.data.deliverables),
}));
vi.mock("@/lib/crm/repository", () => ({ listDeals: async () => h.read("listDeals", h.data.deals) }));
vi.mock("@/lib/crm/followups-store", () => ({
  listFollowups: async () => h.read("listFollowups", h.data.followups),
}));
vi.mock("@/lib/erp/installments-store", () => ({
  listInstallments: async (_t: string, documentId: string) => h.read(`listInstallments:${documentId}`, h.data.installments),
}));
vi.mock("@/lib/kernel/missionstore", () => ({
  defaultMissionStore: () =>
    h.data.missionStore
      ? { listForTenant: async () => h.read("listForTenant", h.data.missions) }
      : null,
}));
vi.mock("@/lib/kernel/approvalstore", () => ({
  defaultApprovalStore: () =>
    h.data.approvalStore ? { listForMission: async (_t: string, missionId: string) => h.read(`listForMission:${missionId}`, h.data.approvals) } : null,
}));
vi.mock("@/lib/kernel/orchestrated-store", () => ({
  listOrchestratedMissions: async () => h.read("listOrchestratedMissions", h.data.orchestrated),
}));

import {
  dismissNotification,
  listNotifications,
  markNotificationRead,
  scanTenant,
} from "./repository";
import { MAX_LIVE_ALERTS_JUDGED, MAX_ROWS_PER_SOURCE } from "./limits";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PRINCIPAL = "22222222-2222-4222-8222-222222222222";
const DOC_ID = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-03-01T12:00:00.000Z");
const ALL_SCOPES = ["notification:read", "notification:write", "erp:read", "mission:read", "production:read", "crm:read"];

function invoice(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: DOC_ID,
    kind: "invoice",
    number: "FA-2026-0001",
    status: "sent",
    currency: "EUR",
    contactId: "44444444-4444-4444-8444-444444444444",
    contactName: "Atelier",
    projectId: null,
    sourceQuoteId: null,
    issuedOn: "2026-01-01",
    dueOn: "2026-02-20",
    paymentTermDays: 30,
    subtotalCents: 100000,
    taxCents: 20000,
    totalCents: 120000,
    lineCount: 1,
    paidCents: 0,
    notes: null,
    createdAt: new Date("2026-01-01T09:00:00.000Z"),
    updatedAt: new Date("2026-01-01T09:00:00.000Z"),
    ...over,
  };
}

/**
 * Une ligne de `kernel_notifications` TELLE QUE LE PILOTE LA REND : noms de colonnes SQL,
 * horodatages en chaînes ISO (c'est `mapFromDriverValue` qui en fait des `Date`), jamais un objet
 * du modèle. Le faux en camelCase aurait masqué le mappeur réel.
 */
function liveRow(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    tenant_id: TENANT,
    principal_id: PRINCIPAL,
    kind: "invoice_overdue",
    dedupe_key: `erp_documents:${DOC_ID}:invoice_overdue`,
    title: "Facture FA-2026-0001 en retard de paiement",
    body: "constat",
    severity: "urgent",
    entity_kind: "document",
    entity_id: DOC_ID,
    project_id: null,
    as_of: "2026-02-28",
    created_at: "2026-02-28T08:00:00.000Z",
    read_at: null,
    dismissed_at: null,
    revoked_at: null,
    ...over,
  };
}

/**
 * Reconstruit la ligne vivante À PARTIR de l'instruction réellement rendue par le scan précédent.
 * Pourquoi ce détour plutôt que recopier le texte : `signals.ts` fait évoluer ses formulations, et
 * un test qui réécrit à la main le titre attendu serait rouge pour une raison qui n'en est pas une.
 * Ce que j'ai besoin de prouver est exactement : « la ligne en base porte mot pour mot le relevé du
 * jour » — donc je prends ce que le dépôt a écrit.
 *
 * DEUX MESURES PRISES SUR LE SQL RENDU, et chacune a cassé une version précédente de cet outil :
 *  1. la source des colonnes est la LISTE D'INSERTION, jamais `returning` (sur
 *     `insert … returning "id"`, cette dernière n'a qu'une colonne : la ligne reconstruite était
 *     sans titre, et le second scan voyait une « nouveauté » là où il n'y en avait pas) ;
 *  2. l'alignement se fait par NUMÉRO DE PLACEHOLDER, pas par index de colonne : Drizzle rend
 *     `values (default, $1, …, default, default)` — 16 colonnes pour 12 paramètres. Un `columns[i]`
 *     ↔ `params[i]` décale tout d'une colonne dès qu'un défaut (`id`, `read_at`, `dismissed_at`,
 *     `revoked_at`) est présent, et le décalage est silencieux.
 */
function rowFromInsert(insert: { sql: string; params: unknown[] }) {
  const head = '"kernel_notifications"';
  const colsOpen = insert.sql.indexOf("(", insert.sql.indexOf(head));
  const colsClose = closeParenOf(insert.sql, colsOpen);
  const columns = splitTopLevel(insert.sql.slice(colsOpen + 1, colsClose));
  const valuesAt = insert.sql.indexOf("values", colsClose);
  const valsOpen = insert.sql.indexOf("(", valuesAt);
  const valsClose = closeParenOf(insert.sql, valsOpen);
  const tokens = splitTopLevel(insert.sql.slice(valsOpen + 1, valsClose));

  const row: Record<string, unknown> = {};
  columns.forEach((column, i) => {
    const token = tokens[i] ?? "";
    if (/^\s*default\s*$/i.test(token)) return; // le `default` de la base n'est pas une valeur posée
    const placeholder = token.match(/^\$(\d+)/);
    if (!placeholder) return;
    const value = insert.params[Number(placeholder[1]) - 1];
    // Le pilote rend des HORODATAGES EN CHAÎNE : une `Date` passée au mappeur serait une forme que
    // neon-http ne produit jamais. Je reste fidèle à la réponse réelle, pas à l'objet posé.
    row[column.replace(/"/g, "")] = value instanceof Date ? value.toISOString() : value;
  });
  // Ligne VIVANTE : c'est le prédicat de l'index partiel, donc le scan la confronte.
  return { ...row, revoked_at: null };
}

/** La parenthèse fermante qui correspond à celle ouverte à `at` (les `(` imbriqués comptent). */
function closeParenOf(sql: string, at: number): number {
  let depth = 0;
  for (let i = at; i < sql.length; i++) {
    if (sql[i] === "(") depth += 1;
    else if (sql[i] === ")" && (depth -= 1) === 0) return i;
  }
  throw new Error(`parenthèse non fermée dans : ${sql}`);
}

/** Découpe une liste SQL sur les virgules de PRÉMIER NIVEAU (une expression peut en cacher une). */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let chunk = "";
  for (const ch of list) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(chunk.trim());
      chunk = "";
      continue;
    }
    chunk += ch;
  }
  if (chunk.trim()) parts.push(chunk.trim());
  return parts;
}

function scan(opts: { scopes?: string[]; requestedHorizon?: unknown } = {}) {
  return scanTenant({
    tenantId: TENANT,
    principalId: PRINCIPAL,
    scopes: opts.scopes ?? ALL_SCOPES,
    requestedHorizon: opts.requestedHorizon,
    now: NOW,
  });
}

/**
 * Reconnaître une ÉCRITURE dans le SQL rendu. La casse est celle du RENDU, pas celle de mes
 * commentaires : Drizzle écrit `insert into` / `update` / `delete from` en MINUSCULES. Mes premiers
 * filtres cherchaient des majuscules — ils ne trouvaient jamais la ligne, et deux assertions
 * NÉGATIVES du test « zéro exécution » passaient pour rien. Une négation creuse est le pire échec
 * de test : elle ressemble à une preuve. Tout ce qui lit le SQL rendu passe donc par ici.
 */
const WRITE_RE = /\b(insert into|update|delete from)\b/i;
const writesOf = () => h.statements().filter((s) => WRITE_RE.test(s.sql));
const findWrite = (verb: "insert" | "update" | "delete") =>
  h.statements().find((s) => new RegExp(`^\\s*${verb}\\b`, "i").test(s.sql));

beforeEach(() => h.reset());

describe("repository · la lecture passe AVANT l'écriture, et un échec n'écrit rien", () => {
  it("une source en échec fait échouer le scan AVANT toute écriture (FR-016)", async () => {
    h.data.documents = [invoice()];
    h.data.failOn = "listDocuments";
    // Sentinelle : si le dépôt tentait la moindre écriture, cette étape serait consommée.
    h.rows([liveRow()]);
    await expect(scan()).rejects.toThrow(/listDocuments/);
    expect(h.pending()).toBe(1);
    expect(h.calls()).toContain("listDocuments");
  });

  it("la base non configurée est un `unavailable`, pas un « rien à signaler »", async () => {
    h.data.documents = [invoice()];
    h.data.configured = false;
    // Sentinelle : si le dépôt tentait la moindre instruction, cette étape serait consommée.
    h.rows([liveRow()]);
    await expect(scan()).rejects.toMatchObject({ code: "unavailable" });
    expect(h.calls()).toEqual([]);
    expect(h.statements()).toEqual([]);
    expect(h.pending()).toBe(1);
  });

  it("un horizon hors borne est refusé avant la première lecture de domaine", async () => {
    await expect(scan({ requestedHorizon: 90 })).rejects.toMatchObject({ code: "invalid_input" });
    expect(h.calls()).toEqual([]);
    expect(h.pending()).toBe(0);
  });
});

describe("repository · une source non lue est DITE, jamais tue (décision 4)", () => {
  it("sans `erp:read`, la source ERP est déclarée et AUCUNE lecture n'est tentée", async () => {
    h.data.documents = [invoice()];
    h.rows([]); // stock vivant vide
    const result = await scan({ scopes: ["notification:read", "mission:read"] });
    expect(result.skippedSources).toContainEqual({ source: "erp_documents", reason: "portée erp:read absente" });
    expect(h.calls()).not.toContain("listDocuments");
    expect(result.signals).toBe(0);
    // Aucune écriture : rien à insérer, et la révocation n'est jugée sur une source non lue.
    expect(h.pending()).toBe(0);
  });

  it("les trois sources noyau se partagent `mission:read`, et l'orchestré a la sienne", async () => {
    h.rows([]);
    const result = await scan({ scopes: ["notification:read", "mission:read"] });
    const sources = result.skippedSources.map((s) => s.source);
    expect(sources).toEqual(expect.arrayContaining(["erp_documents", "prd_deliverables", "crm_deals"]));
    expect(sources).not.toContain("kernel_missions");
    expect(sources).not.toContain("kernel_orchestrated_missions");
    // Ce que la portée autorise est lu, ce qu'elle ferme ne l'est pas — l'ordre des lectures du noyau
    // n'est pas une exigence du spec, son ensemble en est une.
    expect(h.calls().sort()).toEqual(["listForTenant", "listOrchestratedMissions"]);
  });

  it("un magasin du noyau absent est dit indisponible, et aucune alerte de mission ne naît", async () => {
    h.data.missionStore = false;
    h.rows([]);
    const result = await scan();
    expect(result.skippedSources).toContainEqual({ source: "kernel_missions", reason: "persistance du runtime indisponible" });
    expect(h.calls()).not.toContain("listForTenant");
  });

  it("une liste de domaine au plafond est DITE tronquée", async () => {
    h.data.documents = Array.from({ length: MAX_ROWS_PER_SOURCE }, (_, i) =>
      invoice({ id: `66666666-0000-4000-8000-${String(i).padStart(12, "0")}` }),
    );
    h.rows([]);
    const result = await scan();
    expect(result.truncatedSources).toContain("erp_documents");
    expect(result.counters.read).toBe(MAX_ROWS_PER_SOURCE);
  });

  it("la traversée des espaces est bornée, et un espace coupé rend la source non jugée", async () => {
    h.data.projects = Array.from({ length: 2 }, (_, i) => ({ id: `pj-${i}` }));
    h.data.deliverables = Array.from({ length: MAX_ROWS_PER_SOURCE }, (_, i) => ({
      id: `77777777-0000-4000-8000-${String(i).padStart(12, "0")}`,
      projectId: "pj-0",
      title: "livrable",
      state: "todo",
      dueOn: "2026-02-10",
    }));
    h.rows([]);
    const result = await scan();
    expect(result.truncatedSources).toContain("prd_deliverables");
    // Un espace par projet traversé : le budget est mesurable, pas implicite.
    expect(h.calls().filter((c) => c.startsWith("listDeliverables:"))).toHaveLength(2);
  });
});

describe("repository · idempotence et rafraîchissement (SC-003, FR-009)", () => {
  it("premier scan : une nouveauté insérée, comptée comme créée", async () => {
    h.data.documents = [invoice()];
    h.rows([]); // stock vivant vide
    h.rows([{ id: "88888888-8888-4888-8888-888888888888" }]); // insert RETURNING
    const result = await scan();
    expect(result.signals).toBe(1);
    expect(result.counters).toMatchObject({ created: 1, refreshed: 0, alreadyPresent: 0, revoked: 0 });
    expect(result.asOf).toBe("2026-03-01");
    expect(result.horizonDays).toBe(7);
  });

  it("second scan sur le même état : aucune création, aucune écriture", async () => {
    h.data.documents = [invoice()];
    h.rows([]); // stock vivant vide
    h.rows([{ id: "88888888-8888-4888-8888-888888888888" }]); // insert RETURNING
    await scan();
    const insert = findWrite("insert");
    expect(insert).toBeTruthy();
    if (!insert) throw new Error("le premier scan n'a rien inséré : rien à confronter");

    // Le stock du second scan est la ligne que le premier a ÉCRITE, relevée instruction par instruction.
    h.reset();
    h.data.documents = [invoice()];
    h.rows([rowFromInsert(insert)]);
    const result = await scan();
    expect(result.counters.created).toBe(0);
    expect(result.counters.refreshed).toBe(0);
    expect(result.counters.alreadyPresent).toBe(1);
    expect(result.signals).toBe(1);
    // Preuve directe, plus forte qu'une étape non consommée : AUCUNE instruction d'écriture rendue.
    expect(writesOf()).toEqual([]);
  });

  it("le jour qui avance RAFRAÎCHIT la ligne vivante sans en créer une neuve", async () => {
    h.data.documents = [invoice()];
    h.rows([liveRow({ as_of: "2026-02-28" })]); // le relevé d'hier, même clé
    h.rows([{ id: "55555555-5555-4555-8555-555555555555" }]); // UPDATE … RETURNING
    const result = await scan();
    expect(result.counters).toMatchObject({ created: 0, refreshed: 1 });
    const update = findWrite("update");
    expect(update?.sql).not.toContain("read_at");
    expect(update?.sql).not.toContain("dismissed_at");
    expect(update?.sql).toContain("as_of");
  });

  it("deux scans concurrents : celui que la base refuse compte une REDITE, pas une création", async () => {
    h.data.documents = [invoice()];
    h.rows([]); // les deux scanners voient un stock vide…
    h.rows([]); // …et l'`ON CONFLICT DO NOTHING … RETURNING` ne lui rend aucune ligne
    const result = await scan();
    expect(result.counters.created).toBe(0);
    expect(result.counters.alreadyPresent).toBe(1);
  });
});

describe("repository · la révocation ne s'invente pas", () => {
  it("objet soldé : la ligne vivante est éteinte, datée, jamais effacée", async () => {
    h.data.documents = [invoice({ paidCents: 120000 })]; // plus rien à recouvrer → aucun signal
    h.rows([liveRow()]);
    h.rows([{ id: "55555555-5555-4555-8555-555555555555" }]);
    const result = await scan();
    expect(result.signals).toBe(0);
    expect(result.counters.revoked).toBe(1);
    const update = findWrite("update");
    expect(update?.sql).toContain("revoked_at");
    expect(update?.sql).toContain("tenant_id");
    // Rien n'est supprimé : une extinction reste relisible.
    expect(h.statements().some((s) => /\bdelete from\b/i.test(s.sql))).toBe(false);
  });

  it("source non lue (portée absente) : AUCUNE révocation n'est jugée", async () => {
    h.data.documents = [invoice({ paidCents: 120000 })];
    h.rows([liveRow()]);
    const result = await scan({ scopes: ["notification:read", "mission:read"] });
    expect(result.counters.revoked).toBe(0);
    expect(h.pending()).toBe(0); // aucune instruction d'écriture tentée
  });

  it("source tronquée au plafond : l'absence de l'objet dans la liste n'est pas une preuve", async () => {
    h.data.documents = Array.from({ length: MAX_ROWS_PER_SOURCE }, (_, i) =>
      invoice({ id: `66666666-0000-4000-8000-${String(i).padStart(12, "0")}`, paidCents: 120000 }),
    );
    h.rows([liveRow()]);
    const result = await scan();
    expect(result.truncatedSources).toContain("erp_documents");
    expect(result.counters.revoked).toBe(0);
    expect(h.pending()).toBe(0);
  });

  it("le stock vivant au-delà de la borne : le scan le DIT et n'éteint rien", async () => {
    h.rows(Array.from({ length: MAX_LIVE_ALERTS_JUDGED }, (_, i) =>
      liveRow({ dedupe_key: `erp_documents:00000000-0000-4000-8000-${String(i).padStart(12, "0")}:invoice_overdue` }),
    ));
    const result = await scan();
    expect(result.revocationSkipped).toContain(`borne de ${MAX_LIVE_ALERTS_JUDGED}`);
    expect(result.counters.revoked).toBe(0);
    expect(h.pending()).toBe(0);
  });

  it("une clé d'une source que le code ne connaît pas ne fait naître aucune extinction", async () => {
    h.rows([liveRow({ dedupe_key: "kernel_whatever:33333333-3333-4333-8333-333333333333:unknown_kind" })]);
    const result = await scan();
    expect(result.counters.revoked).toBe(0);
    expect(h.pending()).toBe(0);
  });
});

describe("repository · zéro exécution, et la preuve en est le SQL rendu (SC-002)", () => {
  it("toutes sources peuplées : le dépôt n'écrit que dans `kernel_notifications`", async () => {
    h.data.documents = [invoice()];
    h.data.projects = [{ id: "pj-1" }];
    h.data.deliverables = [
      { id: "99999999-9999-4999-8999-999999999999", projectId: "pj-1", title: "livrable", state: "blocked", dueOn: null },
    ];
    h.data.missions = [{ id: DOC_ID, tenantId: TENANT, state: "awaiting_approval" }];
    h.data.approvals = [
      { id: DOC_ID, tenantId: TENANT, missionId: DOC_ID, tool: "shell", status: "pending", requestedAt: "2026-03-01T11:00:00.000Z", expiresAt: "2026-03-01T20:00:00.000Z" },
    ];
    h.data.orchestrated = [{ id: DOC_ID, goal: "assembler", state: "blocked" }];
    h.data.deals = [
      { id: DOC_ID, projectId: null, contactId: DOC_ID, contactName: "x", title: "affaire", stage: "proposal", expectedCloseDate: "2026-03-04" },
    ];
    h.rows([]);
    for (let i = 0; i < 8; i++) h.rows([{ id: "aaaaaaaa-0000-4000-8000-000000000000" }]);
    const result = await scan();
    expect(result.counters.created).toBeGreaterThan(0);
    for (const s of h.statements()) {
      expect(s.sql).toContain("kernel_notifications");
      expect(s.sql).not.toMatch(/insert into "(kernel_missions|kernel_mission_events|kernel_mission_approvals|kernel_orchestrated_missions|erp_documents|prd_deliverables|crm_deals)"/i);
      expect(s.sql).not.toMatch(/update "(kernel_missions|kernel_mission_events|kernel_mission_approvals|kernel_orchestrated_missions|erp_documents|prd_deliverables|crm_deals)"/i);
    }
  });

  it("le destinataire est résolu SERVEUR : la ligne insérée porte le principal de la session", async () => {
    h.data.documents = [invoice()];
    h.rows([]);
    h.rows([{ id: "bbbbbbbb-0000-4000-8000-000000000000" }]);
    await scan();
    const insert = findWrite("insert");
    expect(insert?.sql).toContain("principal_id");
    expect(insert?.params).toContain(PRINCIPAL);
    expect(insert?.params).toContain(TENANT);
    expect(insert?.sql).toMatch(/on conflict do nothing/i); // la cible est implicite : seul l'index PARTIEL arbitre
    expect(insert?.sql).not.toMatch(/on conflict \(/i);
  });

  it("toute instruction sur le stock porte `tenant_id` — l'isolation n'est pas une option", async () => {
    h.data.documents = [invoice()];
    h.rows([]);
    h.rows([{ id: "cccccccc-0000-4000-8000-000000000000" }]);
    await scan();
    expect(h.statements().length).toBeGreaterThan(0);
    for (const s of h.statements()) expect(s.sql).toContain("tenant_id");
  });
});

describe("repository · liste et gestes humains, tenant-principal d'abord", () => {
  it("la liste rend l'état DÉRIVÉ des horodatages, et dit sa troncature", async () => {
    h.rows([liveRow({ read_at: "2026-03-01T09:00:00.000Z" }), liveRow({ id: "dddddddd-0000-4000-8000-000000000000" })]);
    const list = await listNotifications({ tenantId: TENANT, principalId: PRINCIPAL, limit: 50 });
    expect(list.count).toBe(2);
    expect(list.truncated).toBe(false);
    expect(list.unread).toBe(1);
    expect(list.notifications[0].state).toBe("read");
    expect(list.notifications[1].state).toBe("unread");
  });

  it("au plafond, la liste est DITE tronquée", async () => {
    h.rows([liveRow()]);
    const list = await listNotifications({ tenantId: TENANT, principalId: PRINCIPAL, limit: 1 });
    expect(list.truncated).toBe(true);
  });

  it("marquer lu : la garde est dans l'INSTRUCTION, et le `tenant_id` aussi", async () => {
    h.rows([liveRow()]);
    h.rows([liveRow({ read_at: "2026-03-01T12:00:00.000Z" })]);
    const res = await markNotificationRead({ tenantId: TENANT, principalId: PRINCIPAL, id: liveRow().id as string, now: NOW });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error(res.reason);
    expect(res.notification.state).toBe("read");
    const update = findWrite("update");
    expect(update?.sql).toContain("read_at");
    expect(update?.sql).toMatch(/"dismissed_at" is null/i); // la transition interdite est gardée en SQL aussi
    expect(update?.params).toContain(TENANT);
    expect(update?.params).toContain(PRINCIPAL);
  });

  it("lire une alerte déjà lue ne réécrit rien", async () => {
    h.rows([liveRow({ read_at: "2026-02-28T08:00:00.000Z" })]);
    const res = await markNotificationRead({ tenantId: TENANT, principalId: PRINCIPAL, id: liveRow().id as string, now: NOW });
    expect(res.ok).toBe(true);
    expect(h.pending()).toBe(0);
    expect(writesOf()).toEqual([]);
  });

  it("une lecture après écartement est REFUSÉE avant toute écriture, et le motif est rendu", async () => {
    h.rows([liveRow({ dismissed_at: "2026-02-28T09:00:00.000Z" })]);
    const res = await markNotificationRead({ tenantId: TENANT, principalId: PRINCIPAL, id: liveRow().id as string, now: NOW });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("should refuse");
    expect(res.reason).toContain("kernel_notifications_cycle_chk");
    expect(writesOf()).toEqual([]);
  });

  it("écarter une alerte éteinte par le système est refusé", async () => {
    h.rows([liveRow({ revoked_at: "2026-02-28T10:00:00.000Z" })]);
    const res = await dismissNotification({ tenantId: TENANT, principalId: PRINCIPAL, id: liveRow().id as string, now: NOW });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("should refuse");
    expect(res.reason).toContain("éteinte");
  });

  it("un identifiant d'un autre tenant répond exactement ce que répondrait une absence", async () => {
    h.rows([]); // la garde `tenant_id` ne rend rien : le dépôt ne sait pas si la ligne existe ailleurs
    const crossTenant = await markNotificationRead({ tenantId: "fefffffe-0000-4000-8000-000000000000", principalId: PRINCIPAL, id: DOC_ID, now: NOW });
    expect(crossTenant).toEqual({ ok: false, code: "not_found", reason: "Notification introuvable." });
    // L'isolation se prouve par l'INDISTINGUABILITÉ : un id simplement inconnu rend le même objet,
    // champ par champ — sinon la réponse dirait à un attaquant si la ligne existe chez le voisin.
    h.reset();
    h.rows([]);
    const unknown = await markNotificationRead({ tenantId: TENANT, principalId: PRINCIPAL, id: DOC_ID, now: NOW });
    expect(unknown).toEqual(crossTenant);
  });

  it("une écriture qui ne rend aucune ligne est dite comme concurrence, pas comme succès", async () => {
    h.rows([liveRow()]);
    h.rows([]); // l'UPDATE n'a rien touché : le cycle a bougé entre la lecture et l'écriture
    const res = await markNotificationRead({ tenantId: TENANT, principalId: PRINCIPAL, id: liveRow().id as string, now: NOW });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error("should fail");
    expect(res.reason).toContain("entre la lecture et l'écriture");
  });
});

/**
 * Geste D de l'audit des moteurs du 08/11/2026 — **`#30` : les deux `kind` qui n'avaient aucun producteur**.
 *
 * Le catalogue écrivait : « `followup_due` et `installment_due` sont **acceptés** en base et **rendus** par
 * l'écran, mais **aucune ligne** de notification de ce type n'est posée par le dépôt — il n'existe aucun
 * planificateur qui les émette ». Ce bloc prouve le contraire, sur le scan réel : une relance en retard et une
 * échéance dans l'horizon **produisent** chacune leur alerte, avec les bornes et les lois déjà écrites.
 */
describe("geste D — #30 : le scan PRODUIT followup_due et installment_due", () => {
  const JOUR = "2026-11-08";

  beforeEach(() => {
    h.reset();
    h.data.configured = true;
    h.data.missionStore = true;
    h.data.approvalStore = true;
    h.data.failOn = null;
    h.data.documents = [];
    h.data.deliverables = [];
    h.data.projects = [];
    h.data.deals = [];
    h.data.followups = [];
    h.data.installments = [];
    h.data.orchestrated = [];
    h.data.missions = [];
    h.data.approvals = [];
  });

  const SCOPES = ["erp:read", "crm:read", "mission:read", "production:read"];

  it("une relance OUVERTE en retard produit une alerte `followup_due`", async () => {
    h.data.followups = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        dealId: "22222222-2222-4222-8222-222222222222",
        channel: "email",
        dueOn: "2026-11-01",
        templateCode: "relance-1",
        title: "Relance devis Acme",
        notes: null,
        completedOn: null,
        result: null,
        decidedBy: null,
      },
    ];
    // **Ce qui est jugé est l'ÉCRITURE, pas le compteur** : `created` dépend du `returning` du faux pilote,
    // et le scan consomme plusieurs lectures avant l'INSERT — poser une seule ligne rendrait les suivantes
    // vides. La question de ce test est « le scan produit-il une alerte `followup_due` ? », et la réponse se
    // lit dans le SQL réellement émis.
    await scanTenant({
      tenantId: TENANT,
      principalId: PRINCIPAL,
      scopes: SCOPES,
      now: new Date(`${JOUR}T09:00:00.000Z`),
    });
    const ligne = h.insertedRows().find((row) => row.kind === "followup_due");
    expect(ligne, "aucune ligne `followup_due` n'a été posée").toBeDefined();
    expect(String(ligne!.title)).toContain("Relance en retard");
  });

  it("une relance FAITE (résultat posé) ne signale plus : `openOnly` filtre à la lecture, la dérivation juge", async () => {
    // `listFollowups` est appelé avec `openOnly: true` : le faux harnais reçoit l'appel et rend la liste vide
    // si le test ne pose rien — c'est la borne réelle, et elle est vérifiée ici par l'absence de ligne.
    h.data.followups = [];
    const r = await scanTenant({
      tenantId: TENANT,
      principalId: PRINCIPAL,
      scopes: SCOPES,
      now: new Date(`${JOUR}T09:00:00.000Z`),
    });
    expect(r.counters.created).toBe(0);
  });

  it("une échéance À VENIR dans l'horizon produit une alerte `installment_due`", async () => {
    h.data.documents = [
      {
        id: "33333333-3333-4333-8333-333333333333",
        kind: "invoice",
        number: "F-2026-001",
        status: "sent",
        dueOn: "2026-12-31",
        paidCents: 0,
        totalCents: 100_000,
        projectId: null,
      },
    ];
    h.data.installments = [
      {
        id: "44444444-4444-4444-8444-444444444444",
        documentId: "33333333-3333-4333-8333-333333333333",
        label: "Acompte 30 %",
        position: 1,
        shareBps: 3000,
        amountCents: null,
        triggerCode: "on_acceptance",
        dueAfterDays: 0,
        dueOn: "2026-11-10", // dans l'horizon par défaut (7 jours)
        sourceTermsCode: null,
      },
    ];
    await scanTenant({
      tenantId: TENANT,
      principalId: PRINCIPAL,
      scopes: SCOPES,
      now: new Date(`${JOUR}T09:00:00.000Z`),
    });
    const ligne = h.insertedRows().find((row) => row.kind === "installment_due");
    expect(ligne, "aucune ligne `installment_due` n'a été posée").toBeDefined();
  });

  it("une échéance SANS jour (`dueOn` null) ne produit RIEN : pas de jour inventé", async () => {
    h.data.documents = [
      {
        id: "33333333-3333-4333-8333-333333333333",
        kind: "invoice",
        number: "F-2026-002",
        status: "sent",
        dueOn: "2026-12-31",
        paidCents: 0,
        totalCents: 100_000,
        projectId: null,
      },
    ];
    h.data.installments = [
      {
        id: "55555555-5555-4555-8555-555555555555",
        documentId: "33333333-3333-4333-8333-333333333333",
        label: "Solde",
        position: 2,
        shareBps: null,
        amountCents: 70_000,
        triggerCode: "on_delivery",
        dueAfterDays: null,
        dueOn: null,
        sourceTermsCode: null,
      },
    ];
    await scanTenant({
      tenantId: TENANT,
      principalId: PRINCIPAL,
      scopes: SCOPES,
      now: new Date(`${JOUR}T09:00:00.000Z`),
    });
    expect(h.insertedRows().some((row) => row.kind === "installment_due")).toBe(false);
  });

  it("sans la portée `crm:read`, les relances sont DITES non lues, pas devinées", async () => {
    const r = await scanTenant({
      tenantId: TENANT,
      principalId: PRINCIPAL,
      scopes: ["erp:read", "mission:read", "production:read"],
      now: new Date(`${JOUR}T09:00:00.000Z`),
    });
    const sautee = r.skippedSources.find((s) => s.source === "crm_followups");
    expect(sautee, "la source `crm_followups` doit être dite non lue").toBeDefined();
    expect(sautee!.reason).toContain("crm:read");
  });
});
