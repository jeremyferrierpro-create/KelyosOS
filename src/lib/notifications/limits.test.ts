/**
 * Feature 021 / P056 — T019 : les bornes et les vocabulaires sont UNE SOURCE, et cette
 * épingle la liste fermée telle qu'elle a été MESURÉE en base.
 *
 * Le DUO code ↔ base est vérifié à deux endroits et pour deux raisons différentes :
 *  - `scripts/apply-0020.mjs` relit `pg_get_constraintdef` sur le cluster (preuve en vif) ;
 *  - ce test épingle les mêmes valeurs dans le dépôt (preuve rejouable hors connexion).
 * Sans le second, une modification de `limits.ts` passerait inaperçue jusqu'à la prochaine
 * exécution du script d'application — c'est-à-dire trop tard pour le relecteur du diff.
 *
 * DEPUIS T025 (feature 044), LE DUO A DEUX RÉFÉRENCES ET LE TEST LES SÉPARRE : la liste **mesurée**
 * en base le 29/10/2026 (onze kinds, six natures — `0020` appliqué) et la liste **déclarée** par
 * `drizzle/0032` § 5 (treize et huit, lues DANS LE FICHIER). La base de l'atelier n'a pas reçu
 * l'acte D-1, donc les deux listes ne coïncident pas encore ; l'écart est un **état nommé** par son
 * propre test (invariant 15), pas une différence arrondie par un `expect` plus large.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

describe("limits — la liste MESURÉE en base (0020) et la liste DÉCLARÉE par 0032, épinglées séparément", () => {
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

  /**
   * Les valeurs d'un `CHECK … IN (…)` lues DANS LE FICHIER de migration, pas recopiées ici.
   * Commentaire retiré d'abord : une ligne `--` documente, elle ne déclare rien (patron de
   * `src/lib/db/migrations/fk-set-null.test.ts`). La dernière occurrence gagne : `0020` pose la
   * borne de onze, `0032` § 5 la remplace par celle de treize, et l'état NET du jeu de
   * migrations est ce qui sera joué en base.
   */
  function valeursCheck0032(nomContrainte: string, colonne: string): string[] {
    const texte = readFileSync(join(process.cwd(), "drizzle", "0032_pipeline_followups_schedules.sql"), "utf8")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");
    const motif = new RegExp(
      `ADD CONSTRAINT "${nomContrainte}" CHECK \\(\\s*"${colonne}" IN \\(([\\s\\S]*?)\\)\\s*\\)`,
    );
    const occurrences = [...texte.matchAll(new RegExp(motif.source, "g"))];
    const derniere = occurrences[occurrences.length - 1];
    if (!derniere) return [];
    return [...derniere[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  }

  it("les 13 kinds du code sont exactement ceux que `0032` § 5 déclare", () => {
    const declares = valeursCheck0032("kernel_notifications_kind_chk", "kind");
    expect(declares).toHaveLength(13);
    expect([...NOTIFICATION_KINDS].sort()).toEqual([...declares].sort());
    expect(NOTIFICATION_KINDS.length).toBe(13);
  });

  it("les 8 natures d'objet du code sont exactement celles que `0032` § 5 déclare", () => {
    const declares = valeursCheck0032("kernel_notifications_entity_kind_chk", "entity_kind");
    expect(declares).toHaveLength(8);
    expect([...NOTIFICATION_ENTITY_KINDS].sort()).toEqual([...declares].sort());
  });

  it("L'ÉCART AVEC LA BASE EST UN ÉTAT NOMMÉ, PAS UN SILENCE : les 11 mesurés sont un sous-ensemble strict", () => {
    // La base de l'atelier porte encore la borne de `0020` (re-mesuré le 03/11/2026,
    // `log/v7-probe-0032.log` : « 5 conformes · 0 écart », `0032` **non appliqué**). Deux kinds et
    // deux natures sont donc déclarés par le dépôt sans être licites en base tant que l'acte D-1
    // (casier T010 de `specs/044`) n'est pas signé. Cet test échoue dans les DEUX sens : un écart
    // qui grandirait au-delà des quatre valeurs de `0032`, et un écart qui disparaîtrait sans que
    // la mesure `BASE_KINDS` soit réécrite par une relecture réelle.
    const surjeuKinds = NOTIFICATION_KINDS.filter((k) => !BASE_KINDS.includes(k)).sort();
    const surjeuEntities = NOTIFICATION_ENTITY_KINDS.filter((e) => !BASE_ENTITY_KINDS.includes(e)).sort();
    expect(surjeuKinds).toEqual(["followup_due", "installment_due"]);
    expect(surjeuEntities).toEqual(["followup", "installment"]);
    for (const kind of BASE_KINDS) expect(isNotificationKind(kind)).toBe(true);
    for (const entity of BASE_ENTITY_KINDS) expect(isNotificationEntityKind(entity)).toBe(true);
  });

  it("les 3 sévérités sont exactement ceux du CHECK de la base — aucune migration ne les élargit", () => {
    expect([...NOTIFICATION_SEVERITIES].sort()).toEqual(BASE_SEVERITIES);
  });

  it("aucun kind hors liste n'est reconnu, et les recognisseurs ne dérivent pas d'un cast", () => {
    expect(isNotificationKind("invoice_overdue")).toBe(true);
    expect(isNotificationKind("invoice_paye")).toBe(false);
    expect(isNotificationKind(null)).toBe(false);
    expect(isNotificationKind(42)).toBe(false);
    expect(isNotificationSeverity("critique")).toBe(false);
    expect(isNotificationEntityKind("ticket")).toBe(false);
    // Un kind que `0032` ne déclare pas reste refusé, même s'il sonne juste.
    expect(isNotificationKind("relance_overdue")).toBe(false);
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
    // La liste est fermée (11 mesurés en base, 13 déclarés par `0032`). US3.3 se lit donc comme
    // « rien de plus » : une demande expirée ne signale pas, elle laisse le scan révoquer l'alerte
    // vivante.
    expect(NOTIFICATION_KINDS).not.toContain("approval_expired");
    expect(NOTIFICATION_KINDS).not.toContain("followup_overdue");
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

  it("les huit sources attendues sont là, ni plus ni moins", () => {
    expect([...NOTIFICATION_SOURCES].sort()).toEqual(
      [
        "crm_deals",
        "crm_followups",
        "erp_document_installments",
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

    // Feature 044 : les deux sources nouvelles restent dans LEUR domaine. `notification:read`
    // n'ouvre rien, et une relance ne devient pas lisible parce qu'un opérateur voit des alertes.
    expect(SOURCE_REQUIRED_SCOPE.crm_followups).toBe("crm:read");
    expect(SOURCE_REQUIRED_SCOPE.erp_document_installments).toBe("erp:read");
  });

  it("`isNotificationSource` ne reconnaît que ces huit-là — pas d'objet signalable parallèle", () => {
    expect(isNotificationSource("crm_deals")).toBe(true);
    expect(isNotificationSource("crm_followups")).toBe(true);
    expect(isNotificationSource("kernel_notifications")).toBe(false);
    expect(isNotificationSource("crm_mails")).toBe(false);
    expect(isNotificationSource(null)).toBe(false);
  });
});
