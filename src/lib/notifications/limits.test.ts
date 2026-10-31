/**
 * Feature 021 / P056 — T019 : les bornes et les vocabulaires sont UNE SOURCE, et cette
 * épingle la liste fermée telle qu'elle a été MESURÉE en base.
 *
 * Le DUO code ↔ base est vérifié à deux endroits et pour deux raisons différentes :
 *  - `scripts/apply-0020.mjs` relit `pg_get_constraintdef` sur le cluster (preuve en vif) ;
 *  - ce test épingle les mêmes valeurs dans le dépôt (preuve rejouable hors connexion).
 * Sans le second, une modification de `limits.ts` passerait inaperçue jusqu'à la prochaine
 * exécution du script d'application — c'est-à-dire trop tard pour le relecteur du diff.
 */
import { describe, it, expect } from "vitest";
import {
  APPROVAL_EXPIRING_LIFE_DIVISOR,
  HORIZON_DEFAULT_DAYS,
  HORIZON_MAX_DAYS,
  KIND_META,
  MAX_BODY_CHARS,
  MAX_DEDUPE_KEY_CHARS,
  MAX_PROJECTS_SCANNED,
  MAX_ROWS_PER_SOURCE,
  MAX_SIGNALS_PER_SCAN,
  MAX_TITLE_CHARS,
  NOTIFICATION_ENTITY_KINDS,
  NOTIFICATION_KINDS,
  NOTIFICATION_SEVERITIES,
  NOTIFICATION_SOURCES,
  SOURCE_REQUIRED_SCOPE,
  clipLabel,
  dedupeKeyOf,
  entityKindOf,
  isNotificationEntityKind,
  isNotificationKind,
  isNotificationSeverity,
  isNotificationSource,
  resolveHorizonDays,
  severityOf,
} from "./limits";

describe("limits — les valeurs MESURÉES en base (0020) sont épinglées", () => {
  /** Relues dans `pg_get_constraintdef` le 29/10/2026 (`apply-0020.mjs`, sortie `KINDS base=[…]`). */
  const BASE_KINDS = [
    "approval_expiring",
    "approval_pending",
    "deal_expected_close",
    "deliverable_blocked",
    "deliverable_due_soon",
    "deliverable_overdue",
    "invoice_due_soon",
    "invoice_overdue",
    "mission_awaiting_approval",
    "orchestrated_blocked",
    "orchestrated_timed_out",
  ];
  const BASE_SEVERITIES = ["info", "urgent", "warning"];
  const BASE_ENTITY_KINDS = ["approval", "deal", "deliverable", "document", "mission", "orchestrated"];

  it("les 11 kinds du code sont exactement ceux du CHECK de la base", () => {
    expect([...NOTIFICATION_KINDS].sort()).toEqual(BASE_KINDS);
    expect(NOTIFICATION_KINDS.length).toBe(11);
  });

  it("les 3 sévérités et les 6 natures d'objet sont exactement ceux du CHECK de la base", () => {
    expect([...NOTIFICATION_SEVERITIES].sort()).toEqual(BASE_SEVERITIES);
    expect([...NOTIFICATION_ENTITY_KINDS].sort()).toEqual(BASE_ENTITY_KINDS);
  });

  it("aucun kind hors liste n'est reconnu, et les recognisseurs ne dérivent pas d'un cast", () => {
    expect(isNotificationKind("invoice_overdue")).toBe(true);
    expect(isNotificationKind("invoice_paye")).toBe(false);
    expect(isNotificationKind(null)).toBe(false);
    expect(isNotificationKind(42)).toBe(false);
    expect(isNotificationSeverity("critique")).toBe(false);
    expect(isNotificationEntityKind("ticket")).toBe(false);
  });
});

describe("limits — KIND_META couvre la liste fermée sans en dépasser le vocabulaire", () => {
  it("chaque kind a une nature d'objet et une sévérité licites", () => {
    const keys = Object.keys(KIND_META).sort();
    expect(keys).toEqual([...NOTIFICATION_KINDS].sort());
    for (const kind of NOTIFICATION_KINDS) {
      expect(isNotificationEntityKind(KIND_META[kind].entityKind)).toBe(true);
      expect(isNotificationSeverity(KIND_META[kind].severity)).toBe(true);
    }
  });

  it("severityOf et entityKindOf sont la table, pas une recomposition", () => {
    expect(severityOf("invoice_overdue")).toBe("urgent");
    expect(severityOf("deal_expected_close")).toBe("info");
    expect(entityKindOf("approval_pending")).toBe("approval");
    expect(entityKindOf("orchestrated_blocked")).toBe("orchestrated");
  });

  it("un signal éteint à tort n'existe pas : la demande expirée n'a pas de kind propre", () => {
    // La liste est fermée à 11. US3.3 se lit donc comme « rien de plus » : une demande expirée
    // ne signale pas, elle laisse le scan révoquer l'alerte vivante.
    expect(NOTIFICATION_KINDS).not.toContain("approval_expired");
  });
});

describe("limits — les bornes sont dites, pas négociées en silence", () => {
  it("les valeurs de référence sont celles de la spec FR-006", () => {
    expect(HORIZON_DEFAULT_DAYS).toBe(7);
    expect(HORIZON_MAX_DAYS).toBe(30);
    expect(MAX_ROWS_PER_SOURCE).toBe(50);
    expect(MAX_SIGNALS_PER_SCAN).toBe(100);
    expect(MAX_PROJECTS_SCANNED).toBe(20);
    expect(APPROVAL_EXPIRING_LIFE_DIVISOR).toBe(3);
    expect([MAX_TITLE_CHARS, MAX_BODY_CHARS, MAX_DEDUPE_KEY_CHARS]).toEqual([200, 500, 160]);
  });

  it("resolveHorizonDays accepte l'absence, l'entier borné, et refuse le reste typé", () => {
    expect(resolveHorizonDays(undefined)).toEqual({ ok: true, days: HORIZON_DEFAULT_DAYS });
    expect(resolveHorizonDays("")).toEqual({ ok: true, days: HORIZON_DEFAULT_DAYS });
    expect(resolveHorizonDays("3")).toEqual({ ok: true, days: 3 });
    expect(resolveHorizonDays(30)).toEqual({ ok: true, days: 30 });
    expect(resolveHorizonDays(31)).toEqual({ ok: false, reason: "horizon hors borne : 1..30 jours." });
    expect(resolveHorizonDays(0)).toMatchObject({ ok: false });
    expect(resolveHorizonDays(-5)).toMatchObject({ ok: false });
    expect(resolveHorizonDays(1.5)).toMatchObject({ ok: false });
    expect(resolveHorizonDays("deux semaines")).toMatchObject({ ok: false });
  });

  it("une horizon refusée mentionne la borne — l'opérateur doit pouvoir la relire", () => {
    const r = resolveHorizonDays(9999);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("1..30");
  });
});

describe("limits — clipLabel et dedupeKeyOf", () => {
  it("laisse intact ce qui tient dans la borne", () => {
    expect(clipLabel("Facture FA-2026-0001", MAX_TITLE_CHARS)).toBe("Facture FA-2026-0001");
  });

  it("ramène dans la borne EN LE DISANT (marque de troncature)", () => {
    const long = "a".repeat(MAX_TITLE_CHARS + 50);
    const clipped = clipLabel(long, MAX_TITLE_CHARS);
    expect(clipped.length).toBe(MAX_TITLE_CHARS);
    expect(clipped.endsWith("…")).toBe(true);
  });

  it("ne dépasse jamais la borne quand max vaut 1", () => {
    expect(clipLabel("abc", 1).length).toBeLessThanOrEqual(1);
  });

  it("compose la clé d'idempotence {source}:{entité}:{kind}, bornée à 160", () => {
    const key = dedupeKeyOf("erp_documents", "33368007-23ae-4d9f-a5e8-e38754c16ece", "invoice_overdue");
    expect(key).toBe(`erp_documents:33368007-23ae-4d9f-a5e8-e38754c16ece:invoice_overdue`);
    expect(key.length).toBeLessThanOrEqual(MAX_DEDUPE_KEY_CHARS);
    // Stable : la même entrée donne la même clé, sans horodatage — sinon chaque jour créerait
    // une alerte neuve sur le même fait (FR-005, SC-003).
    expect(dedupeKeyOf("erp_documents", "33368007-23ae-4d9f-a5e8-e38754c16ece", "invoice_overdue")).toBe(key);
    const huge = dedupeKeyOf("kernel_orchestrated_missions", "x".repeat(200), "orchestrated_timed_out");
    expect(huge.length).toBe(MAX_DEDUPE_KEY_CHARS);
  });
});

describe("limits — la frontière qui empêche la centrale d'être une porte dérobée (décision 4)", () => {
  it("toute source exige une portée de DOMAINE, jamais une portée de notification", () => {
    for (const source of NOTIFICATION_SOURCES) {
      const scope = SOURCE_REQUIRED_SCOPE[source];
      expect(scope).not.toContain("notification:");
      expect(scope.endsWith(":read")).toBe(true);
    }
  });

  it("les six sources attendues sont là, ni plus ni moins", () => {
    expect([...NOTIFICATION_SOURCES].sort()).toEqual(
      [
        "crm_deals",
        "erp_documents",
        "kernel_missions",
        "kernel_mission_approvals",
        "kernel_orchestrated_missions",
        "prd_deliverables",
      ].sort(),
    );
    // Aucun domaine caché derrière la liste : `SOURCE_REQUIRED_SCOPE` couvre exactement les
    // sources déclarées, ni plus (une source non listée serait lue en silence), ni moins.
    expect(Object.keys(SOURCE_REQUIRED_SCOPE).sort()).toEqual([...NOTIFICATION_SOURCES].sort());
  });

  it("`isNotificationSource` ne reconnaît que ces six-là — pas d'objet signalable parallèle", () => {
    expect(isNotificationSource("crm_deals")).toBe(true);
    expect(isNotificationSource("kernel_notifications")).toBe(false);
    expect(isNotificationSource(null)).toBe(false);
  });
});
