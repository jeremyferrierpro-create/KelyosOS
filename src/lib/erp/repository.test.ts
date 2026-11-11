/**
 * Feature 018 — dépôt ERP : les deux propriétés que ni les modules purs ni les contrats de
 * route ne peuvent voir.
 *
 *   1. **la classification des erreurs PostgreSQL** (leçon mesurée P051, répétée ici parce
 *      qu'un dépôt ERP écrit cinq fois plus de SQL brut que celui du CRM) : une contrainte
 *      de base est un REFUS MÉTIER, elle doit rendre 409/404 et non 500 ;
 *   2. **la forme réelle des instructions émises** : ce dépôt tient sa garantie d'atomicité
 *      en écrivant chaque modification dans UNE seule instruction SQL (le pilote Neon est un
 *      pilote HTTP, il n'existe aucun `db.transaction(` dans `src`). Cette garantie ne tient
 *      que si le SQL rendu contient bel et bien l'`UPSERT … RETURNING`, le garde de statut et
 *      la suppression des positions surnuméraires. Un test qui ne regarde pas le SQL laisséit
 *      partir un refactor qui remettrait deux écritures là où il en faut une.
 *
 * La base est simulée par un faux dépôt qui ENREGISTRE le SQL rendu (via le dialecte Postgres
 * de Drizzle) et rend une file de résultats préparée par chaque test. Ce faux ne prouve donc
 * RIEN de la base elle-même : la vérification en base réelle (CHECKs, FK composites,
 * concurrence des règlements) est la preuve live `scripts/verify-erp-live.ts`.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

/** File de résultats + journal des instructions brutes rendues, partagés avec le faux dépôt. */
const h = vi.hoisted(() => {
  type Step = { rows?: unknown[]; error?: unknown };
  const steps: Step[] = [];
  const statements: Array<{ sql: string; params: unknown[] }> = [];

  const take = (): Step => steps.shift() ?? { rows: [] };

  /** Chaînon builder : n'importe quelle méthode renvoie la chaîne, l'`await` consomme un étape. */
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
    /** Prépare la prochaine valeur rendue par la base simulée. */
    rows: (v: unknown[]) => steps.push({ rows: v }),
    /** Prépare la prochaine LEVÉE de la base simulée (erreur emballée comme Drizzle le fait). */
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
        // FIDÈLE au pilote réel : `db.execute()` sur neon-http rend un objet `{ rows }`, pas un
        // tableau nu. C'est exactement le défaut que la preuve live a révélé (feature 018) ; un
        // faux en tableau l'aurait masqué. Le dépôt le dépile via `executeRows`.
        return { rows: step.rows ?? [] };
      },
    },
  };
});

vi.mock("@/lib/db", () => ({ getDb: () => h.db }));

import {
  addPayment,
  convertQuote,
  createDocument,
  deleteDocument,
  updateDocument,
  type DocumentRow,
} from "./repository";
import type { DocumentDraft } from "./erp-input";
import { KernelError } from "@/lib/kernel/errors";

const TENANT = "aaaaaaaa-0000-4000-8000-000000000001";
const CONTACT = "bbbbbbbb-0000-4000-8000-000000000002";
const DOC = "cccccccc-0000-4000-8000-000000000003";
const QUOTE = "dddddddd-0000-4000-8000-000000000004";

/**
 * Reproduit la forme OBSERVÉE en base (P051) : Drizzle emballe l'erreur du pilote dans un
 * `DrizzleQueryError`, le code SQLSTATE et le nom de contrainte vivent sur `.cause`.
 */
function pgError(code: string, message: string, constraint?: string): Error {
  const driver = Object.assign(new Error(message), { code, ...(constraint ? { constraint } : {}) });
  const wrapped = new Error(`Failed query: … ${message}`, { cause: driver });
  return Object.assign(wrapped, { name: "DrizzleQueryError" });
}

function draft(overrides: Partial<DocumentDraft> = {}): DocumentDraft {
  return {
    kind: "quote",
    contactId: CONTACT,
    currency: "EUR",
    issuedOn: "2026-01-31",
    paymentTermDays: 30,
    notes: null,
    projectId: null,
    lines: [{ description: "Prestation", quantityHundredths: 150, unitPriceCents: 1200, taxBps: 550 }],
    sourceQuoteId: null,
    // La nature déclarée par le vendeur : NULL tant que non saisie (la garde d'émission la juge à l'envoi).
    operationNature: null,
    deliveryDate: null,
    deliveryPeriodStart: null,
    deliveryPeriodEnd: null,
    paymentTerms: null,
    discountTermsBps: null,
    discountDueDate: null,
    latePaymentInterestBps: null,
    latePenaltyFlatCents: null,
    latePenaltyPercentBps: null,
    paymentReference: null,
    references: [],
    allowances: [],
    attachments: [],
    ...overrides,
  };
}

/** Ce que la projection `documentColumns` rend à la lecture d'un document. */
function documentRow(overrides: Partial<DocumentRow> & { paidCents?: number } = {}): Record<string, unknown> {
  const subtotal = overrides.subtotalCents ?? 1800;
  const tax = overrides.taxCents ?? 99;
  return {
    id: DOC,
    kind: "quote",
    number: "DE-2026-0001",
    status: "draft",
    currency: "EUR",
    contactId: CONTACT,
    contactName: "Jean Martin",
    projectId: null,
    sourceQuoteId: null,
    issuedOn: "2026-01-31",
    dueOn: "2026-03-02",
    paymentTermDays: 30,
    subtotalCents: subtotal,
    taxCents: tax,
    lineCount: 1,
    paidCents: 0,
    notes: null,
    createdAt: new Date("2026-01-31T10:00:00Z"),
    updatedAt: new Date("2026-01-31T10:00:00Z"),
    ...overrides,
    totalCents: subtotal + tax,
  };
}

beforeEach(() => h.reset());

describe("createDocument — une seule instruction, erreurs classées", () => {
  it("numérotation, en-tête et lignes partent dans LA MÊME instruction", async () => {
    h.rows([{ id: CONTACT }]); // contactInTenant
    h.rows([{ id: DOC }]); // CTE seq → doc → ins
    h.rows([documentRow({ id: DOC })]); // relecture

    const res = await createDocument(TENANT, draft(), null);

    expect(res.ok).toBe(true);
    expect(h.statements()).toHaveLength(1);
    const { sql, params } = h.statements()[0];
    // Le numéro distribué est la valeur QUE PORTAIT la séquence, incrrémentée dans le même souffle.
    expect(sql).toContain('"next_value" - 1 AS "value"');
    expect(sql).toContain('ON CONFLICT ("tenant_id", "kind", "year") DO UPDATE');
    expect(sql).toContain("jsonb_array_elements");
    // La trace de conversion est écrite ici, pas dans un second appel.
    expect(sql).toContain('"source_quote_id"');
    // Les totaux calculés en JS voyagent en paramètres : 150 × 1200 = 1800, TVA 5,5 % = 99.
    expect(params.some((p) => typeof p === "string" && p.includes('"lt":1800'))).toBe(true);
    expect(params).toContain(1800); // HT
    expect(params).toContain(99); // TVA
    // verrou 42725 (défaut révélé en preuve live) : le total est UN SEUL paramètre déjà sommé
    // en JS. Un « $n + $m » entre deux paramètres non typés ferait échouer la requête en base
    // (`operator is not unique`) — ce test rouge si quelqu'un remet l'addition côté SQL.
    expect(params).toContain(1899); // TTC = 1800 + 99, calculé hors SQL
    expect(/\$\d+\s+\+\s+\$\d+/.test(sql)).toBe(false);
  });

  it("un contact hors du tenant refuse la création AVANT toute écriture", async () => {
    h.rows([]); // contactInTenant → false

    const res = await createDocument(TENANT, draft(), null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.status).toBe(404);
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("une devise qui n'est pas la forme jugée par la base est refusée sans toucher la base", async () => {
    const res = await createDocument(TENANT, draft({ currency: "eur" }), null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.publicMessage).toMatch(/Devise invalide/);
    expect(h.statements()).toHaveLength(0);
  });

  it("une ligne arithmétiquement fausse est refusée AVANT d'écrire, avec le motif exact", async () => {
    h.rows([{ id: CONTACT }]);

    const res = await createDocument(
      TENANT,
      draft({ lines: [{ description: "Rien", quantityHundredths: 0, unitPriceCents: 1000, taxBps: 2000 }] }),
      null,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.publicMessage).toMatch(/Quantit[\s\S]*invalide/);
      expect(res.error.details).toMatchObject({ reason: "quantite_invalide" });
    }
    expect(h.statements()).toHaveLength(0);
  });

  it("la contrainte de numéro rend « séquence épuisée », pas un incident", async () => {
    h.rows([{ id: CONTACT }]);
    h.fail(pgError("23514", "check constraint failed", "erp_documents_number_chk"));

    const res = await createDocument(TENANT, draft(), null);

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe(409);
      expect(res.error.publicMessage).toMatch(/épuisée/);
    }
  });

  it("un 23505 (numéro déjà pris) est un conflit, jamais un 500", async () => {
    h.rows([{ id: CONTACT }]);
    h.fail(pgError("23505", 'duplicate key value violates unique constraint "erp_documents_tenant_number_unique"'));

    const err = await createDocument(TENANT, draft(), null).then((r) => (r.ok ? null : r.error));
    expect(err).toBeInstanceOf(KernelError);
    expect(err?.status).toBe(409);
    expect(err?.publicMessage).toMatch(/déjà pris/);
  });

  it("un 23503 (cible hors tenant) répond introuvable", async () => {
    h.rows([{ id: CONTACT }]);
    h.fail(pgError("23503", "foreign key violation"));

    const res = await createDocument(TENANT, draft(), null);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.status).toBe(404);
  });

  it("une erreur sans code remonte telle quelle (le dépôt ne devine pas)", async () => {
    h.rows([{ id: CONTACT }]);
    const boom = new Error("connexion perdue");
    h.fail(boom);

    await expect(createDocument(TENANT, draft(), null)).rejects.toBe(boom);
  });
});

describe("updateDocument — le garde d'état est dans l'écriture", () => {
  it("le WHERE porte le statut LU, et l'écriture est une seule instruction", async () => {
    h.rows([documentRow({ status: "draft" })]); // lecture
    h.rows([{ id: DOC }]); // UPDATE garde
    h.rows([documentRow({ notes: "MERCI" })]); // relecture

    const res = await updateDocument(TENANT, DOC, { notes: "MERCI" });

    expect(res.ok).toBe(true);
    expect(h.statements()).toHaveLength(1);
    const { sql, params } = h.statements()[0];
    expect(sql).toMatch(/"status" = \$\d+$/m);
    expect(params).toContain("draft");
    expect(sql).toContain('UPDATE "erp_documents"');
  });

  it("une transition interdite ne tente AUCUNE écriture", async () => {
    h.rows([documentRow({ status: "draft" })]);

    const res = await updateDocument(TENANT, DOC, { status: "accepted" });

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal_transition") expect(res.message).toMatch(/Brouillon/);
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("des lignes sur un document envoyé sont refusées comme non modifiables", async () => {
    h.rows([documentRow({ status: "sent", lineCount: 1 })]);

    const res = await updateDocument(TENANT, DOC, { lines: draft().lines });

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_editable");
    expect(h.statements()).toHaveLength(0);
  });

  it("remplacer les lignes garde en-tête, upsert et positions surnuméraires dans une instruction", async () => {
    h.rows([documentRow({ status: "draft" })]);
    h.rows([{ id: DOC }]);
    h.rows([documentRow({ lineCount: 2 })]);

    const res = await updateDocument(TENANT, DOC, {
      lines: [
        { description: "A", quantityHundredths: 100, unitPriceCents: 1000, taxBps: 2000 },
        { description: "B", quantityHundredths: 200, unitPriceCents: 500, taxBps: 0 },
      ],
    });

    expect(res.ok).toBe(true);
    expect(h.statements()).toHaveLength(1);
    const { sql } = h.statements()[0];
    expect(sql).toContain('ON CONFLICT ("tenant_id", "document_id", "position") DO UPDATE');
    expect(sql).toContain("EXISTS (SELECT 1 FROM upd)");
    expect(sql).toMatch(/"position" > \$\d+/);
  });

  it("si le garde n'a rien écrit, le dépôt le DIT au lieu de confirmer un succès", async () => {
    h.rows([documentRow({ status: "draft" })]); // lecture
    // T015 : la transition draft → sent passe par la garde d'émission, qui LIT cinq fois
    // avant toute écriture. Le faux dépôt consomme une étape par lecture — les préparer ici,
    // c'est figer que le chemin testé est bien « garde passée, écriture tentée, 0 ligne ».
    h.rows([{ countryCode: "FR" }]); // garde : pays du vendeur
    h.rows([{ legalForm: "company" }]); // garde : forme légale de l'acheteur
    h.rows([{ scheme: "EU_VAT", value: "FR12345678901" }]); // garde : identifiant fiscal prioritaire
    h.rows([{ countryCode: "FR" }]); // garde : pays de l'adresse de facturation
    h.rows([{ operationNature: "services" }]); // garde : nature de l'opération
    h.rows([{ id: null }]); // UPDATE : 0 ligne, l'état a changé entre-temps
    h.rows([documentRow({ status: "sent" })]); // relecture d'état

    const res = await updateDocument(TENANT, DOC, { status: "sent" });

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal_transition") {
      expect(res.message).toMatch(/Aucune écriture appliquée/);
      expect(res.message).toContain("sent");
    }
  });

  it("une écriture refusée par la base (23514) est nommée, pas transformée en succès", async () => {
    h.rows([documentRow({ status: "draft" })]);
    h.fail(pgError("23514", "check constraint failed", "erp_documents_total_chk"));

    const res = await updateDocument(TENANT, DOC, { notes: "X" });

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal_transition") expect(res.message).toMatch(/refusée par la base/);
  });
});

describe("addPayment — la place se vérifie AVANT l'écriture", () => {
  const encaissable = { kind: "invoice" as const, status: "sent", subtotalCents: 15000, taxCents: 3000, paidCents: 5000 };

  it("un devis accepté n'est pas encaissable : aucune instruction", async () => {
    h.rows([documentRow({ kind: "quote", status: "accepted" })]);

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 100 }, null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_encaissable");
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("le règlement qui dépasserait le total est refusé avec la place RÉELLE", async () => {
    h.rows([documentRow(encaissable)]); // lecture initiale
    h.rows([{ id: null }]); // garde de place : 0 ligne
    h.rows([documentRow(encaissable)]); // relecture pour la place annoncée

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 12000 }, null);

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "over_capacity") {
      // 18 000 TTC − 5 000 déjà encaissés = 13 000 restants, calculé depuis les écritures.
      expect(res.allowedCents).toBe(13000);
      expect(res.message).toMatch(/13000/);
    }
    expect(h.statements()).toHaveLength(1);
    expect(h.pending()).toBe(0); // l'insertion n'a pas été tentée
  });

  it("la garde de place est une instruction dont le WHERE compare à la SOMME des règlements", async () => {
    h.rows([documentRow(encaissable)]);
    h.rows([{ id: DOC }]);
    h.rows([{ id: "p1", documentId: DOC, amountCents: 13000, method: "transfer", reference: null, paidOn: "2026-02-02", createdAt: new Date("2026-02-02T09:00:00Z") }]);

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 13000, method: "transfer", paidOn: null }, null);

    expect(res.ok).toBe(true);
    const { sql } = h.statements()[0];
    expect(sql).toContain('SELECT SUM(p."amount_cents")::int FROM "erp_payments"');
    expect(sql).toContain("RETURNING");
    if (res.ok) expect(res.payment.amountCents).toBe(13000);
  });

  it("une facture hors tenant répond introuvable à l'insertion (23503)", async () => {
    h.rows([documentRow(encaissable)]);
    h.rows([{ id: DOC }]);
    h.fail(pgError("23503", "foreign key violation"));

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 100 }, null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("not_found");
  });

  // --- Feature 044, FR-007 : `installmentId` est ADDITIF, la voie reste unique ------------------

  const ECHEANCE_1 = "eeeeeeee-0000-4000-8000-0000000000e1";
  const ECHEANCE_2 = "eeeeeeee-0000-4000-8000-0000000000e2";

  /** Deux parts sur un total de 18 000 : 6 000 bps puis le **solde** (7 200), résolues par 043. */
  function echeances() {
    return [
      {
        id: ECHEANCE_1,
        position: 1,
        label: "Acompte",
        shareBps: 6000,
        amountCents: null,
        triggerCode: "date",
        dueAfterDays: null,
        dueOn: "2026-11-15",
        sourceTermsCode: null,
      },
      {
        id: ECHEANCE_2,
        position: 2,
        label: "Solde",
        shareBps: 4000,
        amountCents: null,
        triggerCode: "date",
        dueAfterDays: null,
        dueOn: "2026-12-15",
        sourceTermsCode: null,
      },
    ];
  }

  it("NON-RÉGRESSION : sans `installmentId`, l'instruction ne nomme ni l'échéance ni la colonne", async () => {
    h.rows([documentRow(encaissable)]);
    h.rows([{ id: DOC }]);
    h.rows([{ id: "p9", documentId: DOC, installmentId: null, amountCents: 1000, method: "transfer", reference: null, paidOn: "2026-02-02", createdAt: new Date("2026-02-02T09:00:00Z") }]);

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 1000 }, null);

    expect(res.ok).toBe(true);
    // Une seule instruction NUE (le verrou) : la résolution d'échéancier n'a même pas été lue.
    expect(h.statements()).toHaveLength(1);
    const verrou = h.statements()[0].sql;
    expect(verrou).not.toMatch(/erp_document_installments/);
    expect(verrou).not.toMatch(/installment_id/);
  });

  it("cibler une échéance ajoute TROIS gardes au même verrou, pas une seconde voie", async () => {
    h.rows([documentRow(encaissable)]);
    h.rows(echeances());
    h.rows([{ id: DOC }]);
    h.rows([{ id: "p8", documentId: DOC, installmentId: ECHEANCE_1, amountCents: 10000, method: "transfer", reference: null, paidOn: "2026-02-02", createdAt: new Date("2026-02-02T09:00:00Z") }]);

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 10000, installmentId: ECHEANCE_1 }, null);

    expect(res.ok).toBe(true);
    const verrou = h.statements()[0].sql;
    // (a) la cible appartient bien à CE document, (b) le total qui a servi à résoudre la part n'a pas
    // bougé sous le verrou, (c) la place de la LIGUE se compare à la somme relue en base.
    expect(verrou).toMatch(/EXISTS \([\s\S]*?"erp_document_installments" i[\s\S]*?i\."document_id" = d\."id"/);
    expect(verrou).toMatch(/d\."total_cents" = /);
    expect(verrou).toMatch(/p\."installment_id" = /);
    // Et le plafond du DOCUMENT reste exigé : une échéance n'ouvre pas le droit de dépasser le total.
    expect(verrou).toMatch(/d\."total_cents" >= COALESCE\(\([\s\S]*?p\."document_id" = d\."id"/);
    if (res.ok) expect(res.payment.installmentId).toBe(ECHEANCE_1);
  });

  it("la place se juge PAR ÉCHÉANCE : le refus rend la place relue, pas celle du client", async () => {
    h.rows([documentRow(encaissable)]); // 18 000 → solde résolu 7 200
    h.rows(echeances());
    h.rows([{ id: null }]); // le verrou n'a rien rendu
    h.rows([documentRow(encaissable)]); // relecture : le total n'a pas bougé
    h.rows([{ deja: 6000 }]); // 6 000 déjà rattachés à cette échéance

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 3000, installmentId: ECHEANCE_2 }, null);

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "installment_over_capacity") {
      expect(res.allowedCents).toBe(1200); // 7 200 − 6 000, par `installmentCapacityCents` (rappelé)
      expect(res.message).toMatch(/1200/);
      expect(res.installmentId).toBe(ECHEANCE_2);
    }
    // Deux instructions NUEs : le verrou qui a refusé, puis la somme relue pour NOMMER la place.
    expect(h.statements()).toHaveLength(2);
    expect(h.pending()).toBe(0);
  });

  it("total changé sous le verrou : `plan_changed`, rien n'est écrit et la part stale n'est pas utilisée", async () => {
    h.rows([documentRow(encaissable)]); // 18 000 au moment de résoudre
    h.rows(echeances());
    h.rows([{ id: null }]);
    h.rows([documentRow({ subtotalCents: 20000, taxCents: 0 })]); // relu à 20 000

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 7000, installmentId: ECHEANCE_2 }, null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("plan_changed");
    expect(h.statements()).toHaveLength(1); // le verrou seul : pas de relecture de capacité
  });

  it("échéance d'un autre document ou voisin : `installment_not_found`, avant toute écriture", async () => {
    h.rows([documentRow(encaissable)]);
    h.rows(echeances());

    const res = await addPayment(
      TENANT,
      { documentId: DOC, amountCents: 1000, installmentId: "eeeeeeee-0000-4000-8000-0000000000ff" },
      null,
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("installment_not_found");
    // Aucune instruction NUE : le refus tombe avant d'écrire, et les deux lectures ont consommé leurs
    // étapes (`pending` à zéro prouve qu'il n'en reste pas une troisième en file).
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("document sans échéancier, cible demandée : même refus — l'absence n'est pas devinée", async () => {
    h.rows([documentRow(encaissable)]);
    h.rows([]); // aucun plan posé

    const res = await addPayment(TENANT, { documentId: DOC, amountCents: 1000, installmentId: ECHEANCE_1 }, null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("installment_not_found");
  });
});

describe("convertQuote — une facture, sa trace, un seul chemin", () => {
  it("un devis déjà converti rend la facture existante sans écrire", async () => {
    h.rows([documentRow({ kind: "quote", status: "accepted" })]);
    h.rows([{ id: "inv-existing" }]);

    const res = await convertQuote(TENANT, QUOTE, {}, null);

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "already_converted") expect(res.invoiceId).toBe("inv-existing");
    expect(h.statements()).toHaveLength(0);
    expect(h.pending()).toBe(0);
  });

  it("la conversion pose la trace du devis dans la MÊME instruction que la création", async () => {
    h.rows([documentRow({ kind: "quote", status: "accepted", id: QUOTE })]);
    h.rows([]); // aucune facture existante
    h.rows([{ id: "l1", position: 1, description: "Prestation", quantityHundredths: 150, unitPriceCents: 1200, taxBps: 550, lineTotalCents: 1800 }]);
    h.rows([{ id: CONTACT }]); // contactInTenant
    h.rows([{ id: DOC }]); // création
    h.rows([documentRow({ kind: "invoice", status: "draft", sourceQuoteId: QUOTE })]); // relecture

    const res = await convertQuote(TENANT, QUOTE, {}, null);

    expect(res.ok).toBe(true);
    // Une seule instruction : il n'existe plus de seconde écriture qui pourrait manquer sa trace.
    expect(h.statements()).toHaveLength(1);
    const { sql, params } = h.statements()[0];
    expect(sql).toContain('"source_quote_id"');
    expect(params).toContain(QUOTE);
    // Le type alloué est bien celui d'une facture — passé en paramètre, pas collé dans le texte.
    expect(params).toContain("invoice");
  });

  it("un devis sans ligne ne se convertit pas", async () => {
    h.rows([documentRow({ kind: "quote", status: "accepted" })]);
    h.rows([]);
    h.rows([]); // listDocumentLines → vide

    const res = await convertQuote(TENANT, QUOTE, {}, null);

    expect(res.ok).toBe(false);
    if (!res.ok && res.reason === "illegal") expect(res.message).toMatch(/sans ligne/);
    expect(h.statements()).toHaveLength(0);
  });

  it("un devis brouillon ne se convertit pas", async () => {
    h.rows([documentRow({ kind: "quote", status: "draft" })]);
    h.rows([]);

    const res = await convertQuote(TENANT, QUOTE, {}, null);

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("illegal");
    expect(h.pending()).toBe(0);
  });
});

describe("deleteDocument — une pièce comptable se protège", () => {
  it("un document déjà encaissé refuse la suppression EN DONNANT LE COMPTE", async () => {
    h.rows([documentRow({ kind: "invoice", status: "sent", paidCents: 5000 })]);
    h.rows([{ c: 2 }]);

    const res = await deleteDocument(TENANT, DOC);

    expect(res).toEqual({ deleted: false, reason: "has_payments", paymentCount: 2 });
    expect(h.pending()).toBe(0); // aucune suppression tentée
  });

  it("un brouillon sans règlement se supprime", async () => {
    h.rows([documentRow({ paidCents: 0 })]);
    h.rows([{ id: DOC }]);

    await expect(deleteDocument(TENANT, DOC)).resolves.toEqual({ deleted: true });
  });

  it("un document absent du tenant n'est pas détruit deux fois", async () => {
    h.rows([]);

    await expect(deleteDocument(TENANT, DOC)).resolves.toEqual({ deleted: false, reason: "not_found" });
    expect(h.pending()).toBe(0);
  });
});
