import { describe, expect, it } from "vitest";
import { drainSentences } from "./sentences";
import { DEFAULT_VOICE_ID, VOICE_LIBRARY, resolveVoiceId, voiceById } from "./voices";

describe("drainSentences — découpage streaming pour TTS", () => {
  it("sépare les phrases complètes et garde le reste en tampon", () => {
    const { sentences, rest } = drainSentences("Bonjour. Comment ça va ? Je vais bien");
    expect(sentences).toEqual(["Bonjour.", "Comment ça va ?"]);
    expect(rest).toBe(" Je vais bien");
  });

  it("ne coupe pas sur un point sans espace (« 3.5 », « etc. »)", () => {
    const { sentences, rest } = drainSentences("Il est 3.5 km. etc.");
    expect(sentences).toEqual(["Il est 3.5 km."]);
    expect(rest).toBe(" etc.");
  });

  it("gère les points de suspension et les guillemets fermants", () => {
    const { sentences } = drainSentences("Vraiment… » Oui. Suite");
    expect(sentences[0]).toContain("Vraiment");
  });

  it("traite les sauts de ligne comme frontières dures", () => {
    const { sentences, rest } = drainSentences("Ligne un\nLigne deux sans fin");
    expect(sentences).toEqual(["Ligne un"]);
    expect(rest).toBe("Ligne deux sans fin");
  });

  it("rejette une phrase terminale sans ponctuation en `rest` (flush final)", () => {
    const { sentences, rest } = drainSentences("Phrase complète. Queue sans point");
    expect(sentences).toEqual(["Phrase complète."]);
    expect(rest.trim()).toBe("Queue sans point");
  });

  it("est réutilisable (regex globale réinitialisée entre appels)", () => {
    const a = drainSentences("Un. Deux. ");
    const b = drainSentences("Trois. ");
    expect(a.sentences).toEqual(["Un.", "Deux."]);
    expect(b.sentences).toEqual(["Trois."]);
  });
});

describe("bibliothèque de voix — catalogue fermé", () => {
  it("contient la voix par défaut « kelyos »", () => {
    expect(DEFAULT_VOICE_ID).toBe("kelyos");
    const kelyos = voiceById("kelyos");
    expect(kelyos?.isDefault).toBe(true);
    expect(kelyos?.sampleText.length).toBeGreaterThan(10);
  });

  it("ids uniques, toutes les voix sont piper/fr-FR avec un modèle", () => {
    const ids = VOICE_LIBRARY.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const v of VOICE_LIBRARY) {
      expect(v.engine).toBe("piper");
      expect(v.lang).toBe("fr-FR");
      expect(v.model.length).toBeGreaterThan(0);
      expect(v.sampleText.length).toBeGreaterThan(0);
    }
  });

  it("resolveVoiceId : valide → id, inconnu/vide → défaut honnête", () => {
    expect(resolveVoiceId("tom")).toBe("tom");
    expect(resolveVoiceId("voix-inexistante")).toBe(DEFAULT_VOICE_ID);
    expect(resolveVoiceId(null)).toBe(DEFAULT_VOICE_ID);
    expect(resolveVoiceId("")).toBe(DEFAULT_VOICE_ID);
  });
});
