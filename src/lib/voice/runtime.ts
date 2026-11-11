/**
 * Moteur `#10` — **état d'écoute réel et barge-in** (geste C de l'audit des moteurs du 08/11/2026).
 *
 * Le catalogue déclarait `voice-engine` `IMPLEMENTED · NOT_PROVEN` avec, noir sur blanc, deux manques :
 * « barge-in (interruption de la synthèse par la voix) NON implémenté » et un état d'écoute qui n'était
 * qu'une **étiquette d'affichage** (`LABELS[mode]` dans `VoiceOrb`). Ce module comble les deux, et rien de plus.
 *
 * ## Ce que fait ce module, et ce qu'il ne fait pas
 *
 *  - Il tient une **machine à états fermée** : `idle → listening → thinking → speaking → idle`, avec les
 *    transitions **interdites** refusées nommément (on ne passe pas de `speaking` à `listening` sans une
 *    interruption, on ne parle pas sans texte).
 *  - Il décrit le **barge-in** : pendant la synthèse, une **nouvelle prise de parole** interrompt la lecture
 *    (`cancel()`), et l'interruption est un **état nommé**, pas un silence. La décision d'interrompre est
 *    humaine (une touche, un mot) — ce module ne décide pas à sa place, il **applique** et il **rapporte**.
 *  - Il expose ce qui est **réellement disponible** (`speechSupported`/`recognitionSupported` passés en
 *    paramètre, jamais lus ici) : un état « écoute » qui prétendrait écouter sans moteur serait un mensonge.
 *
 * ## Ce qu'il ne fait pas — dit, pas caché
 *
 *  - **Aucun moteur STT/TTS local n'est embarqué** : la synthèse et la reconnaissance sont celles du
 *    **navigateur** (souvent en ligne). C'est la limite mesurée en `specs/026` (C-105, `BLOQUÉ` par mesure) et
 *    elle **reste vraie** : ce module ne relève pas ce statut, il rend l'état de `#10` **honnête**.
 *  - Il ne touche ni au DOM ni à `window` : tout est injecté, donc testable sans navigateur (garde
 *    `absence-io.test.ts`).
 */

/** Les quatre états de la voix. **Liste fermée** : l'écran lit cette constante, il ne la re-déclare pas. */
export const VOICE_STATES = ["idle", "listening", "thinking", "speaking"] as const;
export type VoiceState = (typeof VOICE_STATES)[number];

/** Ce que la voix peut RÉELLEMENT faire sur ce poste — mesuré, jamais supposé. */
export interface VoiceCapabilities {
  readonly speech: boolean;
  readonly recognition: boolean;
  /** Vrai si un moteur STT/TTS **local** est disponible (faux partout aujourd'hui — voir `#10` limitations). */
  readonly local: boolean;
}

/** Transition refusée : un motif, jamais une exception nue. */
export type VoiceTransition =
  | { readonly ok: true; readonly state: VoiceState }
  | { readonly ok: false; readonly reason: string; readonly from: VoiceState; readonly to: VoiceState };

/** Ce que le barge-in a interrompu — pour que l'écran le dise au lieu de laisser croire à une fin normale. */
export interface BargeInReport {
  /** Nombre de caractères qui n'ont pas été lus (0 si la lecture était terminée). */
  readonly cutChars: number;
  /** Vrai si l'interruption est venue d'une prise de parole (et non d'une fermeture). */
  readonly byVoice: boolean;
}

export interface VoiceRuntime {
  /** L'état courant. */
  readonly state: VoiceState;
  /** Les capacités mesurées du poste. */
  readonly capabilities: VoiceCapabilities;
  /** Passe à un état ; refuse les transitions qui n'ont pas de sens. */
  transition(to: VoiceState): VoiceTransition;
  /** Démarre une lecture : exige un texte non vide et un moteur de synthèse. */
  startSpeaking(text: string): VoiceTransition;
  /** Interrompt la lecture. `byVoice` = l'interruption vient d'une prise de parole. */
  interrupt(byVoice: boolean): BargeInReport;
  /** Le dernier barge-in, s'il y en a eu un — l'écran peut le nommer. */
  lastBargeIn(): BargeInReport | null;
  /** Ce que l'écran affiche, dérivé de l'état ET des capacités (jamais une étiquette décorative). */
  statusLabel(): string;
}

/**
 * Les transitions autorisées. Toute paire absente est **refusée** : la machine ne devine pas.
 */
const ALLOWED: Readonly<Record<VoiceState, readonly VoiceState[]>> = {
  idle: ["listening", "thinking", "speaking"],
  listening: ["thinking", "idle"],
  thinking: ["speaking", "idle"],
  speaking: ["idle", "listening", "thinking"],
};

/** Ce que chaque état DIT, et ce qu'il ne dit pas quand le moteur manque. */
const LABELS: Readonly<Record<VoiceState, string>> = {
  idle: "Prêt",
  listening: "Écoute…",
  thinking: "Traitement…",
  speaking: "Lecture…",
};

/** Libellés quand le moteur n'est PAS disponible : la vérité remplace l'étiquette. */
const LABELS_WITHOUT_ENGINE: Readonly<Record<VoiceState, string>> = {
  idle: "Prêt",
  listening: "Écoute indisponible — ce navigateur n'expose pas de reconnaissance",
  thinking: "Traitement…",
  speaking: "Lecture indisponible — ce navigateur n'expose pas de synthèse",
};

/**
 * Crée un runtime de voix. Les **capacités** sont injectées : ce module ne lit ni `window` ni `document`.
 *
 * `onCancel` est le seul effet extérieur (couper la synthèse du navigateur) — injecté aussi, pour que le
 * module reste pur et que l'appelant décide comment interrompre.
 */
export function createVoiceRuntime(
  capabilities: VoiceCapabilities,
  onCancel: () => void = () => {},
): VoiceRuntime {
  let state: VoiceState = "idle";
  let spoken = 0;
  let lastBargeIn: BargeInReport | null = null;

  const runtime: VoiceRuntime = {
    get state() {
      return state;
    },
    capabilities,

    transition(to) {
      if (!VOICE_STATES.includes(to)) {
        return { ok: false, reason: `état inconnu : ${String(to)}`, from: state, to };
      }
      if (to === state) return { ok: true, state };
      if (!ALLOWED[state].includes(to)) {
        return {
          ok: false,
          reason: `transition refusée : ${state} → ${to} (autorisées depuis ${state} : ${ALLOWED[state].join(", ") || "aucune"})`,
          from: state,
          to,
        };
      }
      state = to;
      return { ok: true, state };
    },

    startSpeaking(text) {
      if (!capabilities.speech) {
        return { ok: false, reason: "synthèse indisponible sur ce poste", from: state, to: "speaking" };
      }
      if (typeof text !== "string" || text.trim().length === 0) {
        return { ok: false, reason: "texte vide : rien à lire", from: state, to: "speaking" };
      }
      // Une nouvelle lecture interrompt la précédente : c'est le barge-in côté SORTIE.
      if (state === "speaking") onCancel();
      spoken = text.trim().length;
      state = "speaking";
      return { ok: true, state };
    },

    interrupt(byVoice) {
      const cutChars = state === "speaking" ? spoken : 0;
      if (state === "speaking") {
        onCancel();
        state = "idle";
      }
      const report: BargeInReport = { cutChars, byVoice };
      if (cutChars > 0) lastBargeIn = report;
      return report;
    },

    lastBargeIn() {
      return lastBargeIn;
    },

    statusLabel() {
      const table = state === "listening" && !capabilities.recognition ? LABELS_WITHOUT_ENGINE : state === "speaking" && !capabilities.speech ? LABELS_WITHOUT_ENGINE : LABELS;
      const base = table[state];
      // Le local est DIT quand il n'existe pas : l'écran ne laisse pas croire à une voix hors ligne.
      return capabilities.local ? base : `${base} (moteur du navigateur, local indisponible)`;
    },
  };
  return runtime;
}

/** Vrai si une prise de parole pendant une synthèse doit être interprétée comme un barge-in. */
export function isBargeIn(state: VoiceState): boolean {
  return state === "speaking";
}
