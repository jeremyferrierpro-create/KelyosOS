/**
 * Feature 021 / P056 — T019 : la dérivation des signaux, US1→US6 en cas limites.
 *
 * Le jour et l'horodatage sont INJECTÉS ici — c'est ce qui rend ces cas écrits une seule fois
 * et relus dans dix ans (ADR-0001). Aucun test de ce fichier ne dépend de l'heure réelle.
 *
 * Ce que chaque groupe vérifie d'abord : qu'un signal ne naît QUE d'un fait déjà écrit en base.
 * Une facture soldée, un livrable `done`, une affaire `won`, une approbation `approved` : la
 * dérivation rend VIDE, et c'est précisément ce vide qui fera naître la révocation au scan
 * suivant. Un test qui asserte « rien à signaler » asserts donc plus qu'une absence — il asserte
 * que le réveil ne réinvente pas le fait qu'il doit éteindre.
 */
import { describe, it, expect } from "vitest";
import {
  deriveSignals,
  type ApprovalInput,
  type DealInput,
  type DeliverableInput,
  type ErpDocInput,
  type FollowupInput,
  type InstallmentInput,
  type MissionInput,
  type OrchMissionInput,
} from "./signals";
import { MAX_BODY_CHARS, MAX_SIGNALS_PER_SCAN, MAX_TITLE_CHARS } from "./limits";

const TODAY = "2026-03-01";
const NOW = new Date("2026-03-01T12:00:00.000Z");

function doc(partial: Partial<ErpDocInput> = {}): ErpDocInput {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    kind: "invoice",
    number: "FA-2026-0001",
    status: "sent",
    dueOn: "2026-02-20",
    paidCents: 0,
    totalCents: 125000,
    projectId: null,
    ...partial,
  };
}

function del(partial: Partial<DeliverableInput> = {}): DeliverableInput {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    projectId: "pj-1",
    title: "Maquette de l'atelier",
    state: "todo",
    dueOn: "2026-02-25",
    ...partial,
  };
}

function mission(partial: Partial<MissionInput> = {}): MissionInput {
  return { id: "33333333-3333-4333-8333-333333333333", state: "awaiting_approval", ...partial };
}

function approval(partial: Partial<ApprovalInput> = {}): ApprovalInput {
  return {
    id: "44444444-4444-4444-8444-444444444444",
    missionId: "33333333-3333-4333-8333-333333333333",
    tool: "shell",
    status: "pending",
    expiresAt: "2026-03-02T06:00:00.000Z",
    // Demande posée 18 h avant sa fin de validité : le défaut reste HORS de la fenêtre, pour
    // qu'un test qui ne parle pas d'expiration ne soit pas accidentellement un test d'expiration.
    requestedAt: "2026-03-01T12:00:00.000Z",
    ...partial,
  };
}

function orch(partial: Partial<OrchMissionInput> = {}): OrchMissionInput {
  return { id: "55555555-5555-4555-8555-555555555555", goal: "Assembler le rapport", state: "blocked", ...partial };
}

function deal(partial: Partial<DealInput> = {}): DealInput {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    projectId: "pj-1",
    title: "Refonte du site",
    stage: "proposal",
    expectedCloseDate: "2026-03-04",
    ...partial,
  };
}

/** Un scan « une seule source » pour lire un signal sans bruit de fond. */
function scanErp(rows: ErpDocInput[], horizonDays?: number) {
  return deriveSignals({ todayIso: TODAY, now: NOW, horizonDays, erpDocuments: rows });
}

describe("signals · US1 — une échéance passée se remonte d'elle-même", () => {
  it("facture impayée dont l'échéance est dépassée : invoice_overdue, urgent, jours de retard rendus", () => {
    const { signals } = scanErp([doc()]);
    expect(signals).toHaveLength(1);
    const s = signals[0];
    expect(s.kind).toBe("invoice_overdue");
    expect(s.severity).toBe("urgent");
    expect(s.entityKind).toBe("document");
    expect(s.source).toBe("erp_documents");
    expect(s.daysOverdue).toBe(9); // 2026-02-20 → 2026-03-01
    expect(s.asOf).toBe(TODAY);
    expect(s.title).toContain("FA-2026-0001");
  });

  it("le nombre de jours vient de la fonction rappelée, pas d'une formule du module", () => {
    // Le cas est verrouillé en grandeur dans `signals.delegation.test.ts` (FR-003) ; ici on
    // vérifie qu'il EST présent, nuancé par le règlement partiel.
    const partial = doc({ dueOn: "2026-02-10", paidCents: 50000 });
    const { signals } = scanErp([partial]);
    expect(signals[0].daysOverdue).toBe(19);
  });

  it("règlement partiel : toujours recouvrable, donc toujours signalable", () => {
    const { signals } = scanErp([doc({ paidCents: 1000 })]);
    expect(signals.map((s) => s.kind)).toEqual(["invoice_overdue"]);
  });

  it("facture SOLDÉE : plus aucun signal — c'est ce vide qui fera révoquer l'alerte vivante", () => {
    const { signals, undatable } = scanErp([doc({ paidCents: 125000 })]);
    expect(signals).toEqual([]);
    expect(undatable).toBe(0);
  });

  it("un devis n'est pas une somme due, même daté dans le passé", () => {
    expect(scanErp([doc({ kind: "quote" })]).signals).toEqual([]);
  });

  it("une facture brouillon n'est pas opposable : rien à signaler", () => {
    expect(scanErp([doc({ status: "draft" })]).signals).toEqual([]);
  });

  it("`due_on` NULL = pas d'échéance = pas de signal, et PAS une ligne non dérivable", () => {
    const { signals, undatable } = scanErp([doc({ dueOn: null })]);
    expect(signals).toEqual([]);
    expect(undatable).toBe(0);
  });

  it("date PRÉSENTE mais illisible : ligne comptée `undatable`, aucun retard inventé", () => {
    const { signals, undatable } = scanErp([doc({ dueOn: "01/03/2026" }), doc({ dueOn: "2026-02-30" })]);
    expect(signals).toEqual([]);
    expect(undatable).toBe(2);
  });

  it("le jour qui change ne crée pas une alerte neuve : la clé ne porte pas de date", () => {
    const key = scanErp([doc()]).signals[0].dedupeKey;
    const nextDay = deriveSignals({ todayIso: "2026-03-02", now: NOW, erpDocuments: [doc()] }).signals[0];
    expect(nextDay.dedupeKey).toBe(key);
    expect(nextDay.daysOverdue).toBe(10); // le relevé se rafraîchit, l'identité du fait non
  });
});

describe("signals · US1 — l'horizon borné", () => {
  it("échéance dans 7 jours (défaut) : due_soon ; dans 8 jours : hors horizon", () => {
    const inside = scanErp([doc({ dueOn: "2026-03-08" })]);
    expect(inside.signals.map((s) => s.kind)).toEqual(["invoice_due_soon"]);
    expect(inside.signals[0].daysRemaining).toBe(7);
    expect(scanErp([doc({ dueOn: "2026-03-09" })]).signals).toEqual([]);
  });

  it("horizon demandé jusqu'à 30 jours : la borne est celle de l'appelant, pas une préférence", () => {
    const { signals } = scanErp([doc({ dueOn: "2026-03-25" })], 30);
    expect(signals[0].kind).toBe("invoice_due_soon");
    expect(signals[0].daysRemaining).toBe(24);
  });

  it("échéance du jour : « aujourd'hui », jamais « dans 0 jour »", () => {
    const { signals } = scanErp([doc({ dueOn: TODAY })]);
    expect(signals[0].kind).toBe("invoice_due_soon");
    expect(signals[0].daysRemaining).toBe(0);
    expect(signals[0].title).toContain("aujourd'hui");
    expect(signals[0].body).not.toContain("0 jour");
  });

  it("horizon hors borne et `todayIso` illisible sont des REFUS typés, pas un vide", () => {
    expect(deriveSignals({ todayIso: TODAY, now: NOW, horizonDays: 31, erpDocuments: [doc()] }).refused).toContain(
      "1..30",
    );
    const bad = deriveSignals({ todayIso: "01/03/2026", now: NOW, erpDocuments: [doc()] });
    expect(bad.signals).toEqual([]);
    expect(bad.refused).not.toBeNull();
  });
});

describe("signals · FR-015 — le contenu dit un fait, pas une matière", () => {
  it("aucun montant, aucune adresse dans le titre et le corps d'une alerte de facture", () => {
    const { signals } = scanErp([doc({ totalCents: 1_250_000, paidCents: 250_000 })]);
    const s = signals[0];
    expect(s.title).not.toContain("€");
    expect(s.body).not.toContain("€");
    expect(s.body).not.toContain("1250000");
    expect(s.title.length).toBeLessThanOrEqual(200);
    expect(s.body.length).toBeLessThanOrEqual(500);
  });

  it("une mission ne recopie pas sa requête : l'entrée ne porte que `id` et `state`", () => {
    const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, missions: [mission()] });
    expect(signals).toHaveLength(1);
    expect(signals[0].kind).toBe("mission_awaiting_approval");
    expect(signals[0].title).toContain(signals[0].entityId.slice(0, 8));
  });

  it("seul `awaiting_approval` se signale : un état écrit ailleurs n'est pas une attente", () => {
    for (const state of ["running", "planning", "done", "failed", "cancelled"]) {
      expect(deriveSignals({ todayIso: TODAY, now: NOW, missions: [mission({ state })] }).signals).toEqual([]);
    }
  });
});

describe("signals · US2 — la production", () => {
  it("livrable en retard : une alerte, le nombre de jours, la nature `deliverable`", () => {
    const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, deliverables: [del()] });
    expect(signals[0].kind).toBe("deliverable_overdue");
    expect(signals[0].entityKind).toBe("deliverable");
    expect(signals[0].daysOverdue).toBe(4);
  });

  it("livrable `done` dont l'échéance est passée : rien — la production dit ce qui RESTE à faire", () => {
    const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, deliverables: [del({ state: "done" })] });
    expect(signals).toEqual([]);
  });

  it("livrable `done` à échéance proche : rien non plus (il n'y a plus rien à préparer)", () => {
    expect(deriveSignals({ todayIso: TODAY, now: NOW, deliverables: [del({ state: "done", dueOn: "2026-03-03" })] }).signals).toEqual([]);
  });

  it("livrable bloqué : UNE seule alerte, même si son échéance est dépassée", () => {
    const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, deliverables: [del({ state: "blocked" })] });
    expect(signals.map((s) => s.kind)).toEqual(["deliverable_blocked"]);
  });

  it("livrable bloqué SANS échéance : le blocage se signale quand même", () => {
    const { signals, undatable } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      deliverables: [del({ state: "blocked", dueOn: null })],
    });
    expect(signals.map((s) => s.kind)).toEqual(["deliverable_blocked"]);
    expect(undatable).toBe(0);
  });

  it("à échéance proche, dans l'horizon : `deliverable_due_soon`, sans jour de retard", () => {
    const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, deliverables: [del({ dueOn: "2026-03-05" })] });
    expect(signals[0].kind).toBe("deliverable_due_soon");
    expect(signals[0].daysOverdue).toBeNull();
    expect(signals[0].daysRemaining).toBe(4);
  });

  it("date de livrable illisible : comptée, pas convertie en retard", () => {
    const { signals, undatable } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      deliverables: [del({ dueOn: "2026-13-01" })],
    });
    expect(signals).toEqual([]);
    expect(undatable).toBe(1);
  });
});

describe("signals · US3 — l'attente humaine, sans jamais décider", () => {
  // LES CAS CI-DESSOUS SONT RÉÉCRITS PAR MESURE. La fenêtre d'expiration était une durée
  // ABSOLUE de 24 h ; relue dans `kernel/approval.ts:103-105`, la durée accordée par le noyau vaut
  // 15 min par défaut et est bornée à [1 min, 24 h]. Toute demande vivante tombait donc dans la
  // fenêtre : `approval_expiring` était l'étiquette par défaut et `approval_pending` une branche
  // MORTE en production. La fenêtre se juge désormais en fraction de la durée de la ligne.
  it("une demande qui a toute sa durée devant elle n'est PAS déjà « sur le point d'expirer »", () => {
    // LE DÉFAUT MESURÉ : avec l'ancienne fenêtre absolue de 24 h, chacune des trois demandes
    // ci-dessous — posées à l'instant, avec toute leur durée de validité devant elles — naissait
    // étiquetée `approval_expiring`, faute d'autre chose à dire. La fenêtre étant le dernier tiers,
    // une demande encore longue reste une attente ordinaire — et `approval_pending` redevient
    // atteignable en production.
    for (const remainingMin of [15, 10, 6]) {
      const { signals } = deriveSignals({
        todayIso: TODAY,
        now: NOW,
        approvals: [
          approval({
            requestedAt: "2026-03-01T12:00:00.000Z",
            expiresAt: new Date(NOW.getTime() + remainingMin * 60_000).toISOString(),
          }),
        ],
      });
      expect(signals[0].kind).toBe("approval_pending");
    }
  });

  it("15 min accordées, 5 min restantes = exactement le dernier tiers : approval_expiring", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      approvals: [approval({ requestedAt: "2026-03-01T11:50:00.000Z", expiresAt: "2026-03-01T12:05:00.000Z" })],
    });
    expect(signals[0].kind).toBe("approval_expiring");
    expect(signals[0].severity).toBe("urgent");
  });

  it("24 h accordées (le plafond du noyau), 2 h restantes : expiring aussi — la fenêtre suit la durée", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      approvals: [approval({ requestedAt: "2026-02-28T14:00:00.000Z", expiresAt: "2026-03-01T14:00:00.000Z" })],
    });
    expect(signals[0].kind).toBe("approval_expiring");
  });

  it("durée de demande non lisible : le réveil ne prétend pas savoir quand ça expire", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      approvals: [approval({ requestedAt: "bientôt", expiresAt: "2026-03-01T12:05:00.000Z" })],
    });
    // La fin de validité, elle, est lisible : elle reste citée au constat.
    expect(signals[0].kind).toBe("approval_pending");
    expect(signals[0].constat).toContain("2026-03-01T12:05:00.000Z");
  });

  it("demande déjà décidée (approuvée, refusée, expirée) : RIEN — l'alerte vivante sera révoquée", () => {
    for (const status of ["approved", "denied", "expired"]) {
      const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, approvals: [approval({ status })] });
      expect(signals).toEqual([]);
    }
  });

  it("`pending` dont la validité est dépassée : le signal dit les DEUX faits, sans requalifier", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      approvals: [approval({ expiresAt: "2026-02-28T10:00:00.000Z" })],
    });
    const s = signals[0];
    // Le noyau tient encore `pending` (mesure `approvalstore.ts:294-297`) : le réveil ne peut
    // ni se taire ni écrire `expired`. Il rend l'attente ET la date dépassée.
    expect(s.kind).toBe("approval_pending");
    expect(s.constat).toContain("pending");
    expect(s.constat).toContain("2026-02-28T10:00:00.000Z");
    expect(s.title).toContain("requalifier");
  });

  it("fin de validité illisible : ligne comptée ET attente signalée sans mention d'expiration", () => {
    const { signals, undatable } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      approvals: [approval({ expiresAt: "bientôt" })],
    });
    expect(undatable).toBe(1);
    expect(signals[0].kind).toBe("approval_pending");
    expect(signals[0].constat).not.toContain("valide jusqu'au");
    // Défaut corrigé ici même sur test T019 : la valeur brute ne se recopie pas comme si elle
    // était lue — sinon l'alerte énoncerait une validité que le module vient de compter non lisible.
    expect(signals[0].constat).toContain("non lisible");
    expect(signals[0].constat).not.toContain("bientôt");
  });

  it("une demande sans fin de validité se signale aussi : NULL n'est pas une expiration", () => {
    const { signals, undatable } = deriveSignals({ todayIso: TODAY, now: NOW, approvals: [approval({ expiresAt: null })] });
    expect(undatable).toBe(0);
    expect(signals[0].kind).toBe("approval_pending");
  });

  it("aucun signal ne contient de verbe d'exécution ou de décision (FR-007)", () => {
    const all = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      erpDocuments: [doc()],
      deliverables: [del()],
      missions: [mission()],
      approvals: [approval()],
      orchestrated: [orch()],
      deals: [deal()],
    }).signals;
    expect(all.length).toBeGreaterThan(0);
    for (const s of all) {
      expect(Object.keys(s)).not.toContain("command");
      expect(Object.keys(s)).not.toContain("autoApproved");
      expect(Object.keys(s)).not.toContain("relaunched");
      expect(s.suggestedAction.length).toBeGreaterThan(0);
    }
  });
});

describe("signals · US4 — le noyau orchestré", () => {
  it("blocked et timed_out sont des états LUS, chacun avec son kind", () => {
    const blocked = deriveSignals({ todayIso: TODAY, now: NOW, orchestrated: [orch()] }).signals;
    const timedOut = deriveSignals({ todayIso: TODAY, now: NOW, orchestrated: [orch({ state: "timed_out" })] }).signals;
    expect(blocked[0].kind).toBe("orchestrated_blocked");
    expect(timedOut[0].kind).toBe("orchestrated_timed_out");
    expect(timedOut[0].entityKind).toBe("orchestrated");
  });

  it("un état qui n'est ni l'un ni l'autre ne signale rien (aucune reprise proposée)", () => {
    for (const state of ["running", "planning", "done", "failed", "cancelled"]) {
      expect(deriveSignals({ todayIso: TODAY, now: NOW, orchestrated: [orch({ state })] }).signals).toEqual([]);
    }
  });

  it("un but long est tronqué AVEC marque, jamais coupé en silence", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      orchestrated: [orch({ goal: "x".repeat(300) })],
    });
    expect(signals[0].title.length).toBeLessThanOrEqual(200);
    expect(signals[0].title.endsWith("…")).toBe(true);
  });
});

describe("signals · US5 — le CRM, une clôture ATTENDUE", () => {
  function scanDeals(rows: DealInput[], horizonDays?: number) {
    return deriveSignals({ todayIso: TODAY, now: NOW, horizonDays, deals: rows });
  }

  it("affaire ouverte avec clôture dans l'horizon : deal_expected_close, info", () => {
    const { signals } = scanDeals([deal()]);
    expect(signals[0].kind).toBe("deal_expected_close");
    expect(signals[0].severity).toBe("info");
    expect(signals[0].daysRemaining).toBe(3);
  });

  it("affaire gagnée ou perdue : rien — ce n'est plus une échéance qui arrive", () => {
    for (const stage of ["won", "lost"]) {
      expect(scanDeals([deal({ stage })]).signals).toEqual([]);
    }
  });

  it("clôture déjà passée : rien (et l'alerte précédente sera révoquée faute d'objet)", () => {
    expect(scanDeals([deal({ expectedCloseDate: "2026-02-20" })]).signals).toEqual([]);
  });

  it("clôture hors horizon, NULL ou illisible : rien / rien / comptée", () => {
    expect(scanDeals([deal({ expectedCloseDate: "2026-03-09" })]).signals).toEqual([]);
    expect(scanDeals([deal({ expectedCloseDate: null })]).signals).toEqual([]);
    const bad = scanDeals([deal({ expectedCloseDate: "2026-02-30" })]);
    expect(bad.signals).toEqual([]);
    expect(bad.undatable).toBe(1);
  });
});

describe("signals · US6 — plafond, ordre et pureté", () => {
  /** `n` factures en retard, échéances échelonnées pour rendre l'ordre observable. */
  function manyDocs(n: number): ErpDocInput[] {
    return Array.from({ length: n }, (_, i) =>
      doc({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, dueOn: `2026-02-${String(28 - (i % 28)).padStart(2, "0")}` }),
    );
  }

  it("au-delà du plafond, la sélection est DITE (`truncated`) et bornée", () => {
    const { signals, truncated } = scanErp(manyDocs(MAX_SIGNALS_PER_SCAN + 50));
    expect(signals).toHaveLength(MAX_SIGNALS_PER_SCAN);
    expect(truncated).toBe(true);
  });

  it("en dessous du plafond, rien n'est annoncé comme tronqué", () => {
    const { signals, truncated } = scanErp(manyDocs(3));
    expect(truncated).toBe(false);
    expect(signals).toHaveLength(3);
  });

  it("ordre déterministe : urgence d'abord, puis le retard le plus ancien", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      erpDocuments: [doc()],
      deliverables: [del()],
      deals: [deal()],
      missions: [mission()],
    });
    const rank = { urgent: 0, warning: 1, info: 2 } as const;
    for (let i = 1; i < signals.length; i++) {
      expect(rank[signals[i].severity]).toBeGreaterThanOrEqual(rank[signals[i - 1].severity]);
    }
    expect(signals[0].severity).toBe("urgent");
    expect(signals[signals.length - 1].kind).toBe("deal_expected_close");
  });

  it("deux scans au-delà du plafond gardent LA MÊME sélection (SC-003 en dépend)", () => {
    const rows = manyDocs(MAX_SIGNALS_PER_SCAN + 50);
    const a = scanErp(rows).signals.map((s) => s.dedupeKey);
    const b = scanErp(rows).signals.map((s) => s.dedupeKey);
    expect(a).toEqual(b);
  });

  it("pureté : le scan ne modifie pas ses entrées et rend le même résultat deux fois", () => {
    const docs = [doc()];
    const dels = [del()];
    const frozen = JSON.stringify([docs, dels]);
    const input = { todayIso: TODAY, now: NOW, erpDocuments: docs, deliverables: dels };
    const first = deriveSignals(input);
    expect(JSON.stringify([docs, dels])).toBe(frozen);
    expect(deriveSignals(input)).toEqual(first);
    // Les objets rendus ne sont pas les objets reçus : une mutation d'un signal ne peut pas
    // remonter jusqu'à la ligne lue par un autre appelant.
    expect(first.signals[0]).not.toBe(docs[0]);
  });

  it("toutes les sources absentes = relevé vide, pas une erreur", () => {
    const r = deriveSignals({ todayIso: TODAY, now: NOW });
    expect(r).toEqual({ signals: [], undatable: 0, truncated: false, refused: null });
  });
});

// --- Feature 044 (P068) T025 — relances et échéances ---------------------------

function relance(partial: Partial<FollowupInput> = {}): FollowupInput {
  return {
    id: "77777777-7777-4777-8777-777777777777",
    dealId: "66666666-6666-4666-8666-666666666666",
    projectId: "pj-1",
    title: "Relancer l'atelier après le devis",
    channel: "mail",
    dueOn: "2026-02-25",
    result: null,
    ...partial,
  };
}

function echeance(partial: Partial<InstallmentInput> = {}): InstallmentInput {
  return {
    id: "88888888-8888-4888-8888-888888888888",
    documentId: "11111111-1111-4111-8111-111111111111",
    documentNumber: "FA-2026-0001",
    projectId: "pj-1",
    label: "Acompte 30 %",
    position: 1,
    dueOn: "2026-03-05",
    ...partial,
  };
}

describe("signaux 044 — les relances dues (FR-005, FR-015)", () => {
  it("une relance ouverte dont le jour est passé est EN RETARD ; celle qui arrive est un rappel", () => {
    const { signals, undatable } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      followups: [relance(), relance({ id: "99999999-9999-4999-8999-999999999999", dueOn: "2026-03-05" })],
    });
    expect(undatable).toBe(0);
    expect(signals).toHaveLength(2);

    const overdue = signals.find((s) => s.daysOverdue !== null)!;
    expect(overdue.kind).toBe("followup_due");
    expect(overdue.severity).toBe("warning");
    expect(overdue.entityKind).toBe("followup");
    expect(overdue.source).toBe("crm_followups");
    expect(overdue.daysOverdue).toBe(4); // 25 février → 1er mars, quatre jours
    expect(overdue.title).toBe("Relance en retard : Relancer l'atelier après le devis");
    expect(overdue.constat).toContain("canal E-mail");
    expect(overdue.suggestedAction).toContain("aucune relance n'est exécutée ici");

    const upcoming = signals.find((s) => s.daysRemaining !== null)!;
    expect(upcoming.kind).toBe("followup_due");
    expect(upcoming.daysRemaining).toBe(4);
    expect(upcoming.title).toBe("Relance dans 4 jours : Relancer l'atelier après le devis");
    // Une seule clé par relance : le passage de « dans 4 jours » à « en retard » RAFRAÎCHIT la
    // ligne existante au scan suivant, il n'en crée pas une seconde.
    expect(upcoming.dedupeKey.startsWith("crm_followups:99999999")).toBe(true);
  });

  it("clos par un humain = plus rien à signaler — c'est ce vide qui éteindra l'alerte", () => {
    for (const result of ["answered", "no_answer", "refused", "rescheduled", "unreachable"]) {
      const r = deriveSignals({ todayIso: TODAY, now: NOW, followups: [relance({ result })] });
      expect(r.signals).toEqual([]);
      expect(r.refused).toBeNull();
    }
  });

  it("date absente = silence, date illisible = ligne COMPTEE", () => {
    const sansJour = deriveSignals({ todayIso: TODAY, now: NOW, followups: [relance({ dueOn: null })] });
    expect(sansJour.signals).toEqual([]);
    expect(sansJour.undatable).toBe(0); // pas de jour lu n'est pas une date mal écrite

    const dateIllisible = deriveSignals({ todayIso: TODAY, now: NOW, followups: [relance({ dueOn: "bientôt" })] });
    expect(dateIllisible.signals).toEqual([]);
    expect(dateIllisible.undatable).toBe(1);
  });

  it("FR-015 : le bord n'apporte NI montant NI destinataire, et ce que le réveil compose n'en invente pas", () => {
    // La garde est STRUCTURELLE : `FollowupInput` et `InstallmentInput` sont les seules matières qui
    // traversent. Une clé `amountCents`, `totalCents` ou `recipientEmail` ici serait déjà la faille,
    // avant même qu'une phrase la recopie.
    expect(Object.keys(relance()).sort()).toEqual(["channel", "dealId", "dueOn", "id", "projectId", "result", "title"]);
    expect(Object.keys(echeance()).sort()).toEqual([
      "documentId",
      "documentNumber",
      "dueOn",
      "id",
      "label",
      "position",
      "projectId",
    ]);

    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      followups: [relance()],
      installments: [echeance()],
    });
    expect(signals).toHaveLength(2);
    for (const s of signals) {
      // Le `title` peut citer des mots saisis par l'humain — c'est une citation, pas une composition.
      // Le `constat` et l'action suggérée, eux, sont écrits par le réveil : ils ne chiffrent pas.
      expect(s.constat).not.toContain("€");
      expect(s.constat).not.toContain("@");
      expect(s.suggestedAction).not.toContain("€");
      expect(s.suggestedAction).not.toContain("@");
    }
  });

  it("un titre long reste dans la borne de la colonne, AVEC la marque de coupure", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      followups: [relance({ title: "Relancer ".repeat(40) })],
    });
    expect(signals[0].title.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(signals[0].title.endsWith("…")).toBe(true);
    expect(signals[0].body.length).toBeLessThanOrEqual(MAX_BODY_CHARS);
  });
});

describe("signaux 044 — les échéances à rappeler (FR-005, non-duplication avec l'argent)", () => {
  it("une échéance dans l'horizon réveille un rappel, sans montant et avec le rang du plan", () => {
    const { signals } = deriveSignals({ todayIso: TODAY, now: NOW, installments: [echeance()] });
    expect(signals).toHaveLength(1);
    expect(signals[0].kind).toBe("installment_due");
    expect(signals[0].severity).toBe("info");
    expect(signals[0].entityKind).toBe("installment");
    expect(signals[0].source).toBe("erp_document_installments");
    expect(signals[0].daysRemaining).toBe(4);
    expect(signals[0].title).toBe("Échéance 1 de FA-2026-0001 : Acompte 30 %");
    expect(signals[0].body).not.toContain("€");
  });

  it("le retard d'argent reste dit par `invoice_overdue` : une échéance passée ne double pas l'alerte", () => {
    const { signals } = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      erpDocuments: [doc({ dueOn: "2026-02-10" })],
      installments: [echeance({ dueOn: "2026-02-10" })],
    });
    expect(signals.map((s) => s.kind)).toEqual(["invoice_overdue"]);
    expect(signals.some((s) => s.kind === "installment_due")).toBe(false);

    // Hors horizon aussi : « dans onze mois » est un calendrier, pas une alerte (FR-006).
    const lointaine = deriveSignals({ todayIso: TODAY, now: NOW, installments: [echeance({ dueOn: "2026-12-20" })] });
    expect(lointaine.signals).toEqual([]);
  });

  it("trigger sans jour constaté = silence ; jour illisible = compté ; les kinds acquis ne bougent pas", () => {
    const enAttenteEvenement = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      installments: [echeance({ dueOn: null, label: "Solde après livraison" })],
    });
    expect(enAttenteEvenement.signals).toEqual([]);
    expect(enAttenteEvenement.undatable).toBe(0);

    const illisible = deriveSignals({ todayIso: TODAY, now: NOW, installments: [echeance({ dueOn: "31/03/2026" })] });
    expect(illisible.signals).toEqual([]);
    expect(illisible.undatable).toBe(1);

    // Non-régression : les six sources de la feature 021 rendent EXACTEMENT les mêmes kinds quand
    // deux sources de plus entrent dans `SignalsInput`.
    const avant = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      erpDocuments: [doc()],
      deliverables: [del()],
      missions: [mission()],
      approvals: [approval()],
      orchestrated: [orch()],
      deals: [deal()],
    });
    const apres = deriveSignals({
      todayIso: TODAY,
      now: NOW,
      erpDocuments: [doc()],
      deliverables: [del()],
      missions: [mission()],
      approvals: [approval()],
      orchestrated: [orch()],
      deals: [deal()],
      followups: [relance()],
      installments: [echeance()],
    });
    expect(apres.signals.filter((s) => s.source !== "crm_followups" && s.source !== "erp_document_installments").map((s) => s.dedupeKey))
      .toEqual(avant.signals.map((s) => s.dedupeKey));
  });
});
