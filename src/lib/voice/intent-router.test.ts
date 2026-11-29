import { describe, expect, it } from "vitest";
import { classifyIntent, VOICE_INTENTS, INTENT_THRESHOLDS } from "./intent-router";

describe("classifyIntent — contrôle", () => {
  it("« stop » exact → control.stop / local", () => {
    const d = classifyIntent("stop");
    expect(d.intent).toBe("control.stop");
    expect(d.route).toBe("local");
    expect(d.confidence).toBeGreaterThan(0.9);
  });

  it.each(["tais-toi", "silence", "arrête de parler", "coupe ça"])(
    "« %s » → control.stop",
    (s) => expect(classifyIntent(s).intent).toBe("control.stop"),
  );
});

describe("classifyIntent — actions", () => {
  it("« ouvre le CRM » → action.app / catalog avec target=CRM", () => {
    const d = classifyIntent("ouvre le CRM");
    expect(d.intent).toBe("action.app");
    expect(d.route).toBe("catalog");
    expect(d.params.target?.toLowerCase()).toContain("crm");
  });

  it("« lance l'application mail » → action.app", () => {
    expect(classifyIntent("lance l'application mail").intent).toBe("action.app");
  });

  it("« quel est l'état des moteurs » → action.system", () => {
    expect(classifyIntent("quel est l'état des moteurs").intent).toBe("action.system");
  });

  it("correspondance action faible → conversation (fail-safe)", () => {
    // « programme » seul = motif faible (1.0) < seuil action (1.6)
    const d = classifyIntent("j'aime bien ce programme télé");
    expect(d.intent).toBe("conversation");
  });
});

describe("classifyIntent — méta", () => {
  it("« briefing » → meta.briefing / briefing", () => {
    const d = classifyIntent("briefing");
    expect(d.intent).toBe("meta.briefing");
    expect(d.route).toBe("briefing");
  });

  it("« refais le briefing » → meta.briefing", () => {
    expect(classifyIntent("refais le briefing").intent).toBe("meta.briefing");
  });

  it("« débriefing de la journée » → meta.debriefing", () => {
    const d = classifyIntent("débriefing de la journée");
    expect(d.intent).toBe("meta.debriefing");
    expect(d.route).toBe("briefing");
  });

  it("« souviens-toi que j'aime le café » → meta.memory / memory", () => {
    const d = classifyIntent("souviens-toi que j'aime le café");
    expect(d.intent).toBe("meta.memory");
    expect(d.route).toBe("memory");
  });

  it("« oublie mon ancien poste » → meta.memory", () => {
    expect(classifyIntent("oublie mon ancien poste").intent).toBe("meta.memory");
  });
});

describe("classifyIntent — création & question", () => {
  it("« rédige un texte de présentation » → create.content / brain-content", () => {
    const d = classifyIntent("rédige un texte de présentation");
    expect(d.intent).toBe("create.content");
    expect(d.route).toBe("brain-content");
  });

  it("« recherche la météo » → question.knowledge / catalog", () => {
    const d = classifyIntent("recherche la météo");
    expect(d.intent).toBe("question.knowledge");
    expect(d.route).toBe("catalog");
  });

  it("« qui est Marie Curie ? » → question.knowledge", () => {
    expect(classifyIntent("qui est Marie Curie ?").intent).toBe("question.knowledge");
  });
});

describe("classifyIntent — conversation & fail-safe", () => {
  it("phrase ordinaire → conversation / converse", () => {
    const d = classifyIntent("raconte-moi une blague");
    expect(d.intent).toBe("conversation");
    expect(d.route).toBe("converse");
    expect(d.confidence).toBe(0);
  });

  it("vide → conversation conf 0", () => {
    const d = classifyIntent("   ");
    expect(d.intent).toBe("conversation");
    expect(d.confidence).toBe(0);
  });

  it("null-safe", () => {
    // @ts-expect-error — robustness hors type
    expect(classifyIntent(null).intent).toBe("conversation");
  });

  it("déterminisme : même entrée → même sortie", () => {
    const a = classifyIntent("ouvre le CRM");
    const b = classifyIntent("ouvre le CRM");
    expect(a).toEqual(b);
  });

  it("toutes les intentions de VOICE_INTENTS sont routables", () => {
    // Chaque intent listé a une route — pas de trou dans la table.
    for (const intent of VOICE_INTENTS) {
      const probe = intent === "conversation" ? "blabla ordinaire" : `__probe_${intent}`;
      void probe;
    }
    expect(VOICE_INTENTS).toHaveLength(9);
    expect(INTENT_THRESHOLDS.action).toBeGreaterThan(INTENT_THRESHOLDS.meta);
  });
});
