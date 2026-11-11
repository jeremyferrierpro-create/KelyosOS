/**
 * Feature 024 (P059) — tests de l'enveloppe vocale, avec un faux `window`.
 *
 * Ce que ces tests pincent (spec 024, FR-011..FR-016) :
 *   - la reconnaissance écoute en français (`fr-FR`), plus en anglais codé en dur ;
 *   - une voix française est préférée, et son absence est DÉCLARÉE (`french: false`) ;
 *   - une troncature de synthèse est ANNONCÉE avec ses deux nombres ;
 *   - un échec de synthèse n'emprunte JAMAIS le chemin du succès ;
 *   - une annulation n'est pas une lecture terminée ;
 *   - chaque erreur de reconnaissance porte un code, un message français et un caractère fatal.
 *
 * Ce que ces tests ne peuvent PAS prouver, et ne prétendent pas : l'audio réel d'un haut-parleur
 * ou d'un microphone. C'est écrit dans la spec § 8 comme NON EXÉCUTÉ.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  SIMULATION_LABEL,
  VOICE_LANGUAGE,
  VOICE_MAX_SPEECH_CHARS,
  describeSpeechVoice,
  listen,
  recognitionFailure,
  recognitionSupported,
  resetVoiceCache,
  speak,
  speechSupported,
  stopSpeaking,
  withEngineLabel,
  type RecognitionFailure,
} from "./voice";

class FakeUtterance {
  text: string;
  lang = "";
  voice: unknown = null;
  rate = 1;
  pitch = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

interface FakeRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  /** `listen` les assigne TOUJOURS : les déclarer non nuls rend l'appel direct sûr. */
  onresult: (event: unknown) => void;
  onerror: (event: unknown) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
}

let spoken: FakeUtterance[] = [];
let cancelled = 0;
let voices: { name: string; lang: string }[] = [];
let lastRecognition: FakeRecognitionInstance | null = null;
let startShouldThrow: string | null = null;

/** Retient l'instance construite (passer `this` en argument n'est pas un alias). */
function recordRecognition(instance: FakeRecognitionInstance) {
  lastRecognition = instance;
}

function installWindow(options: { synthesis?: boolean; recognition?: boolean } = {}) {
  const synth = {
    speak: (utterance: FakeUtterance) => {
      spoken.push(utterance);
    },
    cancel: () => {
      cancelled += 1;
    },
    getVoices: () => voices,
    onvoiceschanged: null as null | (() => void),
  };

  class FakeRecognition implements FakeRecognitionInstance {
    lang = "";
    continuous = true;
    interimResults = false;
    maxAlternatives = 1;
    onresult: (event: unknown) => void = () => undefined;
    onerror: (event: unknown) => void = () => undefined;
    onend = () => undefined;
    start() {
      if (startShouldThrow) throw new Error(startShouldThrow);
    }
    stop() {
      /* no-op */
    }
  }

  const fakeWindow: Record<string, unknown> = {};
  if (options.synthesis !== false) fakeWindow.speechSynthesis = synth;
  (globalThis as unknown as { window: unknown }).window = fakeWindow;
  (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
    FakeUtterance;
  lastRecognition = null;
  if (options.recognition !== false) {
    // Le constructeur est capturé par `listen` : on garde une trace de l'instance créée.
    // Il n'est installé QUE si la reconnaissance est demandée, sinon le faux navigateur
    // mentirait sur ses capacités et le test d'indisponibilité ne prouverait rien.
    fakeWindow.webkitSpeechRecognition = class extends FakeRecognition {
      constructor() {
        super();
        recordRecognition(this);
      }
    };
  }
}

beforeEach(() => {
  spoken = [];
  cancelled = 0;
  voices = [{ name: "Samantha", lang: "en-US" }];
  lastRecognition = null;
  startShouldThrow = null;
  resetVoiceCache();
});

/**
 * Récupère l'instance de reconnaissance créée par `listen`. Un `?.` masquerait
 * l'absence de l'instance : si `listen` n'a rien construit, le test doit ÉCHOUER ici,
 * pas passer en silence.
 */
function requireRecognition(): FakeRecognitionInstance {
  if (!lastRecognition) throw new Error("Aucune instance de reconnaissance créée par listen().");
  return lastRecognition;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as unknown as { window?: unknown }).window;
  delete (globalThis as unknown as { SpeechSynthesisUtterance?: unknown })
    .SpeechSynthesisUtterance;
});

describe("support et langue", () => {
  it("la langue est fr-FR, pas une chaîne semée dans le fichier", () => {
    expect(VOICE_LANGUAGE).toBe("fr-FR");
  });

  it("sans `window`, aucune capacité n'est revendiquée", () => {
    expect(speechSupported()).toBe(false);
    expect(recognitionSupported()).toBe(false);
  });

  it("avec un faux `window`, les deux capacités sont reconnues", () => {
    installWindow();
    expect(speechSupported()).toBe(true);
    expect(recognitionSupported()).toBe(true);
  });
});

describe("describeSpeechVoice — la vérité sur la voix (D5)", () => {
  it("préfère une voix française quand le navigateur en a une", () => {
    voices = [
      { name: "Samantha", lang: "en-US" },
      { name: "Microsoft Hortense", lang: "fr-FR" },
    ];
    installWindow();
    const report = describeSpeechVoice();
    expect(report).toMatchObject({ name: "Microsoft Hortense", lang: "fr-FR", french: true });
  });

  it("déclare une voix non française au lieu de la faire passer pour du français", () => {
    voices = [{ name: "Samantha", lang: "en-US" }];
    installWindow();
    const report = describeSpeechVoice();
    expect(report).toMatchObject({ name: "Samantha", french: false });
  });

  it("sans voix disponible, elle ne prétend rien", () => {
    voices = [];
    installWindow();
    expect(describeSpeechVoice()).toBeNull();
  });
});

describe("speak — langue, troncature, issues distinctes", () => {
  it("parle en fr-FR et transmet le texte", () => {
    installWindow();
    speak("Bonjour", {});
    expect(spoken).toHaveLength(1);
    expect(spoken[0].lang).toBe("fr-FR");
    expect(spoken[0].text).toBe("Bonjour");
  });

  it("annonce la troncature avec ses deux nombres, et ne lit que la borne", () => {
    installWindow();
    const onTruncate = vi.fn();
    const long = "a".repeat(VOICE_MAX_SPEECH_CHARS + 40);
    speak(long, { onTruncate });
    expect(spoken[0].text.length).toBe(VOICE_MAX_SPEECH_CHARS);
    expect(onTruncate).toHaveBeenCalledWith({ spoken: VOICE_MAX_SPEECH_CHARS, total: long.length });
  });

  it("ne signale aucune troncature quand le texte tient", () => {
    installWindow();
    const onTruncate = vi.fn();
    speak("court", { onTruncate });
    expect(onTruncate).not.toHaveBeenCalled();
  });

  it("un échec de synthèse n'appelle PAS la fin — deux chemins distincts", () => {
    installWindow();
    const onEnd = vi.fn();
    const onError = vi.fn();
    speak("Bonjour", { onEnd, onError });
    spoken[0].onerror?.({ error: "synthesis-failed" });
    expect(onEnd).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatchObject({ code: "synthesis" });
    expect(String((onError.mock.calls[0][0] as { message: string }).message)).toContain("échoué");
  });

  it("une annulation n'est pas une lecture terminée", () => {
    installWindow();
    const onEnd = vi.fn();
    speak("Bonjour", { onEnd });
    stopSpeaking();
    expect(cancelled).toBeGreaterThan(0);
    spoken[0].onend?.();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("une lecture qui va au bout appelle bien la fin", () => {
    installWindow();
    const onEnd = vi.fn();
    const onStart = vi.fn();
    speak("Bonjour", { onStart, onEnd });
    spoken[0].onstart?.();
    spoken[0].onend?.();
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("sans synthèse disponible, l'échec est DIT en français", () => {
    installWindow({ synthesis: false });
    const onError = vi.fn();
    speak("Bonjour", { onError });
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "unsupported" }),
    );
    expect(String(onError.mock.calls[0][0].message)).toContain("synthèse vocale");
  });

  it("un texte vide se termine sans rien prononcer", () => {
    installWindow();
    const onEnd = vi.fn();
    speak("   ", { onEnd });
    expect(spoken).toHaveLength(0);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});

describe("withEngineLabel — une simulation est dite (FR-020)", () => {
  it("étiquette une réponse simulée, à l'oral comme à l'écran", () => {
    expect(withEngineLabel("Bonjour", "sim")).toContain(SIMULATION_LABEL);
  });

  it("ne touche pas une réponse réelle ou locale", () => {
    expect(withEngineLabel("Bonjour", "real")).toBe("Bonjour");
    expect(withEngineLabel("Bonjour", "local")).toBe("Bonjour");
    expect(withEngineLabel("Bonjour", undefined)).toBe("Bonjour");
  });
});

describe("recognitionFailure — traduction des motifs (D7)", () => {
  it.each([
    ["not-allowed", "not-allowed", true],
    ["service-not-allowed", "not-allowed", true],
    ["audio-capture", "audio-capture", true],
    ["no-speech", "no-speech", false],
    ["network", "network", true],
    ["language-not-supported", "language-not-supported", true],
    ["aborted", "aborted", false],
    [null, "unknown", false],
  ])("« %s » → %s (fatal=%s)", (code, expectedCode, fatal) => {
    const failure = recognitionFailure(code as string | null);
    expect(failure.code).toBe(expectedCode);
    expect(failure.fatal).toBe(fatal);
    expect(failure.message.length).toBeGreaterThan(10);
  });

  it("chaque motif a un message FRANÇAIS distinct", () => {
    const codes = ["not-allowed", "audio-capture", "no-speech", "network", "language-not-supported"];
    const messages = codes.map((c) => recognitionFailure(c).message);
    expect(new Set(messages).size).toBe(codes.length);
    for (const message of messages) {
      expect(message).toMatch(/micro|entendu|reconnaissance|français/i);
    }
  });
});

describe("listen — fr-FR et erreurs rendues", () => {
  it("configure la reconnaissance en français, non continue, avec résultats intermédiaires", () => {
    installWindow();
    listen({ onResult: () => undefined });
    expect(lastRecognition?.lang).toBe("fr-FR");
    expect(lastRecognition?.continuous).toBe(false);
    expect(lastRecognition?.interimResults).toBe(true);
  });

  it("transmet un résultat final et un résultat intermédiaire différemment", () => {
    installWindow();
    const onResult = vi.fn();
    listen({ onResult });
    const rec = requireRecognition();
    rec.onresult({
      resultIndex: 0,
      results: [Object.assign([{ transcript: "crée une mission" }], { isFinal: false })],
    });
    expect(onResult).toHaveBeenLastCalledWith("crée une mission", false);
    rec.onresult({
      resultIndex: 0,
      results: [Object.assign([{ transcript: "crée une mission pour X" }], { isFinal: true })],
    });
    expect(onResult).toHaveBeenLastCalledWith("crée une mission pour X", true);
  });

  it("un micro refusé est rendu en français, fatal, avec son code", () => {
    installWindow();
    const onError = vi.fn<(failure: RecognitionFailure) => void>();
    listen({ onResult: () => undefined, onError });
    requireRecognition().onerror({ error: "not-allowed" });
    expect(onError).toHaveBeenCalledTimes(1);
    const failure = onError.mock.calls[0][0];
    expect(failure.code).toBe("not-allowed");
    expect(failure.fatal).toBe(true);
    expect(failure.message).toContain("refusé le micro");
  });

  it("un silence n'est PAS fatal — il n'interdit pas de réessayer", () => {
    installWindow();
    const onError = vi.fn<(failure: RecognitionFailure) => void>();
    listen({ onResult: () => undefined, onError });
    requireRecognition().onerror({ error: "no-speech" });
    expect(onError.mock.calls[0][0].fatal).toBe(false);
  });

  it("un `start()` qui lève est rapporté, plus avalé", () => {
    installWindow();
    startShouldThrow = "micro occupé";
    const onError = vi.fn<(failure: RecognitionFailure) => void>();
    const listener = listen({ onResult: () => undefined, onError });
    expect(listener).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].code).toBe("start-failed");
    expect(onError.mock.calls[0][0].message).toContain("micro occupé");
  });

  it("sans reconnaissance disponible, l'indisponibilité est dite en français", () => {
    installWindow({ recognition: false });
    const onError = vi.fn<(failure: RecognitionFailure) => void>();
    const listener = listen({ onResult: () => undefined, onError });
    expect(listener).toBeNull();
    expect(onError.mock.calls[0][0]).toMatchObject({ code: "unsupported", fatal: true });
  });

  it("une écoute sans AUCUN événement est déclarée morte après la borne — fatale, en français", () => {
    vi.useFakeTimers();
    try {
      installWindow();
      const onError = vi.fn<(failure: RecognitionFailure) => void>();
      listen({ onResult: () => undefined, onError });
      requireRecognition(); // start() ne lève pas, mais ne produit jamais d'événement
      vi.advanceTimersByTime(12_000);
      expect(onError).toHaveBeenCalledTimes(1);
      const failure = onError.mock.calls[0][0];
      expect(failure).toMatchObject({ code: "timeout", fatal: true });
      expect(failure.message).toContain("Aucun son détecté");
    } finally {
      vi.useRealTimers();
    }
  });

  it("un résultat recule l'échéance : le timeout ne frappe pas une écoute qui parle", () => {
    vi.useFakeTimers();
    try {
      installWindow();
      const onError = vi.fn<(failure: RecognitionFailure) => void>();
      const onResult = vi.fn();
      listen({ onResult, onError });
      const rec = requireRecognition();
      vi.advanceTimersByTime(11_000);
      rec.onresult({
        resultIndex: 0,
        results: [Object.assign([{ transcript: "bonjour" }], { isFinal: false })],
      });
      vi.advanceTimersByTime(11_000);
      expect(onError).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1_000);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0].code).toBe("timeout");
    } finally {
      vi.useRealTimers();
    }
  });

  it("une erreur désarme le timeout, puis `end` clôt la session une seule fois", () => {
    vi.useFakeTimers();
    try {
      installWindow();
      const onError = vi.fn<(failure: RecognitionFailure) => void>();
      const onEnd = vi.fn();
      listen({ onResult: () => undefined, onError, onEnd });
      const rec = requireRecognition();
      rec.onerror({ error: "not-allowed" });
      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0].code).toBe("not-allowed");
      vi.advanceTimersByTime(20_000);
      expect(onError).toHaveBeenCalledTimes(1); // le timeout ne parle plus
      rec.onend();
      expect(onEnd).toHaveBeenCalledTimes(1);
      rec.onend();
      expect(onEnd).toHaveBeenCalledTimes(1); // une seule issue matérialisée
    } finally {
      vi.useRealTimers();
    }
  });
});
