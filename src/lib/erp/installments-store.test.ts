/**
 * Feature 044 T026 — le dépôt de l'échéancier, sur le faux fidèle au pilote
 * (`src/lib/db/faithful-fake.ts`).
 *
 * CE QUE CES TESTS TIENNENT : **une** instruction pour la pose (le pilote HTTP n'a pas de transaction :
 * `db.transaction(` est mesuré à **0** occurrence dans `src`), les **gardes écrites dans le `WHERE`**
 * (total inchangé, aucune ligne rapprochée), le **refus avant l'appel réseau** quand la somme des parts
 * n'est pas 10 000 bps, et le fait que le dépôt ne **réinvente aucun calcul** : les montants viennent de
 * `pricing/schedule.ts` par `buildInstallments`, et l'état de `erp/reconcile.ts`.
 *
 * CE QU'ILS NE PROUVENT PAS : les `CHECK` de `0032`, l'index unique `(tenant_id, document_id, position)`,
 * le `RESTRICT` de `erp_payments_installment_fk` et le verrou de ligne sous deux poses concurrentes —
 * tout cela ne s'établit que sur Neon réel, et l'acte **D-1** qui pose `0032` n'est pas joué à ce jour.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect, vi, beforeEach } from "vitest";

const h = await vi.hoisted(async () => {
  const mod = await import("@/lib/db/faithful-fake");
  return mod.createFaithfulFake();
});

vi.mock("@/lib/db", () => ({
  isDatabaseConfigured: () => h.data["configured"] !== false,
  getDb: () => h.db(),
}));

// La lecture du document appartient au dépôt ERP (feature 018) : elle est simulée **au module**, comme
// dans `notifications/repository.test.ts` — le dépôt testé n'a pas à re-prouver `getDocument`.
vi.mock("@/lib/erp/repository", () => ({
  getDocument: async () => {
    const rows = await h.read("getDocument", h.data["document"] ? [h.data["document"]] : []);
    return rows[0] ?? null;
  },
}));

import { wrappedPgError } from "@/lib/db/faithful-fake";
import type { DocumentRow } from "@/lib/erp/repository";
import { InstallmentError } from "./installments";
import { PricingError } from "@/lib/pricing/refs";
import { deleteSchedule, listInstallments, poseInstallments, readSchedule } from "./installments-store";

const TENANT = "00000000-0000-4000-8000-00000000000a";
const VOISIN = "00000000-0000-4000-8000-00000000000b";
const DOC = "44444444-4444-4444-8444-444444444444";
const ECHEANCE_1 = "55555555-5555-4555-8555-555555555555";
const ECHEANCE_2 = "66666666-6666-4666-8666-666666666666";

function document(sur: Record<string, unknown> = {}) {
  return {
    id: DOC,
    kind: "invoice",
    number: "FA-2026-0001",
    status: "sent",
    currency: "EUR",
    contactId: "66666666-0000-4000-8000-000000000001",
    contactName: "Acme",
    projectId: null,
    sourceQuoteId: null,
    issuedOn: "2026-10-01",
    dueOn: "2026-10-31",
    paymentTermDays: 30,
    subtotalCents: 10000,
    taxCents: 0,
    totalCents: 10000,
    lineCount: 1,
    paidCents: 0,
    notes: null,
    createdAt: "2026-10-01T08:00:00.000Z",
    updatedAt: "2026-10-01T08:00:00.000Z",
    ...sur,
  } as unknown as DocumentRow;
}

/** Une ligne `erp_document_installments` telle que la rend le pilote (noms de colonnes SQL). */
function ligne(sur: Record<string, unknown> = {}) {
  return {
    id: ECHEANCE_1,
    tenant_id: TENANT,
    document_id: DOC,
    label: "Acompte",
    position: 1,
    share_bps: 6000,
    amount_cents: null,
    trigger_code: "date",
    due_after_days: null,
    due_on: "2026-11-15",
    source_terms_code: null,
    created_at: "2026-11-03T08:00:00.000Z",
    updated_at: "2026-11-03T08:00:00.000Z",
    ...sur,
  };
}

function part(position: number, label: string, shareBps: number, dueOn: string) {
  return { position, label, shareBps, amountCents: null, triggerCode: "date", dueAfterDays: null, dueOn };
}

beforeEach(() => {
  h.reset();
});

describe("listInstallments / readSchedule — lire sans réinventer le calcul", () => {
  it("le rang fait l'ordre, et le tenant est le premier paramètre", async () => {
    h.rows([ligne(), ligne({ id: ECHEANCE_2, position: 2, label: "Solde", share_bps: 4000 })]);
    const rows = await listInstallments(TENANT, DOC);
    expect(rows.map((r) => r.position)).toEqual([1, 2]);
    expect(h.paramsAt(0).slice(0, 2)).toEqual([TENANT, DOC]);
    expect(h.sqlAt(0)).toMatch(/order by "erp_document_installments"\."position" asc/i);
  });

  it("document absent ou voisin : `null`, et AUCUNE instruction d'échéancier n'est envoyée", async () => {
    h.data["document"] = null;
    await expect(readSchedule(VOISIN, DOC, "2026-11-03")).resolves.toBeNull();
    expect(h.calls()).toEqual(["getDocument"]);
    expect(h.count()).toBe(0);
  });

  it("un document sans échéancier n'est PAS une erreur de somme : `schedule` est `null`, pas vide", async () => {
    h.data["document"] = document();
    h.rows([]); // listInstallments
    const vue = await readSchedule(TENANT, DOC, "2026-11-03");
    expect(vue?.lines).toEqual([]);
    expect(vue?.schedule).toBeNull();
    expect(vue?.anchorNote).toMatch(/Aucun échéancier/);
    // La loi `reconcileDocument` (« la somme des échéances est le total ») n'est pas invoquée sur le vide.
    expect(h.count()).toBe(1);
  });

  it("les parts sont résolues par le moteur de 043 sur le total LU, et l'état reste dérivé", async () => {
    h.data["document"] = document({ totalCents: 10000 });
    h.rows([ligne(), ligne({ id: ECHEANCE_2, position: 2, label: "Solde", share_bps: 4000 })]);
    h.rows([]); // aucun règlement rattaché

    const vue = await readSchedule(TENANT, DOC, "2026-11-03");
    expect(vue?.lines.map((l) => l.amountCents)).toEqual([6000, 4000]);
    expect(vue?.lines.map((l) => l.state)).toEqual(["unpaid", "unpaid"]);
    expect(vue?.lines.map((l) => l.capacityCents)).toEqual([6000, 4000]);
    expect(vue?.schedule?.settlement).toBe("unpaid");
    expect(vue?.asOf).toBe("2026-11-03");
    // La promesse reste en base : c'est la part qui est écrite, pas un montant déjà arrondi.
    expect(vue?.lines[0].shareBps).toBe(6000);
    expect(vue?.lines[0].promisedAmountCents).toBeNull();
  });

  it("un règlement rattaché descend l'état de la ligne ; un règlement sans cible reste au document", async () => {
    h.data["document"] = document({ paidCents: 7000 });
    h.rows([ligne(), ligne({ id: ECHEANCE_2, position: 2, label: "Solde", share_bps: 4000 })]);
    h.rows([{ installment_id: ECHEANCE_1, amount_cents: 6000 }, { installment_id: null, amount_cents: 1000 }]);

    const vue = await readSchedule(TENANT, DOC, "2026-11-03");
    expect(vue?.lines.map((l) => l.state)).toEqual(["paid", "unpaid"]);
    expect(vue?.schedule?.unassignedCents).toBe(1000);
    expect(vue?.schedule?.paidCents).toBe(7000);
  });

  it("une échéance conditionnelle sans ancre ne reçoit pas de jour depuis l'horloge", async () => {
    h.data["document"] = document();
    h.rows([ligne({ trigger_code: "on_delivery", due_on: null, due_after_days: 30, share_bps: 10000 })]);
    h.rows([]);

    const vue = await readSchedule(TENANT, DOC, "2026-11-03");
    expect(vue?.lines[0].dueOn).toBeNull();
    expect(vue?.lines[0].daysLate).toBe(0);
    expect(vue?.anchorNote).toMatch(/constatée/);
  });
});

describe("poseInstallments — une pose, une instruction, deux gardes dans le WHERE", () => {
  it("la forme et la somme sont jugées AVANT l'appel réseau", async () => {
    h.data["document"] = document({ totalCents: 10000 });
    // 6 000 + 3 000 = 9 000 bps : la somme des parts n'est pas 10 000.
    const err = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 3000, "2026-12-15")],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PricingError);
    expect((err as PricingError).code).toBe("SCHEDULE_SHARE_SUM");
    expect(h.count()).toBe(0);
  });

  it("part ET montant sur la même ligne est refusé avant d'écrire (`…_kind_chk`)", async () => {
    const err = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [{ ...part(1, "Acompte", 6000, "2026-11-15"), amountCents: 6000 }],
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstallmentError);
    expect((err as InstallmentError).code).toBe("INSTALLMENT_LINE_KIND");
    expect(h.count()).toBe(0);
  });

  it("LA POSE NE FAIT QU'UNE INSTRUCTION, verrou et gardes dedans", async () => {
    h.rows([ligne()]);
    const r = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 4000, "2026-12-15")],
    });

    expect(r.ok).toBe(true);
    expect(h.count()).toBe(1); // pas de « lire puis écrire » : la garde vit dans l'instruction
    const sql0 = h.sqlAt(0);
    expect(sql0).toMatch(/with verrou as\s*\(\s*update "erp_documents"/i);
    expect(sql0).toMatch(/"total_cents" = /i); // le total relu du calcul n'est pas cru sur parole
    expect(sql0).toMatch(/not exists \(\s*select 1\s+from "erp_document_installments" i\s+join "erp_payments"/i);
    expect(sql0).toMatch(/on conflict \("tenant_id", "document_id", "position"\) do update/i);
    expect(sql0).toMatch(/exists \(select 1 from depose\)/i); // le surplus ne se retire que si la pose a réussi
    expect(h.paramsAt(0)[0]).toBe(TENANT);
  });

  it("garde manquée et lignes déjà rapprochées : le refus est nommé avec le compte réel", async () => {
    // Le document existe toujours (sinon le refus serait `not_found`) : ce qui a bloqué, c'est la garde.
    h.data["document"] = document();
    h.rows([]); // l'instruction de pose n'écrit rien (verrou non pris)
    h.rows([{ n: 2 }]); // le compte des lignes rapprochées, relu pour NOMMER le refus
    const r = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 4000, "2026-12-15")],
    });
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === "reconciled") expect(r.count).toBe(2);
    expect(h.count()).toBe(2); // pose, puis relecture pour nommer — jamais une écriture de plus
  });

  it("total changé entre-temps : `total_changed` avec le total relu, et rien d'écrit", async () => {
    h.data["document"] = document({ totalCents: 12000 });
    h.rows([]); // pose sans ligne rendue
    h.rows([{ n: 0 }]); // aucune ligne rapprochée
    const r = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 4000, "2026-12-15")],
    });
    expect(r.ok).toBe(false);
    if (!r.ok && r.reason === "total_changed") expect(r.totalCents).toBe(12000);
  });

  it("document inexistant : `not_found`, sans second diagnostic inutile", async () => {
    h.data["document"] = null;
    h.rows([]); // pose sans ligne rendue
    const r = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 10000, "2026-11-15")],
    });
    expect(r).toEqual({ ok: false, reason: "not_found" });
    expect(h.count()).toBe(1);
  });

  it("deux rangs au même poste : le `23505` de la base devient un refus nommé", async () => {
    h.fail(wrappedPgError("23505", 'duplicate key value violates unique constraint "erp_document_installments_document_position_unique"'));
    const r = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 6000, "2026-11-15"), part(2, "Solde", 4000, "2026-12-15")],
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("position_conflict");
  });

  it("document d'un voisin : la FK composite rend `23503`, donc `not_found`", async () => {
    h.fail(wrappedPgError("23503", 'violates foreign key constraint "erp_document_installments_document_fk"'));
    const r = await poseInstallments(TENANT, {
      documentId: DOC,
      totalCents: 10000,
      lines: [part(1, "Acompte", 10000, "2026-11-15")],
    });
    expect(r).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("deleteSchedule — retirer un plan, sans jamais défaire un encaissement", () => {
  it("UNE instruction, et le DELETE est subordonné au verrou", async () => {
    h.rows([{ n: 3 }]);
    const r = await deleteSchedule(TENANT, DOC);
    expect(r).toEqual({ deleted: true, count: 3 });
    expect(h.count()).toBe(1);
    const sql0 = h.sqlAt(0);
    expect(sql0).toMatch(/with verrou as\s*\(\s*update "erp_documents"/i);
    expect(sql0).toMatch(/not exists \(\s*select 1\s+from "erp_document_installments" i\s+join "erp_payments"/i);
    expect(sql0).toMatch(/delete from "erp_document_installments"/i);
    expect(sql0).toMatch(/exists \(select 1 from verrou\)/i);
    expect(h.paramsAt(0)[0]).toBe(TENANT);
  });

  it("garde manquée avec des lignes qui restent : `reconciled`, et rien d'effacé", async () => {
    h.data["document"] = document();
    h.rows([{ n: 0 }]); // le verrou n'a rien pris : les lignes sont toutes rapprochées
    h.rows([{ n: 2 }]); // relecture pour NOMMER
    const r = await deleteSchedule(TENANT, DOC);
    expect(r).toEqual({ deleted: false, reason: "reconciled", count: 2 });
    expect(h.count()).toBe(2); // retrait, puis relecture : jamais une écriture de plus
  });

  it("document absent ou voisin : `not_found`, sans second diagnostic", async () => {
    h.data["document"] = null;
    h.rows([{ n: 0 }]);
    expect(await deleteSchedule(VOISIN, DOC)).toEqual({ deleted: false, reason: "not_found" });
    expect(h.count()).toBe(1);
  });

  it("document sans échéancier : le retrait est VRAI et le compte est zéro", async () => {
    h.data["document"] = document();
    h.rows([{ n: 0 }]); // rien à retirer
    h.rows([{ n: 0 }]); // et il ne reste aucune ligne
    expect(await deleteSchedule(TENANT, DOC)).toEqual({ deleted: true, count: 0 });
  });

  it("identifiant illisible : refusé avant tout appel (400), pas envoyé en `22P02`", async () => {
    const err = await deleteSchedule(TENANT, "pas-un-uuid").catch((e: unknown) => e);
    expect((err as { status: number }).status).toBe(400);
    expect(h.count()).toBe(0);
  });
});

describe("les deux dépôts ne débordent pas leur mandat", () => {
  it("aucun `db.transaction(` : l'atomicité est portée par l'instruction unique (mesuré)", () => {
    for (const fichier of [
      join(process.cwd(), "src", "lib", "crm", "followups-store.ts"),
      join(process.cwd(), "src", "lib", "erp", "installments-store.ts"),
    ]) {
      // Le scan ôte les commentaires : les en-têtes **citent** `db.transaction(` pour dire qu'il n'y a
      // pas droit (précédent `pricing/absence-io.test.ts`, 043 T017). Juger la prose serait un garde fausse.
      const source = readFileSync(fichier, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/^[\t ]*\/\/.*$/gm, " ");
      expect(source, `transaction incohérente dans ${fichier}`).not.toMatch(/db\.transaction\(/);
    }
  });

  it("le dépôt d'échéances n'écrit AUCUN règlement : la capacité est l'affaire de `payments`", () => {
    const source = readFileSync(join(process.cwd(), "src", "lib", "erp", "installments-store.ts"), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/^[\t ]*\/\/.*$/gm, " ");
    expect(source).not.toMatch(/insert into "erp_payments"/i);
    expect(source).not.toMatch(/kernel_mail_outbox/);
    expect(source).toMatch(/erp_document_installments/);
  });

  it("base non configurée = indisponibilité (503), jamais un plan vide", async () => {
    h.data["configured"] = false;
    h.data["document"] = document();
    h.rows([]);
    const v = await readSchedule(TENANT, DOC, "2026-11-03").catch((e: unknown) => e);
    expect((v as Error).message).toMatch(/indisponible/i);
    h.data["configured"] = true;
  });
});
