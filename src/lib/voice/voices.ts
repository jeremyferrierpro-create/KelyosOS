/**
 * KelyOS — bibliothèque de voix (ré-implémentation du système vocal).
 *
 * Le moteur realtime LFM3 comprend et TRANSCRIT mais sa voix native a un
 * accent français incorrect — la parole est donc synthétisée par un
 * moteur TTS dédié (Piper, voix fr_FR, ONNX local, CPU temps réel).
 *
 * Catalogue FERMÉ : seules les voix déclarées ici peuvent être demandées.
 * Chaque entrée pointe un modèle Piper présent dans le cache Hugging Face
 * local (org speaches-ai) — le sidecar scripts/tts-agent résout les chemins.
 *
 * `sampleText` = phrase de démonstration prononcée à la prévisualisation et
 * à la sélection de la voix « kelyos » — jamais de texte inventé ailleurs.
 */

export type VoiceEngine = "piper" | "voicestudio";

export interface VoiceEntry {
  /** Identifiant stable — persisté dans `kelyos.voice.voice` (localStorage)
   *  ou `voice_external_voices.voice_key` (« vs-<profileId> ») pour les
   *  voix externes VoiceStudio (specs/067). */
  id: string;
  /** Nom affiché dans Paramètres → Voix. */
  label: string;
  /** Registre vocal — purement informatif pour l'UI. */
  gender: "female" | "male" | "unknown";
  /** Langue BCP-47 — toutes les voix du catalogue sont françaises. */
  lang: string;
  engine: VoiceEngine;
  /** Modèle Piper côté sidecar (sans le préfixe de chemin) — ignoré pour
   *  `voicestudio` (le profil distant fait foi). */
  model: string;
  /** Une ligne de description honnête (qualité, style). */
  description: string;
  /** `true` pour la voix par défaut de l'assistante. */
  isDefault?: boolean;
  /** Phrase parlée lors de la prévisualisation / sélection « kelyos ». */
  sampleText: string;
}

const SAMPLE_KELYOS =
  "Bonjour, je suis Kelyos, votre assistante. Comment puis-je vous aider aujourd'hui ?";

export const VOICE_LIBRARY: readonly VoiceEntry[] = [
  {
    id: "kelyos",
    label: "Kelyos",
    gender: "female",
    lang: "fr-FR",
    engine: "piper",
    model: "siwis-medium",
    description: "Voix de l'assistante — claire, naturelle, française.",
    isDefault: true,
    sampleText: SAMPLE_KELYOS,
  },
  {
    id: "tom",
    label: "Tom",
    gender: "male",
    lang: "fr-FR",
    engine: "piper",
    model: "tom-medium",
    description: "Voix masculine — pose assurée, débit mesuré.",
    sampleText: "Bonjour, je suis Tom. Je peux vous aider avec vos projets et vos fichiers.",
  },
  {
    id: "gilles",
    label: "Gilles",
    gender: "male",
    lang: "fr-FR",
    engine: "piper",
    model: "gilles-low",
    description: "Voix masculine grave — ton posé, style radio.",
    sampleText: "Bonjour, ici Gilles. Je suis à votre écoute pour toutes vos demandes.",
  },
  {
    id: "mls",
    label: "MLS",
    gender: "female",
    lang: "fr-FR",
    engine: "piper",
    model: "mls-medium",
    description: "Voix féminine alternative — timbre plus chaud.",
    sampleText: "Bonjour, je suis MLS. Ravie de vous retrouver pour travailler ensemble.",
  },
] as const;

export const DEFAULT_VOICE_ID = "kelyos";

const SAMPLE_VS = "Bonjour, je suis votre voix clonée. Comment puis-je vous aider ?";

/**
 * Entrée synthétique pour une `voice_key` « vs-<profileId> » (specs/067) :
 * le catalogue statique ne connaît pas les voix externes — elles vivent
 * dans `voice_external_voices` (tenant+principal). Cette entrée permet à
 * `resolveVoiceId`/`voiceById` de CONSERVER la sélection ; la route
 * `/api/voice/speak` revérifie l'enregistrement actif avant de synthétiser
 * — jamais de confiance au préfixe seul.
 */
function externalVoiceEntry(voiceKey: string): VoiceEntry {
  return {
    id: voiceKey,
    label: "Voix externe",
    gender: "unknown",
    lang: "auto",
    engine: "voicestudio",
    model: "",
    description: "Voix clonée ou designée via VoiceStudio — vérifiée au registre.",
    sampleText: SAMPLE_VS,
  };
}

export function voiceById(id: string | null | undefined): VoiceEntry | null {
  if (!id) return null;
  const static_ = VOICE_LIBRARY.find((v) => v.id === id);
  if (static_) return static_;
  if (/^vs-[A-Za-z0-9_-]{4,64}$/.test(id)) return externalVoiceEntry(id);
  return null;
}

/** Voix effective : celle demandée si elle existe, sinon le défaut honnête. */
export function resolveVoiceId(id: string | null | undefined): string {
  return voiceById(id)?.id ?? DEFAULT_VOICE_ID;
}
