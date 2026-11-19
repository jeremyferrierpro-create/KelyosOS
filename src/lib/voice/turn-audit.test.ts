/**
 * Spec 060 / T024 — tests de l'assainissement des tours vocaux (FR-012).
 *
 * Prouvé ici :
 *   - `kind` sur liste fermée — toute autre valeur est REFUSÉE (null),
 *     jamais devinée ni tronquée en silence ;
 *   - `excerpt` borné à 160 car. — la transcription est journalisée,
 *     l'audio n'existe même pas comme concept du module ;
 *   - `latencyMs` négative/aberrante (> 1 h) → null, pas stockée comme fait ;
 *   - champs vides → null (pas de chaîne vide dans un journal d'audit) ;
 *   - `seq` entier ≥ 0 exigé.
 */
import { describe, it, expect } from "vitest";
import {
  sanitizeVoiceTurn,
  VOICE_TURN_EXCERPT_MAX,
  VOICE_TURN_KINDS,
  VOICE_TURN_LATENCY_MAX_MS,
} from "./turn-audit";

describe("sanitizeVoiceTurn — kind fermé", () => {
  it("accepte chaque kind déclaré", () => {
    for (const kind of VOICE_TURN_KINDS) {
      expect(sanitizeVoiceTurn({ kind })?.kind).toBe(kind);
    }
  });

  it("refuse un kind inconnu — null, jamais d'écriture", () => {
    expect(sanitizeVoiceTurn({ kind: "audio_blob" })).toBeNull();
    expect(sanitizeVoiceTurn({ kind: "" })).toBeNull();
    expect(sanitizeVoiceTurn({ kind: "TRANSCRIPTION" })).toBeNull();
  });
});

describe("sanitizeVoiceTurn — bornes", () => {
  it("excerpt long → clipé à 160 car. avec ellipse", () => {
    const r = sanitizeVoiceTurn({ kind: "utterance", excerpt: "x".repeat(500) });
    expect(r!.excerpt!.length).toBeLessThanOrEqual(VOICE_TURN_EXCERPT_MAX);
    expect(r!.excerpt!.endsWith("…")).toBe(true);
  });

  it("excerpt vide/blanc → null", () => {
    expect(sanitizeVoiceTurn({ kind: "tool_call", excerpt: "   " })!.excerpt).toBeNull();
    expect(sanitizeVoiceTurn({ kind: "tool_call" })!.excerpt).toBeNull();
  });

  it("latence négative ou aberrante → null ; valide → arrondie", () => {
    expect(sanitizeVoiceTurn({ kind: "utterance", latencyMs: -5 })!.latencyMs).toBeNull();
    expect(sanitizeVoiceTurn({ kind: "utterance", latencyMs: VOICE_TURN_LATENCY_MAX_MS + 1 })!.latencyMs).toBeNull();
    expect(sanitizeVoiceTurn({ kind: "utterance", latencyMs: 1234.7 })!.latencyMs).toBe(1235);
    expect(sanitizeVoiceTurn({ kind: "utterance", latencyMs: NaN })!.latencyMs).toBeNull();
  });

  it("seq : entier ≥ 0 exigé, sinon null", () => {
    expect(sanitizeVoiceTurn({ kind: "utterance", seq: 3 })!.seq).toBe(3);
    expect(sanitizeVoiceTurn({ kind: "utterance", seq: -1 })!.seq).toBeNull();
    expect(sanitizeVoiceTurn({ kind: "utterance", seq: 1.5 })!.seq).toBeNull();
  });

  it("intent/décision/champ bornés et blanchis", () => {
    const r = sanitizeVoiceTurn({
      kind: "tool_call",
      intent: "  memory.remember  ",
      decision: "governed",
      field: "value",
    });
    expect(r).toMatchObject({ intent: "memory.remember", decision: "governed", field: "value" });
  });
});
