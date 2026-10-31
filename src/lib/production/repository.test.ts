/**
 * Feature 019 — dépôt de production : ce que ni les modules purs ni les contrats de route
 * ne peuvent voir.
 *
 *   1. **la classification des erreurs PostgreSQL** (leçon mesurée P051) : une contrainte de
 *      base est un refus MÉTIER. Un `23503` sur le TRIO `(tenant_id, kernel_project_id,
 *      deliverable_id)` doit rendre `404` et non `500` — sinon l'isolation devient une fuite
 *      d'information sur l'existence d'un livrable voisin ;
 *   2. **la forme réelle des instructions** : l'atomicité du dépôt tient dans UNE instruction
 *      (pilote HTTP, aucun `db.transaction(` dans `src`). Si l'événement d'état partait dans un
 *      second appel, il pourrait exister un changement d'état sans trace. Ce test regarde le SQL
 *      rendu, parce qu'un refactor ne le regarderait pas ;
 *   3. **l'agrégat sur population ENTIÈRE** : le pourcentage vient des comptes `GROUP BY`, pas
 *      de la liste servie. Un avancement calculé sur une liste tronquée est un chiffre faux
 *      bien présenté — le test lerougit si quelqu'un reprend `listDeliverables` comme source.
 *
 * La base est simulée : ce faux ne prouve RIEN d'elle-même. Les CHECK, FK composites et la
 * concurrence sont vérifiés en base réelle par `scripts/verify-production-live.ts`.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const h = vi.hoisted(() => {
  type Step = { rows?: unknown[]; error?: unknown };
  const steps: Step[] = [];
  const statements: Array<{ sql: string; params: unknown[] }> = [];

  const take = (): Step => steps.shift() ?? { rows: [] };

  /** Chaînon builder : n'importe quelle méthode renvoie la chaîne, l'`await` consomme une étape. */
  function chain(): unknown {
    return new Proxy({} as Record<string, unknown>, {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
            const step = take();
            if (step.error) reject(step.error);
            else resolve(step.rows ?? []);
          };
        }
        return () => chain();
      },
    });
  }

  type Renderer = { sqlToQuery: (q: unknown) => { sql: string; params: readonly unknown[] } };
  let renderer: Renderer | null = null;

  return {
    rows: (v: unknown[]) => steps.push({ rows: v }),
    fail: (e: unknown) => steps.push({ error: e }),
    reset: () => {
      steps.length = 0;
      statements.length = 0;
    },
    /** Étapes non consommées : prouver qu'une écriture n'a PAS été tentée. */
    pending: () => steps.length,
    statements: () => statements,
    db: {
      select: () => chain(),
      insert: () => chain(),
      update: () => chain(),
      delete: () => chain(),
      execute: async (query: unknown) => {
        if (!renderer) {
          const mod = await import("drizzle-orm/pg-core");
          const Ctor = mod.PgDialect as unknown as new () => Renderer;
          renderer = new Ctor();
        }
        const rendered = renderer.sqlToQuery(query);
        statements.push({ sql: rendered.sql, params: rendered.params as unknown[] });
        const step = take();
        if (step.error) throw step.error;
        // FIDÈLE au pilote réel : neon-http rend `{ rows }`, jamais un tableau nu. Un faux en
        // tableau masquerait le défaut que la preuve live de la feature 018 avait révélé.
        return { rows: step.rows ?? [] };
      },
    },
  };
});

vi.mock("@/lib/db", () => ({ getDb: () => h.db }));

import {
  addTimeEntry,
  createDeliverable,
  countStatesByProject,
  deleteDeliverable,
  getDeliverable,
  projectSummary,
  updateDeliverable,
  type DeliverableRow,
} from "./repository";
import type { DeliverableDraft } from "./production-input";
import { KernelError } from "@/lib/kernel/errors";

const TENANT = "aaaaaaaa-0000-4000-8000-000000000001";
const PROJECT = "bbbbbbbb-0000-4000-8000-000000000002";
const OTHER_PROJECT = "bbbbbbbb-9999-4000-8000-000000000009";
const DELIVERABLE = "cccccccc-0000-4000-8000-000000000003";
const ARTIFACT = "dddddddd-0000-4000-8000-000000000004";

/**
 * Reproduit la forme OBSERVÉE en base (P051) : Drizzle emballe l'erreur du pilote dans un
 * `DrizzleQueryError`, le SQLSTATE et le nom de contrainte vivent sur `.cause`.
 */
function pgError(code: string, message: string, constraint?: string): Error {
  const driver = Object.assign(new Error(message), { code, ...(constraint ? { constraint } : {}) });
  const wrapped = new Error(`Failed query: … ${message}`, { cause: driver });
  return Object.assign(wrapped, { name: "DrizzleQueryError" });
}

function draft(overrides: Partial<DeliverableDraft> = {}): DeliverableDraft {
  return {
    title: "Maquette du portail",
    dueOn: "2026-11-15",
    artifactId: null,
    note: null,
    state: "todo",
    ...overrides,
  };
}

/** Ce que rend la projection `deliverableColumns` à la lecture d'un livrable. */
function deliverableRow(overrides: Partial<DeliverableRow> = {}): Record<string, unknown> {
  return {
    id: DELIVERABLE,
    projectId: PROJECT,
    title: "Maquette du portail",
    state: "todo",
    dueOn: "2026-11-15",
    artifactId: null,
    artifactTitle: null,
    artifactType: null,
    note: null,
    minutesTotal: 0,
    createdAt: new Date("2026-10-20T10:00:00Z"),
    updatedAt: new Date("2026-10-20T10:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => h.reset());

// --------------------------------------------------------------------------- création

describe("createDeliverable — livrable et événement dans une seule instruction", () => {
  it("l'état initial et sa trace d'événement partent dans LA MÊME instruction SQL", async () => {
    h.rows([{ id: PROJECT }]); // projectInTenant
    h.rows([{ id: DELIVERABLE }]); // CTE ins → ev
    h.rows([deliverableRow()]); // relecture

    const res = await createDeliverable(TENANT, PROJECT, draft(), null);

    expect(res.ok).toBe(true);
    expect(h.statements()).toHaveLength(1); // une écriture + sa trace = un seul aller-retour
    const { sql, params } = h.statements()[0];
    expect(sql).toContain('INSERT INTO "prd_deliverables"');
    expect(sql).toContain('INSERT INTO "prd_deliverable_events"');
    // `from_state` est NULL à la création : un livrable qui naît ne vient de nulle part, et
    // écrire « todo → todo » serait une historique fausse.
    expect(sql).toMatch(/"from_state", "to_state"\)[\s\S]*NULL/);
    // L'état écrit vient du dépôt (`draftFromCreate`), passé en paramètre et non collé dans le texte.
    expect(params).toContain("todo");
    expect(params).toContain(PROJECT);
    expect(params).toContain("2026-11-15");
  });

  it("un espace hors du tenant refuse la création AVANT toute écriture", async () => {
    h.rows([]); // projectInTenant → false

    const res = await createDeliverable(TENANT, PROJECT, draft(), null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.status).toBe(404);
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("un artefact d'un autre tenant répond introuvable, sans écrire et sans exister", async () => {
    h.rows([{ id: PROJECT }]);
    h.rows([]); // artifactInTenant → false

    const res = await createDeliverable(TENANT, PROJECT, draft({ artifactId: ARTIFACT }), null);

    expect(res.ok).toBe(false);
    if (!res.ok) {
      // Mot pour mot comme un artefact inexistant : la route ne laisse pas sonder un voisin (US4.2).
      expect(res.error.status).toBe(404);
      expect(res.error.publicMessage).toMatch(/introuvable/i);
    }
    expect(h.statements()).toHaveLength(0);
  });

  it("un 23503 sur la clé composite répond 404, jamais 500", async () => {
    h.rows([{ id: PROJECT }]);
    h.rows([{ id: ARTIFACT }]); // artifactInTenant : l'artefact est bien du même tenant
    h.fail(pgError("23503", "foreign key violation", "prd_deliverables_artifact_fk"));

    const err = await createDeliverable(TENANT, PROJECT, draft({ artifactId: ARTIFACT }), null).then(
      (r) => (r.ok ? null : r.error),
    );

    expect(err).toBeInstanceOf(KernelError);
    expect(err?.status).toBe(404);
  });

  it("un 23514 (CHECK d'état ou de titre) est un conflit, pas un incident", async () => {
    h.rows([{ id: PROJECT }]);
    h.fail(pgError("23514", "check constraint failed", "prd_deliverables_title_chk"));

    const res = await createDeliverable(TENANT, PROJECT, draft(), null);

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe(409);
      expect(res.error.publicMessage).toMatch(/refusée par la base/);
    }
  });

  it("une erreur sans code remonte telle quelle (le dépôt ne devine pas)", async () => {
    h.rows([{ id: PROJECT }]);
    const boom = new Error("connexion perdue");
    h.fail(boom);

    await expect(createDeliverable(TENANT, PROJECT, draft(), null)).rejects.toBe(boom);
  });

  it("une erreur du contrôle préalable n'est PAS classée comme un refus métier", async () => {
    // `artifactInTenant` lit AVANT l'écriture : une panne ici doit remonter telle quelle, sinon
    // le dépôt déguiserait une indisponibilité en « introuvable » et l'opérateur chercherait
    // un artefact qui existe.
    h.rows([{ id: PROJECT }]);
    const boom = new Error("connexion perdue");
    h.fail(boom);

    await expect(createDeliverable(TENANT, PROJECT, draft({ artifactId: ARTIFACT }), null)).rejects.toBe(boom);
  });
});

// --------------------------------------------------------------------------- transitions

describe("updateDeliverable — la transition se juge sur l'état LU", () => {
  it("`todo → done` est interdit, et AUCUNE écriture n'est tentée", async () => {
    h.rows([deliverableRow({ state: "todo" })]); // lecture : l'état réel

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { state: "done" });

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal_transition") {
      expect(res.message).toMatch(/Transition interdite/);
      // Le motif nomme les issues praticables, en français, depuis l'état RÉELLEMENT en base.
      expect(res.message).toContain("En cours");
    }
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("un `state` qui redemande l'état déjà en base est jugé par la fonction pure : refus, aucune écriture", async () => {
    // T-C de la preuve live a pris ce chemin en défaut : le dépôt traitait la demande identique
    // comme un sans-effet et rendait un 200. C'est le domaine qui décide (FR-005), et il dit
    // « déjà » — le client doit recevoir ce motif, pas un succès masquant une absence d'écriture.
    h.rows([deliverableRow({ state: "doing" })]);

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { state: "doing" });

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal_transition") {
      expect(res.message).toContain("déjà");
      expect(res.message).toContain("En cours");
    }
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("un patch SANS `state` n'est pas une transition : il s'écrit même depuis `done`", async () => {
    // L'autre moitié de la règle : la garde ne doit pas interdire la réécriture d'une note sur un
    // livrable terminé. Ce qui n'est pas demandé au cycle de vie ne se juge pas.
    h.rows([deliverableRow({ state: "done" })]);
    h.rows([{ id: DELIVERABLE }]);
    h.rows([deliverableRow({ state: "done", note: "Reprise documentaire" })]);

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { note: "Reprise documentaire" });

    expect(res.ok).toBe(true);
    expect(h.statements()).toHaveLength(1);
  });

  it("le garde d'état et l'événement d'historique tiennent dans UNE instruction", async () => {
    h.rows([deliverableRow({ state: "todo" })]);
    h.rows([{ id: DELIVERABLE }]);
    h.rows([deliverableRow({ state: "doing" })]); // relecture

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { state: "doing" });

    expect(res.ok).toBe(true);
    expect(h.statements()).toHaveLength(1);
    const { sql, params } = h.statements()[0];
    expect(sql).toContain('UPDATE "prd_deliverables"');
    expect(sql).toContain('INSERT INTO "prd_deliverable_events"');
    // Le `WHERE` juge l'état LU : si quelqu'un a modifié entre-temps, l'instruction n'écrit rien.
    expect(sql).toMatch(/"state" = \$\d+/);
    // Le projet du segment d'URL est gardé DANS l'écriture, pas seulement comparé en lecture.
    expect(sql).toMatch(/"kernel_project_id" = \$\d+::uuid/);
    expect(params).toContain("todo"); // état lu, garde
    expect(params).toContain("doing"); // état demandé
    // L'événement ne s'insère QUE si l'état bouge : une note modifiée ne doit pas peupler
    // l'historique de faux changements d'état.
    expect(sql).toMatch(/WHERE \$\d+ <>\s*\$\d+/);
  });

  it("une reprise `done → doing` est autorisée — l'avancement en dépend (US2.3)", async () => {
    h.rows([deliverableRow({ state: "done" })]);
    h.rows([{ id: DELIVERABLE }]);
    h.rows([deliverableRow({ state: "doing" })]);

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { state: "doing" });

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.deliverable.state).toBe("doing");
  });

  it("un livrable d'un AUTRE espace du même tenant est introuvable par ce chemin", async () => {
    // L'isolation inter-tenant est une chose ; écrire sur le projet B en croyant parler de A
    // en est une autre, et le segment d'URL doit faire autorité.
    h.rows([deliverableRow({ projectId: OTHER_PROJECT })]);

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { state: "doing" });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("si le garde n'a rien écrit, le dépôt le DIT avec l'état réel, jamais un succès", async () => {
    h.rows([deliverableRow({ state: "todo" })]); // lecture
    h.rows([{ id: null }]); // UPDATE : 0 ligne, l'état a bougé entre-temps
    h.rows([deliverableRow({ state: "blocked" })]); // relecture de l'état courant

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { state: "doing" });

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal_transition") {
      expect(res.message).toMatch(/Aucune écriture appliquée/);
      // Le message rend le libellé français de l'état trouvé, pas un code brut.
      expect(res.message).toContain("Bloqué");
    }
  });

  it("un livrable absent ou d'un autre tenant est introuvable sans écriture", async () => {
    h.rows([]); // getDeliverable → la jointure tenant ne rend rien, comme pour un voisin

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { title: "Renommé" });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
    expect(h.statements()).toHaveLength(0);
  });

  it("un artefact hors tenant au moment du PATCH répond introuvable", async () => {
    h.rows([deliverableRow({ state: "todo" })]);
    h.rows([]); // artifactInTenant → false

    const res = await updateDeliverable(TENANT, PROJECT, DELIVERABLE, { artifactId: ARTIFACT });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
    expect(h.statements()).toHaveLength(0);
  });
});

// --------------------------------------------------------------------------- suppression

describe("deleteDeliverable — une durée relevée se protège", () => {
  it("un livrable portant du temps est refusé EN DONNANT LES CHIFFRES", async () => {
    h.rows([deliverableRow({ minutesTotal: 140 })]);
    h.rows([{ c: 3 }]); // compte des entrées

    const res = await deleteDeliverable(TENANT, PROJECT, DELIVERABLE);

    // `CASCADE` emporterait les entrées de temps : ici le dépôt refuse au lieu de laisser la
    // base détruire du travail compté (donnée d'entrée d'honoraires).
    expect(res).toEqual({ deleted: false, reason: "has_time", minutes: 140, entryCount: 3 });
    expect(h.pending()).toBe(0);
  });

  it("un livrable sans temps se supprime", async () => {
    h.rows([deliverableRow({ minutesTotal: 0 })]);
    h.rows([{ id: DELIVERABLE }]);

    await expect(deleteDeliverable(TENANT, PROJECT, DELIVERABLE)).resolves.toEqual({ deleted: true });
  });

  it("un livrable d'un autre espace ne se supprime pas par ce chemin", async () => {
    h.rows([deliverableRow({ projectId: OTHER_PROJECT, minutesTotal: 0 })]);

    await expect(deleteDeliverable(TENANT, PROJECT, DELIVERABLE)).resolves.toEqual({
      deleted: false,
      reason: "not_found",
    });
    expect(h.pending()).toBe(0);
  });

  it("un livrable inexistant n'est pas détruit deux fois", async () => {
    h.rows([]);

    await expect(deleteDeliverable(TENANT, PROJECT, DELIVERABLE)).resolves.toEqual({
      deleted: false,
      reason: "not_found",
    });
    expect(h.pending()).toBe(0);
  });
});

// --------------------------------------------------------------------------- temps

describe("addTimeEntry — l'entier de minutes se juge avant d'écrire", () => {
  const base = { minutesInt: 90, loggedOn: "2026-10-27", deliverableId: null, note: null };

  it("une durée non entière ne touche PAS la base", async () => {
    for (const minutesInt of [0, -1, 1.5, 1441]) {
      h.reset();
      const res = await addTimeEntry(TENANT, PROJECT, { ...base, minutesInt }, null);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("invalid_minutes");
      expect(h.statements()).toHaveLength(0);
      expect(h.pending()).toBe(0);
    }
  });

  it("un livrable d'un AUTRE projet est introuvable, et rien n'est écrit (US3.3)", async () => {
    h.rows([{ id: PROJECT }]); // projectInTenant
    h.rows([deliverableRow({ projectId: OTHER_PROJECT })]); // getDeliverable : autre espace

    const res = await addTimeEntry(TENANT, PROJECT, { ...base, deliverableId: DELIVERABLE }, null);

    // Même réponse que pour un livrable inexistant : l'existence chez un voisin ne se sonde pas.
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
    expect(h.pending()).toBe(0);
  });

  it("une entrée au projet seul est écrite, la date se prend sur le jour jugé si absente", async () => {
    h.rows([{ id: PROJECT }]);
    h.rows([
      {
        id: "te-1",
        kernelProjectId: PROJECT,
        deliverableId: null,
        minutesInt: 90,
        loggedOn: "2026-10-27",
        note: null,
        createdAt: new Date("2026-10-27T09:00:00Z"),
      },
    ]);

    const res = await addTimeEntry(TENANT, PROJECT, { ...base, loggedOn: null }, null);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.entry.minutesInt).toBe(90);
      expect(res.entry.deliverableId).toBeNull();
      // La projection de sortie ne rend ni tenant ni auteur (FR-010).
      expect(res.entry).not.toHaveProperty("tenantId");
      expect(res.entry).not.toHaveProperty("createdBy");
    }
  });

  it("un 23503 du TRIO composite répond introuvable, pas 500", async () => {
    h.rows([{ id: PROJECT }]);
    h.rows([deliverableRow()]); // livrable bien du même projet, vérification applicative passe
    h.fail(pgError("23503", "foreign key violation", "prd_time_entries_deliverable_fk"));

    const res = await addTimeEntry(TENANT, PROJECT, { ...base, deliverableId: DELIVERABLE }, null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
  });
});

// --------------------------------------------------------------------------- agrégats

describe("countStatesByProject — dénombrer, pas calculer", () => {
  it("les comptes rendus par la base traversent la même fonction pure que l'écran", async () => {
    h.rows([
      { state: "done", c: 1 },
      { state: "todo", c: 3 },
    ]);

    const counts = await countStatesByProject(TENANT, PROJECT);

    expect(counts).toEqual({ todo: 3, doing: 0, done: 1, blocked: 0 });
  });

  it("un état hors liste n'entre dans aucune case et n'est pas deviné", async () => {
    h.rows([{ state: "archivé", c: 7 }]);

    await expect(countStatesByProject(TENANT, PROJECT)).resolves.toEqual({
      todo: 0,
      doing: 0,
      done: 0,
      blocked: 0,
    });
  });
});

describe("projectSummary — l'agrégat vient de la population, pas de la liste servie", () => {
  it("un projet tronqué garde un pourcentage EXACT (comptes GROUP BY) et le dit", async () => {
    // Ordre des requêtes de `Promise.all` : comptes, livrables, temps, minutes, retards.
    h.rows([{ state: "done", c: 2 }, { state: "todo", c: 2 }]); // population : 4 livrables
    h.rows([deliverableRow({ id: "s1", state: "todo" })]); // liste servie : 1 seul (limit 1)
    h.rows([
      {
        id: "te-1",
        kernelProjectId: PROJECT,
        deliverableId: "s1",
        minutesInt: 105,
        loggedOn: "2026-10-27",
        note: null,
        createdAt: new Date("2026-10-27T09:00:00Z"),
      },
    ]);
    h.rows([{ total: 900 }]); // minutes de la population entière
    h.rows([{ c: 1 }]); // retards de la population entière

    const s = await projectSummary(TENANT, PROJECT, 1, "2026-10-27");

    // 2 terminés sur 4 → 50 %, ALORS QUE la liste servie ne contient qu'un `todo` (0 %).
    // C'est LE test qui empêche un refactor de recalculer l'avancement sur la liste tronquée.
    expect(s.progress.percent).toBe(50);
    expect(s.progress.total).toBe(4);
    expect(s.progress.counts).toEqual({ todo: 2, doing: 0, done: 2, blocked: 0 });
    expect(s.totalMinutes).toBe(900); // la somme de la base, pas celle des lignes servies
    expect(s.overdue).toBe(1);
    // Et la troncature est DITE (FR-012) : la répartition par livrable ne couvre que la liste.
    expect(s.deliverablesTruncated).toBe(true);
    expect(s.byDeliverable).toEqual({ s1: 105 });
    expect(s.asOf).toBe("2026-10-27");
  });

  it("un projet sans livrable est à 0 %, défini et non `NaN` (US2.2)", async () => {
    h.rows([]);
    h.rows([]);
    h.rows([]);
    h.rows([{ total: 0 }]);
    h.rows([{ c: 0 }]);

    const s = await projectSummary(TENANT, PROJECT, 100, "2026-10-27");

    expect(s.progress.percent).toBe(0);
    expect(Number.isNaN(s.progress.percent)).toBe(false);
    expect(s.progress.hasDeliverables).toBe(false);
    expect(s.deliverablesTruncated).toBe(false);
  });
});

// --------------------------------------------------------------------------- lecture

describe("getDeliverable — indistinguable d'un absent", () => {
  it("la projection ne rend ni tenant ni auteur", async () => {
    h.rows([deliverableRow({ artifactTitle: "portail.html", artifactType: "code" })]);

    const row = await getDeliverable(TENANT, DELIVERABLE);

    expect(row).not.toBeNull();
    expect(row).not.toHaveProperty("tenantId");
    expect(row).not.toHaveProperty("createdBy");
    expect(row?.artifactTitle).toBe("portail.html");
    expect(row?.minutesTotal).toBe(0);
  });
});
