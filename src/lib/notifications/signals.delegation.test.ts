/**
 * Feature 021 / P056 — T020 : l'INVARIANT DE RAPPEL (FR-003).
 *
 * La règle gouvernance est nette : le réveil ne réécrit pas l'arithmétique du retard, il RAPPELLE
 * les fonctions déjà prouvées en vif par les features 018 (`erp/schedule.ts`) et 019
 * (`production/progress.ts`). Deux preuves, parce qu'une seule laisserait un trou :
 *
 *  1. prouve le COMPORTEMENT : sur une matrice de dates, le nombre de jours rendu par le signal est
 *     ÉGALE à celui que la fonction rappelée calcule sur la même entrée. Si une formule locale
 *     dérivait d'un seul jour (un arrondi, un fuseau, un `+ 1` de comptage inclus), ce test tombe.
 *  2. prouve la SOURCE : le module ne contient aucune primitive de calcul de jours. Une égalité
 *     fortuite sur une matrice ne prouve pas l'absence de seconde implémentation — les deux
 *     pourraient dériver séparément plus tard. Le scan de texte ferme cette porte.
 *
 * Le scan de texte est lu depuis le module voisin par `import.meta.url` : si `signals.ts` changeait
 * de nom ou de dossier, le test échoue bruyamment — c'est le comportement souhaité, pas une fragilité.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { dueStateOf } from "@/lib/crm/followups";
import { daysBetween, isOverdue, overdueDays } from "@/lib/erp/schedule";
import { isDeliverableOverdue } from "@/lib/production/progress";
import { deriveSignals, type ErpDocInput } from "./signals";

const NOW = new Date("2026-06-15T12:00:00.000Z");

/**
 * Matrice choisie pour couvrir les coutures qui cassent d'habitude : mois différent, année
 * bissextile de part et d'autre, passage février/mars, échéance du jour, et une échéance
 * déjà lointaine. `addDaysIso`/`daysBetween` n'étant pas les mêmes chemins qu'un calcul par
 * `Date` local, un fuseau introduit ici se verrait tout de suite.
 */
const CASES: { todayIso: string; dueOn: string }[] = [
  { todayIso: "2026-03-01", dueOn: "2026-02-20" },
  { todayIso: "2026-03-01", dueOn: "2026-02-28" },
  { todayIso: "2026-03-01", dueOn: "2026-03-01" },
  { todayIso: "2026-03-01", dueOn: "2026-02-01" },
  { todayIso: "2028-03-01", dueOn: "2028-02-28" }, // année bissextile : 29 février intercalé
  { todayIso: "2026-01-01", dueOn: "2025-12-31" }, // changement d'année
  { todayIso: "2026-12-31", dueOn: "2026-07-01" },
];

function invoice(dueOn: string): ErpDocInput {
  return {
    id: "aaaaaaaa-0000-4000-8000-000000000001",
    kind: "invoice",
    number: "FA-2026-0007",
    status: "sent",
    dueOn,
    paidCents: 0,
    totalCents: 100_000,
    projectId: null,
  };
}

describe("invariant FR-003 — le nombre de jours vient de `erp/schedule.ts`", () => {
  it.each(CASES)("`daysOverdue` égale `overdueDays()` sur $dueOn → $todayIso", ({ todayIso, dueOn }) => {
    const scheduleInput = {
      kind: "invoice" as const,
      status: "sent",
      dueOn,
      paidCents: 0,
      totalCents: 100_000,
      todayIso,
    };
    const { signals } = deriveSignals({ todayIso, now: NOW, erpDocuments: [invoice(dueOn)] });

    // Ce que la fonction du domaine répond : le signal suit, y compris dans ses silences.
    // `isOverdue` dit non ne veut pas dire « rien à signaler » : une échéance du jour ou à venir
    // produit un `invoice_due_soon`. L'invariant porte sur le kind de RETARD et son chiffre.
    if (!isOverdue(scheduleInput)) {
      expect(signals.find((s) => s.kind === "invoice_overdue")).toBeUndefined();
      return;
    }
    const overdueSignal = signals.find((s) => s.kind === "invoice_overdue");
    expect(overdueSignal).toBeDefined();
    expect(overdueSignal!.daysOverdue).toBe(overdueDays(scheduleInput));
  });

  it("les jours À VENIR aussi viennent de `daysBetween()` (aucun comptage maison)", () => {
    const todayIso = "2026-03-01";
    for (const dueOn of ["2026-03-02", "2026-03-05", "2026-03-08"]) {
      const { signals } = deriveSignals({ todayIso, now: NOW, erpDocuments: [invoice(dueOn)] });
      expect(signals[0].kind).toBe("invoice_due_soon");
      expect(signals[0].daysRemaining).toBe(daysBetween(todayIso, dueOn));
    }
  });

  it("le retard d'un livrable se juge par `production/progress`, pas par une comparaison locale", () => {
    const todayIso = "2026-03-01";
    for (const state of ["todo", "in_progress", "review", "blocked", "done"]) {
      for (const dueOn of ["2026-02-10", todayIso, "2026-02-20"]) {
        const { signals } = deriveSignals({
          todayIso,
          now: NOW,
          // `blocked` est signalé par son état avant toute échéance : exclu de cette matrice.
          deliverables: [{ id: "dl", projectId: null, title: "t", state, dueOn: state === "blocked" ? null : dueOn }],
        });
        const overdueSignal = signals.find((s) => s.kind === "deliverable_overdue");
        const scheduleSaysOverdue = state !== "blocked" && isDeliverableOverdue({ state, dueOn, todayIso });
        expect(Boolean(overdueSignal)).toBe(scheduleSaysOverdue);
        if (overdueSignal) expect(overdueSignal.daysOverdue).toBe(daysBetween(dueOn, todayIso));
      }
    }
  });
});

describe("invariant FR-003 — aucune arithmétique de jours n'est réécrite dans `signals.ts`", () => {
  const raw = readFileSync(fileURLToPath(new URL("./signals.ts", import.meta.url)), "utf8");
  // Les commentaires sont ôtés avant le scan : ce qui est INTERDIT est une primitive dans le CODE,
  // et le module documente justement ce qu'il ne fait pas (« jamais `new Date()` ici »). Scanner
  // les commentaires ferait échouer le test sur une phrase qui dit exactement la vérité.
  const source = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

  it("le module importe bien les fonctions du domaine (le rappel existe, il n'est pas décoratif)", () => {
    expect(source).toMatch(/from "@\/lib\/erp\/schedule"/);
    expect(source).toMatch(/from "@\/lib\/production\/progress"/);
    expect(source).toMatch(/from "@\/lib\/crm\/followups"/);
    expect(source).toMatch(/overdueDays\s*\(/);
    expect(source).toMatch(/isDeliverableOverdue\(/);
    // Feature 044 : l'état d'une relance se relit chez son propriétaire, pas dans le réveil.
    expect(source).toMatch(/dueStateOf\(/);
  });

  it("aucune primitive de calcul temporel n'apparaît dans le module", () => {
    // `86_400_000` et `Date.UTC(` sont les deux signatures d'un comptage de jours écrit à la main ;
    // `setUTCDate`/`setDate` en sont la variante par mutation d'un objet Date.
    for (const forbidden of ["86_400_000", "Date.UTC(", "setUTCDate", "setDate(", "getFullYear(", "getMonth("]) {
      expect(source.includes(forbidden)).toBe(false);
    }
  });

  it("le module ne demande jamais l'heure au système (jour et horodatage sont injectés)", () => {
    // ADR-0001 : un module PUR qui appellerait `new Date()` cesserait d'être rejouable, et son
    // relevé changerait selon l'heure du test.
    expect(source).not.toMatch(/new Date\(/);
    expect(source).not.toMatch(/Date\.now\(/);
    expect(source).not.toMatch(/todayIsoUtc\(/);
  });
});

// --- Feature 044 (P068) T025 — le rappel vaut aussi pour les relances ----------

/**
 * La relance a DEUX propriétaires du jugement, et le réveil n'en est pas un :
 * `crm/followups.ts :: dueStateOf` rend `overdue` / `today` / `scheduled` pour l'écran, et
 * `erp/schedule.ts :: daysBetween` rend le nombre de jours. Si le signal écrivait sa propre
 * comparaison, l'écran pourrait dire « En retard » pendant que la notification dit « dans 1 jour »
 * — deux phrases du même fait, et plus personne ne sait laquelle est fausse.
 */
const PairesRelance: { todayIso: string; dueOn: string }[] = [
  { todayIso: "2026-03-01", dueOn: "2026-02-20" },
  { todayIso: "2026-03-01", dueOn: "2026-02-28" },
  { todayIso: "2026-03-01", dueOn: "2026-03-01" },
  { todayIso: "2026-03-01", dueOn: "2026-03-05" },
  { todayIso: "2028-03-01", dueOn: "2028-02-27" }, // année bissextile
  { todayIso: "2026-01-01", dueOn: "2025-12-30" }, // changement d'année
];

describe("invariant FR-003 (044) — l'état d'une relance vient de `crm/followups.ts`", () => {
  it.each(PairesRelance)("`dueStateOf` et le signal rendent la même lecture sur $dueOn → $todayIso", ({ todayIso, dueOn }) => {
    const ligne = { result: null, dueOn, todayIso };
    const etat = dueStateOf(ligne);
    const { signals } = deriveSignals({
      todayIso,
      now: NOW,
      horizonDays: 30,
      followups: [
        {
          id: "bbbbbbbb-0000-4000-8000-000000000002",
          dealId: "bbbbbbbb-0000-4000-8000-000000000001",
          projectId: null,
          title: "Relancer l'atelier",
          channel: "tel",
          dueOn,
          result: null,
        },
      ],
    });

    // `done` n'arrive pas ici (résultat `null` forcé) ; les trois autres états doivent se retrouver
    // dans le signal, et un `invalid` doit rester vide.
    if (etat === "invalid") {
      expect(signals).toEqual([]);
      return;
    }
    expect(signals).toHaveLength(1);
    expect(signals[0].kind).toBe("followup_due");
    if (etat === "overdue") {
      expect(signals[0].daysOverdue).toBe(daysBetween(dueOn, todayIso));
      expect(signals[0].daysRemaining).toBeNull();
    } else {
      expect(signals[0].daysRemaining).toBe(daysBetween(todayIso, dueOn));
      expect(signals[0].daysOverdue).toBeNull();
    }
  });

  it("une relance CLOSE ne signale rien : le réveil ne contredit pas `dueStateOf` = `done`", () => {
    const dueOn = "2026-02-20";
    expect(dueStateOf({ result: "answered", dueOn, todayIso: "2026-03-01" })).toBe("done");
    const { signals } = deriveSignals({
      todayIso: "2026-03-01",
      now: NOW,
      followups: [
        {
          id: "bbbbbbbb-0000-4000-8000-000000000002",
          dealId: "bbbbbbbb-0000-4000-8000-000000000001",
          projectId: null,
          title: "Relancer l'atelier",
          channel: "mail",
          dueOn,
          result: "answered",
        },
      ],
    });
    expect(signals).toEqual([]);
  });
});
