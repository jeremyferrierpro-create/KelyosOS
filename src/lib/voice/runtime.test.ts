/**
 * Geste C de l'audit des moteurs du 08/11/2026 — **`#10` : état d'écoute réel et barge-in**.
 *
 * Chaque cas est un **refus** ou une **vérité mesurée** : une transition qui n'a pas de sens est refusée avec son
 * motif, un état « écoute » sans moteur de reconnaissance le **dit**, et une interruption de synthèse est
 * rapportée (caractères non lus, origine) au lieu de ressembler à une fin normale.
 */
import { describe, expect, it, vi } from "vitest";

import {
  VOICE_STATES,
  createVoiceRuntime,
  isBargeIn,
  type VoiceCapabilities,
} from "./runtime";

const COMPLET: VoiceCapabilities = { speech: true, recognition: true, local: false };
const SANS_SYNTHESE: VoiceCapabilities = { speech: false, recognition: true, local: false };
const SANS_RECONNAISSANCE: VoiceCapabilities = { speech: true, recognition: false, local: false };
const LOCAL: VoiceCapabilities = { speech: true, recognition: true, local: true };

describe("geste C — la machine à états de la voix est fermée", () => {
  it("déclare quatre états, et rien d'autre", () => {
    expect(VOICE_STATES).toEqual(["idle", "listening", "thinking", "speaking"]);
  });

  it("part de `idle` et accepte les transitions de sens", () => {
    const v = createVoiceRuntime(COMPLET);
    expect(v.state).toBe("idle");
    expect(v.transition("listening")).toEqual({ ok: true, state: "listening" });
    expect(v.transition("thinking").ok).toBe(true);
    expect(v.transition("speaking").ok).toBe(true);
    expect(v.transition("idle").ok).toBe(true);
  });

  it("REFUSE une transition qui n'a pas de sens, et nomme les autorisées", () => {
    const v = createVoiceRuntime(COMPLET);
    v.transition("listening");
    // Depuis `listening`, on ne « parle » pas : il faut d'abord penser.
    const refus = v.transition("speaking");
    expect(refus.ok).toBe(false);
    if (refus.ok) return;
    expect(refus.reason).toContain("listening → speaking");
    expect(refus.reason).toContain("thinking");
    expect(v.state).toBe("listening");
  });

  it("REFUSE un état inconnu sans rien changer", () => {
    const v = createVoiceRuntime(COMPLET);
    const refus = v.transition("sleeping" as never);
    expect(refus.ok).toBe(false);
    expect(v.state).toBe("idle");
  });

  it("une transition vers l'état courant est un succès neutre", () => {
    const v = createVoiceRuntime(COMPLET);
    expect(v.transition("idle")).toEqual({ ok: true, state: "idle" });
  });
});

describe("geste C — barge-in : interrompre la synthèse, et le DIRE", () => {
  it("une lecture en cours, interrompue par la voix, rapporte les caractères non lus", () => {
    const cancel = vi.fn();
    const v = createVoiceRuntime(COMPLET, cancel);
    v.startSpeaking("Bonjour, voici une réponse assez longue à lire.");
    expect(v.state).toBe("speaking");
    const rapport = v.interrupt(true);
    expect(rapport.byVoice).toBe(true);
    expect(rapport.cutChars).toBe("Bonjour, voici une réponse assez longue à lire.".length);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(v.state).toBe("idle");
    expect(v.lastBargeIn()).toEqual(rapport);
  });

  it("une interruption sans lecture en cours ne rapporte rien et n'appelle PAS `cancel`", () => {
    const cancel = vi.fn();
    const v = createVoiceRuntime(COMPLET, cancel);
    const rapport = v.interrupt(true);
    expect(rapport).toEqual({ cutChars: 0, byVoice: true });
    expect(cancel).not.toHaveBeenCalled();
    expect(v.lastBargeIn()).toBeNull();
  });

  it("une fermeture (pas la voix) est rapportée comme telle", () => {
    const v = createVoiceRuntime(COMPLET);
    v.startSpeaking("texte");
    expect(v.interrupt(false).byVoice).toBe(false);
  });

  it("une NOUVELLE lecture interrompt la précédente (barge-in de sortie)", () => {
    const cancel = vi.fn();
    const v = createVoiceRuntime(COMPLET, cancel);
    v.startSpeaking("premier");
    v.startSpeaking("second");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(v.state).toBe("speaking");
  });

  it("`isBargeIn` est vrai SEULEMENT pendant la lecture", () => {
    expect(isBargeIn("speaking")).toBe(true);
    expect(isBargeIn("listening")).toBe(false);
    expect(isBargeIn("idle")).toBe(false);
  });

  it("parler SANS texte est refusé, et l'état ne bouge pas", () => {
    const v = createVoiceRuntime(COMPLET);
    const refus = v.startSpeaking("   ");
    expect(refus.ok).toBe(false);
    if (refus.ok) return;
    expect(refus.reason).toContain("texte vide");
    expect(v.state).toBe("idle");
  });
});

describe("geste C — l'état dit la VÉRITÉ sur ce que le poste sait faire", () => {
  it("sans synthèse, parler est refusé avec un motif nommé", () => {
    const v = createVoiceRuntime(SANS_SYNTHESE);
    const refus = v.startSpeaking("bonjour");
    expect(refus.ok).toBe(false);
    if (refus.ok) return;
    expect(refus.reason).toContain("synthèse indisponible");
  });

  it("sans reconnaissance, l'étiquette « écoute » devient « écoute indisponible »", () => {
    const v = createVoiceRuntime(SANS_RECONNAISSANCE);
    v.transition("listening");
    expect(v.statusLabel()).toContain("Écoute indisponible");
    expect(v.statusLabel()).toContain("reconnaissance");
  });

  it("sans synthèse, l'étiquette « lecture » devient « lecture indisponible »", () => {
    const v = createVoiceRuntime(SANS_SYNTHESE);
    v.transition("thinking");
    v.transition("speaking");
    expect(v.statusLabel()).toContain("Lecture indisponible");
    expect(v.statusLabel()).toContain("synthèse");
  });

  it("le moteur LOCAL absent est DIT dans chaque étiquette — jamais une voix « hors ligne » inventée", () => {
    const v = createVoiceRuntime(COMPLET);
    for (const s of VOICE_STATES) {
      v.transition(s);
      expect(v.statusLabel(), s).toContain("local indisponible");
    }
  });

  it("quand un moteur local existe, l'étiquette ne s'excuse plus", () => {
    const v = createVoiceRuntime(LOCAL);
    expect(v.statusLabel()).toBe("Prêt");
    v.transition("listening");
    expect(v.statusLabel()).toBe("Écoute…");
  });
});
