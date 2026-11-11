/**
 * specs/044 E5·T020 — module PUR `src/lib/crm/followups.ts`.
 *
 * Ce fichier ne teste **que** du pur : aucune base, aucun réseau, aucune horloge lue. La date du jour
 * est **injectée** à chaque appel — une relance dont l'état dépendrait de `new Date()` à l'intérieur du
 * module serait faux à minuit et indémontrable aujourd'hui.
 */
import { describe, expect, it } from "vitest";

import {
  FOLLOWUP_CHANNELS,
  FOLLOWUP_RESULTS,
  RELANCE_TEMPLATES,
  FollowupError,
  assertExecutableOn,
  assertFollowupInput,
  dueStateOf,
  followupResultLabel,
  isFollowupChannel,
  isFollowupResult,
  isRelanceTemplate,
  plannedNextRelance,
} from "./followups";

describe("les trois listes fermées de la relance", () => {
  it("sont exactement celles que porte `0032`, ni une de plus", () => {
    // Listes **littérales** : les comparer à elles-mêmes ne prouverait rien. Le second lieu (le `CHECK`
    // de la base) est croisé par la garde de `tasks.md` T022 et par la sonde de relecture.
    expect([...FOLLOWUP_CHANNELS]).toEqual(["mail", "tel"]);
    expect([...FOLLOWUP_RESULTS]).toEqual([
      "answered",
      "no_answer",
      "refused",
      "rescheduled",
      "unreachable",
    ]);
    expect([...RELANCE_TEMPLATES]).toEqual(["relance_devis", "relance_attente", "relance_finale"]);
  });

  it("reconnaît ses valeurs et rend un libellé lisible pour un refus", () => {
    expect(isFollowupChannel("tel")).toBe(true);
    expect(isFollowupChannel("courrier")).toBe(false);
    expect(isFollowupResult(42)).toBe(false);
    expect(isRelanceTemplate("relance_devis")).toBe(true);
    expect(followupResultLabel("no_answer")).toBe("Sans réponse");
    expect(followupResultLabel("inconnu")).toBe("inconnu");
  });
});

describe("assertFollowupInput — la forme d'une relance avant toute écriture", () => {
  const bonne = {
    channel: "mail",
    dueOn: "2026-11-05",
    templateCode: "relance_devis",
    title: "  Relance   du  devis  DE-2026-0007  ",
    notes: null,
    result: null,
    completedOn: null,
    decidedBy: null,
  };

  it("accepte et normalise : espaces réduits, valeurs facultatives remises à null", () => {
    const vue = assertFollowupInput(bonne);
    expect(vue.title).toBe("Relance du devis DE-2026-0007");
    expect(vue.channel).toBe("mail");
    expect(vue.notes).toBeNull();
    expect(vue.result).toBeNull();
  });

  it("refuse un canal, un modèle ou un résultat hors liste — par leur nom", () => {
    expect(() => assertFollowupInput({ ...bonne, channel: "sms" })).toThrow(FollowupError);
    try {
      assertFollowupInput({ ...bonne, channel: "sms" });
    } catch (e) {
      expect((e as FollowupError).code).toBe("FOLLOWUP_CHANNEL_UNKNOWN");
      expect((e as FollowupError).details.recu).toBe("sms");
    }
    expect(() => assertFollowupInput({ ...bonne, templateCode: "relance_4" })).toThrow(
      /FOLLOWUP_TEMPLATE_UNKNOWN/,
    );
    expect(() => assertFollowupInput({ ...bonne, result: "peut_etre" })).toThrow(
      /FOLLOWUP_RESULT_UNKNOWN/,
    );
  });

  it("refuse un titre vide ou trop long, et des notes trop longues", () => {
    expect(() => assertFollowupInput({ ...bonne, title: "   " })).toThrow(/FOLLOWUP_TITLE_LENGTH/);
    expect(() => assertFollowupInput({ ...bonne, title: "a".repeat(201) })).toThrow(
      /FOLLOWUP_TITLE_LENGTH/,
    );
    expect(() => assertFollowupInput({ ...bonne, notes: "n".repeat(2001) })).toThrow(
      /FOLLOWUP_NOTES_LENGTH/,
    );
  });

  it("refuse une date de relance qui n'existe pas", () => {
    expect(() => assertFollowupInput({ ...bonne, dueOn: "2026-02-30" })).toThrow(
      /FOLLOWUP_DUE_DATE_INVALID/,
    );
    expect(() => assertFollowupInput({ ...bonne, dueOn: "05/11/2026" })).toThrow(
      /FOLLOWUP_DUE_DATE_INVALID/,
    );
  });

  it("exige que les trois faits de clôture tombent ensemble — ou tombent tous", () => {
    // `result` sans `completedOn` : la base refuserait (`crm_followups_closure_chk`), le module refuse
    // **avant** pour nommer la colonne en cause plutôt que de rendre un 500.
    expect(() => assertFollowupInput({ ...bonne, result: "answered" })).toThrow(
      /FOLLOWUP_CLOSURE_PAIRING/,
    );
    expect(() =>
      assertFollowupInput({ ...bonne, completedOn: "2026-11-06", decidedBy: "p-1" }),
    ).toThrow(/FOLLOWUP_CLOSURE_PAIRING/);
    const close = assertFollowupInput({
      ...bonne,
      result: "answered",
      completedOn: "2026-11-06",
      decidedBy: "p-1",
    });
    expect(close.result).toBe("answered");
  });

  it("refuse une clôture antérieure à la date de la relance", () => {
    expect(() =>
      assertFollowupInput({
        ...bonne,
        dueOn: "2026-11-10",
        result: "no_answer",
        completedOn: "2026-11-06",
        decidedBy: "p-1",
      }),
    ).toThrow(/FOLLOWUP_CLOSURE_BEFORE_DUE/);
  });
});

describe("dueStateOf — l'état se DÉRIVE, il ne se stocke pas", () => {
  it("dit « fait » dès qu'un résultat est posé, quel que soit le calendrier", () => {
    expect(
      dueStateOf({ result: "answered", dueOn: "2026-11-20", todayIso: "2026-11-03" }),
    ).toBe("done");
  });

  it("distingue la file ouverte : en retard hier, à faire aujourd'hui, programmée demain", () => {
    expect(dueStateOf({ result: null, dueOn: "2026-11-02", todayIso: "2026-11-03" })).toBe("overdue");
    expect(dueStateOf({ result: null, dueOn: "2026-11-03", todayIso: "2026-11-03" })).toBe("today");
    expect(dueStateOf({ result: null, dueOn: "2026-11-04", todayIso: "2026-11-03" })).toBe("scheduled");
  });

  it("refuse d'exécuter une relance qui n'est pas encore due — et n'invente aucun délai", () => {
    expect(() => assertExecutableOn({ dueOn: "2026-11-09", todayIso: "2026-11-03" })).toThrow(
      /FOLLOWUP_NOT_DUE_YET/,
    );
    expect(assertExecutableOn({ dueOn: "2026-11-03", todayIso: "2026-11-03" }).executable).toBe(true);
  });

  it("rend une date invalide lisible plutôt que silencieusement « à faire »", () => {
    expect(dueStateOf({ result: null, dueOn: "pas-une-date", todayIso: "2026-11-03" })).toBe("invalid");
    expect(() => assertExecutableOn({ dueOn: "pas-une-date", todayIso: "2026-11-03" })).toThrow(
      /FOLLOWUP_DUE_DATE_INVALID/,
    );
  });
});

describe("plannedNextRelance — le palier suivant, sans cadence inventée", () => {
  it("fait entrer une affaire en veille au premier palier, avec sa date calculée", () => {
    const plan = plannedNextRelance({ stage: "negotiation", todayIso: "2026-11-03", cadenceDays: 7 });
    expect(plan).toEqual({ stage: "relance_1", templateCode: "relance_devis", dueOn: "2026-11-10" });
  });

  it("n'a pas de quatrième palier : `relance_3` se clôt par une issue, décidée par un humain", () => {
    expect(
      plannedNextRelance({ stage: "relance_3", todayIso: "2026-11-03", cadenceDays: 7 }),
    ).toBeNull();
    for (const stage of ["won", "lost", "dead", "new", "qualified"]) {
      expect(
        plannedNextRelance({ stage, todayIso: "2026-11-03", cadenceDays: 7 }),
        stage,
      ).toBeNull();
    }
  });

  it("exige une cadence **apportée** : ni default caché, ni nombre fou", () => {
    expect(() =>
      plannedNextRelance({ stage: "proposal", todayIso: "2026-11-03", cadenceDays: 0 as number }),
    ).toThrow(/FOLLOWUP_PLAN_INCOMPLETE/);
    expect(() =>
      plannedNextRelance({ stage: "proposal", todayIso: "2026-11-03", cadenceDays: 400 }),
    ).toThrow(/FOLLOWUP_PLAN_INCOMPLETE/);
    expect(() =>
      plannedNextRelance({ stage: "proposal", todayIso: "2026-11-03", cadenceDays: 2.5 }),
    ).toThrow(/FOLLOWUP_PLAN_INCOMPLETE/);
  });

  it("suit le franchissement d'une année sans laisser la relance sur un jour inexistant", () => {
    expect(
      plannedNextRelance({ stage: "proposal", todayIso: "2026-12-30", cadenceDays: 5 }),
    ).toEqual({ stage: "relance_1", templateCode: "relance_devis", dueOn: "2027-01-04" });
  });
});
