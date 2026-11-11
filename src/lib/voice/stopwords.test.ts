import { describe, it, expect } from "vitest";
import { isStopCommand, normalizeUtterance } from "./stopwords";

describe("stopwords — interruption vocale locale (specs/057 FR-004)", () => {
  it.each(["stop", "STOP", "tais-toi", "Tais toi", "silence", "chut", "arrête", "Attends", "coupe", "ferme-la"])(
    "reconnaît « %s » comme interruption",
    (t) => expect(isStopCommand(t)).toBe(true),
  );

  it.each(["crée un client pour le projet X", "ouvre le CRM", "stop le projet", "quel temps fait-il", ""])(
    "ne prend PAS « %s » pour une interruption",
    (t) => expect(isStopCommand(t)).toBe(false),
  );

  it("normalise accents et casse", () => {
    expect(normalizeUtterance("  Tais-Toi ! ")).toBe("tais-toi");
    expect(normalizeUtterance("ARRÊTE")).toBe("arrete");
  });
});
