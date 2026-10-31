/**
 * Feature 019 — règles de la production, testées SANS base et SANS réseau.
 *
 * Ce que ces tests figent, et pourquoi chacun compte :
 *   - la matrice de transition, comparée à la liste `CHECK` de la base (DUO) ;
 *   - l'avancement DÉRIVÉ : 0 livrable → 0 % (et non `NaN`), 1/4 → 25 %, et surtout la
 *     REPRISE qui fait **redescendre** le pourcentage — c'est US2.3, et c'est ce qu'un
 *     avancement stocké n'aurait jamais pu faire ;
 *   - les minutes entières : `0`, `-1`, `1,5` et `> 1440` sont refusés, pas arrondis ni
 *     tolérés silencieusement ;
 *   - quatre tests de NON-RÉGRESSION d'arithmétique entière, les seuls qui garantissent
 *     qu'aucun flottant ne s'est glissé dans un cumul ou un pourcentage ;
 *   - les contrats d'entrée : un client ne peut proposer ni état, ni projet, ni cumul.
 */
import { describe, it, expect } from "vitest";
import {
  DELIVERABLE_STATES,
  DELIVERABLE_STATE_LABELS,
  INITIAL_DELIVERABLE_STATE,
  allowedTransitions,
  canTransitionDeliverable,
  deliverableStateLabel,
  isDeliverableState,
  isWorkStarted,
} from "./states";
import {
  buildProgress,
  countByState,
  countOverdue,
  emptyCounts,
  isDeliverableOverdue,
  progressByState,
  progressPercent,
} from "./progress";
import {
  MAX_MINUTES_PER_ENTRY,
  MIN_MINUTES,
  breakDownTime,
  hoursAndMinutes,
  isMinutesInteger,
  minutesLabel,
  sumMinutes,
} from "./time";
import {
  DELIVERABLE_TITLE_MAX,
  DeliverableCreateInputSchema,
  DeliverableUpdateInputSchema,
  TimeEntryCreateInputSchema,
  draftFromCreate,
  TIME_NOTE_MAX,
} from "./production-input";

// --------------------------------------------------------------------------- states

describe("states — cycle de vie d'un livrable", () => {
  it("la liste des états est exactement celle du CHECK de la base", () => {
    // Copie ASSUMÉE de `prd_deliverables_state_chk` (migration 0019). La comparaison avec la
    // base RÉELLE est faite deux fois : par `scripts/apply-0019.mjs` (`ÉTATS base=[…] code=[…]`)
    // et par la preuve live `verify-production-live.ts` — un test pur ne peut pas voir la base.
    const chkCopyInBase = ["blocked", "doing", "done", "todo"];
    expect([...DELIVERABLE_STATES].sort()).toEqual(chkCopyInBase);
    expect(DELIVERABLE_STATES).toHaveLength(4);
    expect(Object.keys(DELIVERABLE_STATE_LABELS).sort()).toEqual(chkCopyInBase);
  });

  it("les états reconnus sont acceptés, les autres refusés sans être dévorés", () => {
    expect(isDeliverableState("doing")).toBe(true);
    expect(isDeliverableState("en_cours")).toBe(false);
    expect(isDeliverableState(null)).toBe(false);
    expect(deliverableStateLabel("todo")).toBe("À faire");
    expect(deliverableStateLabel("terminé")).toBe("terminé"); // valeur inconnue : elle se dit, elle ne se masque pas
  });

  it("le cycle autorisé est exactement celui de la spec", () => {
    expect(canTransitionDeliverable({ from: "todo", to: "doing" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "todo", to: "blocked" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "doing", to: "done" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "doing", to: "blocked" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "doing", to: "todo" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "done", to: "doing" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "blocked", to: "doing" }).ok).toBe(true);
    expect(canTransitionDeliverable({ from: "blocked", to: "todo" }).ok).toBe(true);
  });

  it("on ne naît pas terminé : `todo → done` est refusé", () => {
    const check = canTransitionDeliverable({ from: "todo", to: "done" });
    expect(check.ok).toBe(false);
    expect(check.ok === false && check.reason).toContain("Transition interdite");
    // Le motif nomme les issues possibles — un refus sans destination praticable n'aide pas.
    expect(check.ok === false && check.reason).toContain("En cours");
  });

  it("un retour `done → todo` passe par le travail, jamais directement", () => {
    expect(canTransitionDeliverable({ from: "done", to: "todo" }).ok).toBe(false);
    expect(allowedTransitions("done")).toEqual(["doing"]);
  });

  it("le même état n'est pas une transition", () => {
    for (const state of DELIVERABLE_STATES) {
      const check = canTransitionDeliverable({ from: state, to: state });
      expect(check.ok).toBe(false);
      expect(check.ok === false && check.reason).toContain("déjà");
    }
  });

  it("une valeur hors liste est dite inconnue, pas traitée comme un état vide", () => {
    expect(canTransitionDeliverable({ from: "expiré", to: "done" }).ok).toBe(false);
    expect(canTransitionDeliverable({ from: "todo", to: "archivé" }).ok).toBe(false);
    expect(allowedTransitions("archivé")).toEqual([]);
  });

  it("AUCUN état n'est terminal — différence assumée avec l'ERP, requise par US2.3", () => {
    // Un livrable `terminé` doit pouvoir reprendre, sinon l'avancement dérivé se fige et ment.
    for (const state of DELIVERABLE_STATES) {
      expect(allowedTransitions(state).length).toBeGreaterThan(0);
    }
  });

  it("l'état initial de toute création est `todo` et il n'y en a pas d'autre", () => {
    expect(INITIAL_DELIVERABLE_STATE).toBe("todo");
    expect(isWorkStarted("todo")).toBe(false);
    expect(isWorkStarted("blocked")).toBe(false);
    expect(isWorkStarted("doing")).toBe(true);
    expect(isWorkStarted("done")).toBe(true);
  });
});

// --------------------------------------------------------------------------- progress

describe("progress — avancement dérivé, entier, jamais menteur", () => {
  it("0 livrable → 0 %, pas `NaN`, pas 100 %", () => {
    const p = buildProgress([]);
    expect(p.percent).toBe(0);
    expect(Number.isNaN(p.percent)).toBe(false);
    expect(p.total).toBe(0);
    expect(p.hasDeliverables).toBe(false);
    expect(progressPercent(emptyCounts())).toBe(0);
  });

  it("1 terminé sur 4 → 25 %", () => {
    const p = buildProgress(["done", "todo", "todo", "todo"]);
    expect(p.percent).toBe(25);
    expect(p.counts).toEqual({ todo: 3, doing: 0, done: 1, blocked: 0 });
    expect(p.total).toBe(4);
    expect(p.hasDeliverables).toBe(true);
  });

  it("l'arrondi est TOUJOURS à l'inférieur : 1/3 → 33 %, 2/3 → 66 %", () => {
    expect(buildProgress(["done", "todo", "todo"]).percent).toBe(33);
    expect(buildProgress(["done", "done", "todo"]).percent).toBe(66);
    expect(buildProgress(["done", "blocked"]).percent).toBe(50);
  });

  it("la reprise fait REDESCENDRE l'avancement (US2.3) — ce qu'un pourcentage stocké n'aurait pas fait", () => {
    const avant = buildProgress(["done", "done", "todo", "todo"]);
    expect(avant.percent).toBe(50);
    // `done → doing` : la matrice l'autorise, et le pourcentage suit sans aucune écriture de correction.
    const apres = buildProgress(["doing", "done", "todo", "todo"]);
    expect(apres.percent).toBe(25);
    expect(apres.percent).toBeLessThan(avant.percent);
    // Allé jusqu'au bout du cycle : 100 % puis reprise à 0 %.
    expect(buildProgress(["done", "done", "done", "done"]).percent).toBe(100);
    expect(buildProgress(["doing", "done", "done", "done"]).percent).toBe(75);
    expect(buildProgress(["doing", "doing", "doing", "doing"]).percent).toBe(0);
  });

  it("le comptage ignore un état inconnu plutôt que d'inventer une catégorie", () => {
    const counts = countByState(["done", "expiré", "todo"]);
    expect(counts).toEqual({ todo: 1, doing: 0, done: 1, blocked: 0 });
    expect(progressPercent(counts)).toBe(50);
  });

  it("un livrable terminé n'est jamais en retard, un livrable sans échéance non plus", () => {
    const today = "2026-10-27";
    expect(isDeliverableOverdue({ state: "doing", dueOn: "2026-10-26", todayIso: today })).toBe(true);
    expect(isDeliverableOverdue({ state: "doing", dueOn: "2026-10-27", todayIso: today })).toBe(false); // jour même : pas de retard
    expect(isDeliverableOverdue({ state: "done", dueOn: "2026-10-01", todayIso: today })).toBe(false);
    expect(isDeliverableOverdue({ state: "todo", dueOn: null, todayIso: today })).toBe(false);
    expect(isDeliverableOverdue({ state: "blocked", dueOn: "2026-02-30", todayIso: today })).toBe(false); // date inventée
    expect(isDeliverableOverdue({ state: "blocked", dueOn: "2026-10-01", todayIso: "pas-une-date" })).toBe(false);
  });

  it("le jour jugé se rend AVEC le nombre — un décompte sans date est indatable", () => {
    const deliverables = [
      { state: "doing", dueOn: "2026-10-01" },
      { state: "todo", dueOn: "2026-11-01" },
      { state: "done", dueOn: "2026-09-01" },
      { state: "blocked", dueOn: null },
    ];
    const r = countOverdue(deliverables, "2026-10-27");
    expect(r).toEqual({ overdue: 1, asOf: "2026-10-27" });
    // Sans paramètre, la fonction se débrouille du jour UTC — et rend quand même la date.
    const auto = countOverdue(deliverables);
    expect(auto.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(auto.overdue).toBeGreaterThanOrEqual(0);
  });

  it("les parts par état ne sont PAS forcées à 100 : forcer, c'est prêter un arrondi", () => {
    const parts = progressByState({ todo: 1, doing: 1, done: 1, blocked: 1 });
    expect(parts).toEqual({ todo: 25, doing: 25, done: 25, blocked: 25 });
    const three = progressByState(countByState(["done", "done", "todo"]));
    // 2/3 = 66, 1/3 = 33 : la somme fait 99 et on ne corrige pas le 33 en 34.
    expect(three.done + three.todo).toBe(99);
    expect(progressByState(emptyCounts())).toEqual(emptyCounts());
  });
});

// --------------------------------------------------------------------------- time

describe("time — minutes entières, refusées plutôt qu'arrondies", () => {
  it("une durée licite est un entier dans [1, 1440]", () => {
    expect(MIN_MINUTES).toBe(1);
    expect(MAX_MINUTES_PER_ENTRY).toBe(1440);
    expect(isMinutesInteger(1)).toBe(true);
    expect(isMinutesInteger(90)).toBe(true);
    expect(isMinutesInteger(1440)).toBe(true);
  });

  it("les durées refusées sont refusées : 0, -1, 1,5, 1441, et les non-nombres", () => {
    expect(isMinutesInteger(0)).toBe(false);
    expect(isMinutesInteger(-1)).toBe(false);
    expect(isMinutesInteger(1.5)).toBe(false);
    expect(isMinutesInteger(1441)).toBe(false);
    expect(isMinutesInteger(MAX_MINUTES_PER_ENTRY + 1)).toBe(false);
    expect(isMinutesInteger(Number.NaN)).toBe(false);
    expect(isMinutesInteger("60")).toBe(false);
    expect(isMinutesInteger(null)).toBe(false);
  });

  it("une somme douteuse ROUGIT au lieu de devenir approximative", () => {
    expect(sumMinutes([30, 45, 15])).toEqual({ ok: true, total: 90 });
    expect(sumMinutes([])).toEqual({ ok: true, total: 0 });
    const bad = sumMinutes([30, 1.5, 45]);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.index).toBe(1); // la ligne en cause est nommée, pas seulement le refus
      expect(bad.reason).toContain("non entière");
    }
  });

  it("la répartition sépare le temps au livrable et le temps à l'espace seul", () => {
    const r = breakDownTime([
      { deliverableId: "a", minutesInt: 60 },
      { deliverableId: null, minutesInt: 30 },
      { deliverableId: "a", minutesInt: 45 },
      { deliverableId: "b", minutesInt: 5 },
    ]);
    expect(r).toEqual({
      ok: true,
      breakdown: { byDeliverable: { a: 105, b: 5 }, projectOnlyMinutes: 30, totalMinutes: 140 },
    });
    // Le total rendu est bien la somme des écritures, pas une moyenne arrangée.
    if (r.ok) {
      const b = r.breakdown;
      expect(Object.values(b.byDeliverable).reduce((s, v) => s + v, 0) + b.projectOnlyMinutes).toBe(b.totalMinutes);
    }
    const bad = breakDownTime([{ deliverableId: "a", minutesInt: 2.5 }]);
    expect(bad.ok).toBe(false);
  });

  it("l'affichage d'une durée ne passe jamais par un flottant", () => {
    expect(minutesLabel(0)).toBe("0 min"); // un cumul vide se dit, il ne devient pas « — »
    expect(minutesLabel(1)).toBe("1 min");
    expect(minutesLabel(59)).toBe("59 min");
    expect(minutesLabel(60)).toBe("1 h");
    expect(minutesLabel(90)).toBe("1 h 30");
    expect(minutesLabel(105)).toBe("1 h 45");
    expect(minutesLabel(1439)).toBe("23 h 59");
    expect(minutesLabel(-5)).toBe("—");
    expect(minutesLabel(1.5)).toBe("—");
    expect(hoursAndMinutes(125)).toEqual({ hours: 2, minutes: 5 });
    expect(hoursAndMinutes(-1)).toBeNull();
  });
});

// --------------------------------------------------------------------------- non-régression entière

describe("non-régression — aucune arithmétique flottante ne s'est glissée dans la production", () => {
  it("N1 · un cumul de minutes reste un entier sûr, quelle que soit la longueur de la liste", () => {
    const entries = Array.from({ length: 1_000 }, () => MAX_MINUTES_PER_ENTRY);
    const sum = sumMinutes(entries);
    expect(sum.ok).toBe(true);
    if (sum.ok) {
      expect(Number.isSafeInteger(sum.total)).toBe(true);
      expect(sum.total).toBe(1_440_000);
    }
  });

  it("N2 · les minutes interdites ne franchissent pas le contrat d'entrée", () => {
    const base = { minutesInt: 90, loggedOn: "2026-10-27" };
    for (const minutesInt of [0, -1, 1.5, 0.1, 1441, Number.NaN]) {
      expect(TimeEntryCreateInputSchema.safeParse({ ...base, minutesInt }).success).toBe(false);
    }
    expect(TimeEntryCreateInputSchema.safeParse(base).success).toBe(true);
    expect(TimeEntryCreateInputSchema.safeParse({ ...base, minutesInt: 1440 }).success).toBe(true);
  });

  it("N3 · le pourcentage ne surdit jamais : floor, et borné dans [0, 100]", () => {
    const etats = ["done", "todo", "doing", "blocked"];
    for (let done = 0; done <= 7; done += 1) {
      for (let other = 0; other <= 7; other += 1) {
        const states = [...Array.from({ length: done }, () => "done"), ...Array.from({ length: other }, () => etats[1])];
        const percent = buildProgress(states).percent;
        expect(Number.isInteger(percent)).toBe(true);
        expect(percent).toBeGreaterThanOrEqual(0);
        expect(percent).toBeLessThanOrEqual(100);
        // La borne haute réelle n'est atteinte que si tout est terminé — jamais par arrondi.
        if (other > 0) expect(percent).toBeLessThan(100);
      }
    }
  });

  it("N4 · l'affichage d'une durée reste fidèle à la somme entière (round-trip div/mod)", () => {
    for (const total of [0, 1, 59, 60, 61, 90, 599, 600, 1_439, 1_440, 100_000]) {
      const { hours, minutes } = hoursAndMinutes(total)!;
      expect(hours * 60 + minutes).toBe(total); // la restitution redonne exactement le cumul
      expect(minutesLabel(total)).not.toBe("—");
      expect(minutesLabel(total)).not.toContain("."); // aucune décimale dans un libellé de durée
    }
  });
});

// --------------------------------------------------------------------------- production-input

describe("production-input — ce qu'un client a le droit de proposer", () => {
  const artifactId = "3b8f1c9a-5f2e-4c7a-9a1a-2f3e4d5c6b70";

  it("accepte la création minimale : un titre", () => {
    const parsed = DeliverableCreateInputSchema.parse({ title: "Maquette du portail client" });
    expect(parsed.title).toBe("Maquette du portail client");
    expect(parsed.dueOn).toBeUndefined();
    expect(parsed.artifactId).toBeUndefined();
  });

  it("supprime ce qui ne se déclare pas : état, tenant, projet, avancement, cumul", () => {
    const parsed = DeliverableCreateInputSchema.parse({
      title: "Livrable",
      state: "done", // la porte de sortie du cycle de vie est `PATCH`, pas la création
      tenantId: "another-tenant",
      projectId: "a-project",
      progress: 100,
      percent: 100,
      cumulativeMinutes: 9_999,
    });
    expect(parsed).not.toHaveProperty("state");
    expect(parsed).not.toHaveProperty("tenantId");
    expect(parsed).not.toHaveProperty("projectId");
    expect(parsed).not.toHaveProperty("progress");
    expect(parsed).not.toHaveProperty("percent");
    expect(parsed).not.toHaveProperty("cumulativeMinutes");
  });

  it("le brouillon interne naît `todo`, avec ses valeurs par défaut", () => {
    const input = DeliverableCreateInputSchema.parse({ title: "  Cahier des charges  " });
    const draft = draftFromCreate(input);
    expect(draft).toEqual({ title: "Cahier des charges", dueOn: null, artifactId: null, note: null, state: "todo" });
  });

  it("refuse un titre vide ou trop long, et une date inventée", () => {
    expect(DeliverableCreateInputSchema.safeParse({ title: "   " }).success).toBe(false);
    expect(DeliverableCreateInputSchema.safeParse({ title: "x".repeat(DELIVERABLE_TITLE_MAX + 1) }).success).toBe(false);
    expect(DeliverableCreateInputSchema.safeParse({ title: "x".repeat(DELIVERABLE_TITLE_MAX) }).success).toBe(true);
    expect(DeliverableCreateInputSchema.safeParse({ title: "a", dueOn: "2026-02-30" }).success).toBe(false);
    expect(DeliverableCreateInputSchema.safeParse({ title: "a", dueOn: "26-10-01" }).success).toBe(false);
    expect(DeliverableCreateInputSchema.safeParse({ title: "a", dueOn: "2026-10-27" }).success).toBe(true);
  });

  it("refuse un identifiant d'artefact qui n'est pas un UUID", () => {
    expect(DeliverableCreateInputSchema.safeParse({ title: "a", artifactId: "pas-un-uuid" }).success).toBe(false);
    expect(DeliverableCreateInputSchema.safeParse({ title: "a", artifactId }).success).toBe(true);
  });

  it("`PATCH` : l'état n'est accepté que dans la liste fermée, et jamais sur une demande vide", () => {
    expect(DeliverableUpdateInputSchema.safeParse({ state: "doing" }).success).toBe(true);
    expect(DeliverableUpdateInputSchema.safeParse({ state: "archivé" }).success).toBe(false);
    expect(DeliverableUpdateInputSchema.safeParse({}).success).toBe(false);
    expect(DeliverableUpdateInputSchema.safeParse({ dueOn: null }).success).toBe(true); // effacer une échéance est une demande
  });

  it("un relevé de temps sans durée est refusé, une note trop longue aussi", () => {
    expect(TimeEntryCreateInputSchema.safeParse({ loggedOn: "2026-10-27" }).success).toBe(false);
    expect(TimeEntryCreateInputSchema.safeParse({ minutesInt: 30, note: "x".repeat(TIME_NOTE_MAX + 1) }).success).toBe(false);
    expect(TimeEntryCreateInputSchema.safeParse({ minutesInt: 30, deliverableId: "pas-un-uuid" }).success).toBe(false);
    expect(TimeEntryCreateInputSchema.safeParse({ minutesInt: 30, deliverableId: artifactId }).success).toBe(true);
  });
});
