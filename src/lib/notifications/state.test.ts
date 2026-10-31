/**
 * Feature 021 / P056 — T019 : le cycle de vie, y compris les transitions INTERDITES.
 *
 * Un test qui asserte un REFUS vaut plus qu'un test qui asserte un succès : c'est le refus qui
 * porte la gouvernance. Chaque refus testé ici énonce aussi POURQUOI il refuse — si la raison
 * change, le test le dit, et la relectrice du diff comprend de quoi il retourne.
 *
 * Aucun horodatage n'est produit par ces fonctions (module PUR) : elles jugent des transitions,
 * l'appelant injecte l'horodatage. Les tests manipulent donc des tampons, jamais l'heure réelle.
 */
import { describe, it, expect } from "vitest";
import { dedupeKeyOf } from "./limits";
import {
  NOTIFICATION_STATES,
  assertDismiss,
  assertMarkRead,
  assertRevoke,
  canTransition,
  isStillPending,
  isVisible,
  shouldRevoke,
  sourcesOfDedupeKeys,
  stateOf,
  type NotificationState,
  type NotificationStamps,
} from "./state";

const NONE: NotificationStamps = { readAt: null, dismissedAt: null, revokedAt: null };
const stamps = (partial: Partial<NotificationStamps>): NotificationStamps => ({ ...NONE, ...partial });

describe("state · l'état se déduit, il n'est pas stocké", () => {
  it("les quatre tampons de référence", () => {
    expect(stateOf(NONE)).toBe("unread");
    expect(stateOf(stamps({ readAt: "2026-03-01T10:00:00.000Z" }))).toBe("read");
    expect(stateOf(stamps({ readAt: "2026-03-01T10:00:00.000Z", dismissedAt: "2026-03-01T11:00:00.000Z" }))).toBe(
      "dismissed",
    );
    expect(stateOf(stamps({ revokedAt: "2026-03-01T12:00:00.000Z" }))).toBe("revoked");
  });

  it("l'extinction du fait prime sur le geste humain, puis l'écartement prime sur la lecture", () => {
    // Les trois tampons posés : la ligne a été lue, écartée, puis le fait a cessé. C'est bien
    // `revoked` qu'il faut rendre — un centre qui afficherait « écartée » ferait croire que
    // l'opérateur a traité une alerte que le système a lui-même éteinte.
    expect(stateOf(stamps({ readAt: "a", dismissedAt: "b", revokedAt: "c" }))).toBe("revoked");
    expect(stateOf(stamps({ readAt: "a", dismissedAt: "b" }))).toBe("dismissed");
    // Écartement SANS lecture : le CHECK de la base l'autorise (`read_at IS NULL`), l'état rendu
    // est bien `dismissed`.
    expect(stateOf(stamps({ dismissedAt: "b" }))).toBe("dismissed");
  });

  it("la liste des états est fermée à quatre", () => {
    expect([...NOTIFICATION_STATES]).toEqual(["unread", "read", "dismissed", "revoked"]);
  });
});

describe("state · les transitions permises", () => {
  it("le tableau des transitions, relu entier", () => {
    const allowed: Record<NotificationState, NotificationState[]> = {
      unread: ["read", "dismissed", "revoked"],
      read: ["dismissed", "revoked"],
      dismissed: ["revoked"],
      revoked: [],
    };
    for (const from of NOTIFICATION_STATES) {
      for (const to of NOTIFICATION_STATES) {
        expect(canTransition(from, to)).toBe(allowed[from].includes(to));
      }
    }
  });

  it("`revoked` est TERMINAL : rien ne se ré-ouvre", () => {
    for (const to of NOTIFICATION_STATES) expect(canTransition("revoked", to)).toBe(false);
    expect(assertMarkRead("revoked").ok).toBe(false);
    expect(assertDismiss("revoked").ok).toBe(false);
    expect(assertRevoke("revoked")).toEqual({ ok: true }); // idempotent : éteindre une éteinte ne fait rien
  });

  it("marquer lu est idempotent (une relecture ne doit pas écrire)", () => {
    expect(assertMarkRead("read")).toEqual({ ok: true });
    expect(assertMarkRead("unread")).toEqual({ ok: true });
  });

  it("écarter est permis sur une alerte vivante, lue ou non, et idempotent", () => {
    expect(assertDismiss("unread").ok).toBe(true);
    expect(assertDismiss("read").ok).toBe(true);
    expect(assertDismiss("dismissed").ok).toBe(true);
  });
});

describe("state · les transitions refusées, et le motif rendu", () => {
  it("une lecture APRÈS écartement est refusée EN CITANT le CHECK de la base", () => {
    // La base tient l'ordre par `kernel_notifications_cycle_chk` ; le module refuse avant
    // d'écrire. Deux garde-fous qui disent la même chose — et le test vérifie qu'ils disent le
    // même nom, sinon l'un des deux aura dérivé.
    const r = assertMarkRead("dismissed");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("kernel_notifications_cycle_chk");
  });

  it("toute raison de refus est non vide (un refus muet ne se relit pas)", () => {
    for (const check of [assertMarkRead("revoked"), assertDismiss("revoked"), assertMarkRead("dismissed")]) {
      expect(check.ok).toBe(false);
      if (!check.ok) expect(check.reason.trim().length).toBeGreaterThan(10);
    }
  });
});

describe("state · ce que l'écran montre et ce que le scan reparcourt", () => {
  it("une alerte lue ou écartée n'est plus une nouveauté (FR-009)", () => {
    expect(isStillPending("unread")).toBe(true);
    for (const s of ["read", "dismissed", "revoked"] as const) expect(isStillPending(s)).toBe(false);
  });

  it("une alerte éteinte ne se reaffiche pas ; une alerte lue reste visible", () => {
    expect(isVisible("unread")).toBe(true);
    expect(isVisible("read")).toBe(true);
    expect(isVisible("dismissed")).toBe(false);
    expect(isVisible("revoked")).toBe(false);
  });
});

describe("state · la révocation se juge, elle ne se devine pas", () => {
  it("jamais de révocation sur une source non lue ou tronquée", () => {
    // Le plafond de 50 lignes par source est une BORNE DE LECTURE, pas une preuve que l'objet
    // a cessé. Révoquer là-dessus effacerait un fait réel.
    const r = shouldRevoke({ state: "unread", sourceJudged: false, stillSignalled: false });
    expect(r.revoke).toBe(false);
    expect(r.reason).toContain("source non jugée");
  });

  it("objet toujours signalé : rien à éteindre", () => {
    expect(shouldRevoke({ state: "read", sourceJudged: true, stillSignalled: true })).toEqual({
      revoke: false,
      reason: null,
    });
  });

  it("fait cessé, source réellement jugée : révocation licite, et le motif est dit", () => {
    const r = shouldRevoke({ state: "unread", sourceJudged: true, stillSignalled: false });
    expect(r.revoke).toBe(true);
    expect(r.reason).toContain("a cessé");
  });

  it("déjà éteinte : aucune seconde extinction (idempotence du scan)", () => {
    expect(shouldRevoke({ state: "revoked", sourceJudged: true, stillSignalled: false })).toEqual({
      revoke: false,
      reason: null,
    });
  });
});

describe("state · les sources se lisent dans la clé, pas dans une liste à maintenir", () => {
  it("extrait et déduplique les sources d'un jeu de clés", () => {
    const keys = [
      "erp_documents:aaaa:invoice_overdue",
      "erp_documents:bbbb:invoice_due_soon",
      "prd_deliverables:cccc:deliverable_blocked",
    ];
    expect(sourcesOfDedupeKeys(keys).sort()).toEqual(["erp_documents", "prd_deliverables"]);
  });

  it("une clé de source inconnue ne fait pas naître une source fictive du vocabulaire connu", () => {
    // `kernel_notifications` elle-même n'est pas une source : une clé de ce gabarit ne doit
    // jamais autoriser une révocation jugée sur cette « source ».
    expect(sourcesOfDedupeKeys(["kernel_notifications:aaaa:whatever"])).toEqual(["kernel_notifications"]);
    expect(sourcesOfDedupeKeys([])).toEqual([]);
  });

  it("les clés composées par `limits.ts` se décomposent en la source attendue", () => {
    // aller-retour compose/lis : la clé porte bien sa source en premier segment, sinon le dépôt
    // ne pourrait pas juger « que ce qu'il a lu » sans une liste maintenue à la main.
    expect(sourcesOfDedupeKeys([dedupeKeyOf("crm_deals", "x", "deal_expected_close")])).toEqual(["crm_deals"]);
    expect(sourcesOfDedupeKeys([dedupeKeyOf("erp_documents", "y", "invoice_overdue")])).toEqual(["erp_documents"]);
  });
});
