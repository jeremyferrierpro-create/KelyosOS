/**
 * Moteur `#11` — **chaîne vision** (geste E de l'audit des moteurs du 08/11/2026).
 *
 * Le catalogue déclarait `vision-engine` `IMPLEMENTED · UNIT-PASSED` alors que l'outil `image.analyze` ne rendait
 * que des **métadonnées** et écrivait `semanticAnalysis: { status: "BLOCKED" }` — un refus **en dur**, qui ne
 * disait même pas quel modèle manquait ni comment en installer un.
 *
 * Ce module remplace ce `BLOCKED` figé par une **chaîne déclarée** :
 *
 *  - une **liste fermée** de capacités (`CAPABILITIES`) : trois sont **tenues** (`metadata`, `dimensions`,
 *    `format`) et deux exigent un modèle (`describe`, `ocr`) ;
 *  - une **résolution de modèle** explicite (`resolveVisionModel`) : Ollama en bouclage, et le nom du modèle
 *    vient d'une **liste fermée** — pas d'un nom deviné ;
 *  - un **refus nommé** (`vision_model_unavailable`) qui porte le modèle cherché, l'hôte interrogé et la
 *    commande exacte à jouer — au lieu d'un `BLOCKED` muet ;
 *  - et, quand un modèle **est** là, un appel **réel** (Ollama `/api/generate` avec `images`), qui n'est jamais
 *    simulé : pas de modèle → refus ; modèle → réponse du modèle, ou son erreur **traduite**.
 *
 * Ce que ce module ne fait pas : il ne télécharge rien, n'installe rien, et n'appelle **aucun** service cloud
 * (le propriétaire a tranché : le LLM doit être local, gratuit et illimité). Il ne lit ni `process.env` ni
 * `fetch` lui-même : tout est **injecté**, donc testable sans réseau ni navigateur.
 */

/** Les capacités de la chaîne vision. **Liste fermée** : l'outil et l'écran lisent cette constante. */
export const CAPABILITIES = ["metadata", "dimensions", "format", "describe", "ocr"] as const;
export type VisionCapability = (typeof CAPABILITIES)[number];

/** Capacités qui **exigent un modèle** de vision. Les autres sont tenues par lecture d'en-tête. */
export const MODEL_BACKED_CAPABILITIES: readonly VisionCapability[] = ["describe", "ocr"];

/**
 * Modèles de vision **admis** sur l'hôte local, dans l'ordre de préférence. La liste est fermée : un nom hors
 * liste n'est pas essayé « au cas où » — il est **refusé** en nommant la liste.
 */
export const VISION_MODEL_CANDIDATES = [
  "hf.co/LiquidAI/LFM3-VL-2B-GGUF",
  "hf.co/LiquidAI/LFM3-Omni-2B-GGUF",
  "lfm3-omni",
  "llava",
  "llava:7b",
  "llava:13b",
  "llama3.2-vision",
  "qwen2.5vl",
  "moondream",
] as const;
export type VisionModelId = (typeof VISION_MODEL_CANDIDATES)[number];

/** Le code du contrat quand aucun modèle n'est disponible. Il est **rendu**, pas inventé à l'affichage. */
export const VISION_UNAVAILABLE = "vision_model_unavailable";

/** Ce que la résolution rend : un modèle prêt, ou un refus qui **dit quoi faire**. */
export type VisionResolution =
  | { readonly ok: true; readonly model: string; readonly host: string }
  | {
      readonly ok: false;
      readonly code: typeof VISION_UNAVAILABLE;
      readonly host: string;
      /** Les modèles cherchés, dans l'ordre déclaré. */
      readonly searched: readonly string[];
      /** Les modèles réellement présents sur l'hôte (mesurés). */
      readonly installed: readonly string[];
      /** La commande exacte qui installe le premier candidat — affichée telle quelle. */
      readonly installCommand: string;
      readonly message: string;
    };

export interface VisionDeps {
  /** Liste les modèles installés sur l'hôte local (Ollama `/api/tags`). */
  listModels(): Promise<string[]>;
  /** Génère une réponse pour une image donnée (base64) — Ollama `/api/generate` avec `images`. */
  generate(prompt: string, model: string, imageBase64: string): Promise<string>;
  /** L'hôte interrogé, pour que le refus le nomme (jamais une URL secrète : bouclage seulement). */
  host: string;
}

/** Vrai si `name` correspond à un modèle installé, en tolérant la forme `modele:tag` (`llava` ↔ `llava:latest`). */
export function matchesModel(installed: string, candidate: string): boolean {
  if (installed === candidate) return true;
  const sansTag = (s: string) => s.split(":")[0];
  if (sansTag(installed) === sansTag(candidate)) return true;
  return installed.startsWith(`${candidate}:`);
}

/**
 * Résout le modèle de vision : **le premier candidat installé**, dans l'ordre déclaré. Aucun candidat présent
 * rend un refus nommé — jamais une métadonnée présentée comme une analyse.
 */
export async function resolveVisionModel(deps: Pick<VisionDeps, "listModels" | "host">): Promise<VisionResolution> {
  let installed: string[] = [];
  try {
    installed = await deps.listModels();
  } catch (err) {
    // Hôte injoignable : c'est un refus nommé aussi, avec la cause bornée.
    return {
      ok: false,
      code: VISION_UNAVAILABLE,
      host: deps.host,
      searched: VISION_MODEL_CANDIDATES,
      installed: [],
      installCommand: `ollama pull ${VISION_MODEL_CANDIDATES[0]}`,
      message: `Hôte local injoignable (${deps.host}) : ${err instanceof Error ? err.message : String(err)}. Aucun modèle de vision résolu.`,
    };
  }

  for (const candidat of VISION_MODEL_CANDIDATES) {
    const trouve = installed.find((m) => matchesModel(m, candidat));
    if (trouve) return { ok: true, model: trouve, host: deps.host };
  }

  return {
    ok: false,
    code: VISION_UNAVAILABLE,
    host: deps.host,
    searched: VISION_MODEL_CANDIDATES,
    installed,
    installCommand: `ollama pull ${VISION_MODEL_CANDIDATES[0]}`,
    message:
      `Aucun modèle de vision installé sur ${deps.host}. Cherchés : ${VISION_MODEL_CANDIDATES.join(", ")}. ` +
      `Installés : ${installed.length > 0 ? installed.join(", ") : "aucun"}. ` +
      `Pour activer describe/ocr : ${`ollama pull ${VISION_MODEL_CANDIDATES[0]}`}.`,
  };
}

/** Ce que rend une capacité de la chaîne. */
export type CapabilityOutcome =
  | { readonly capability: VisionCapability; readonly status: "held"; readonly value: unknown }
  | { readonly capability: VisionCapability; readonly status: "unavailable"; readonly code: typeof VISION_UNAVAILABLE; readonly message: string }
  | { readonly capability: VisionCapability; readonly status: "failed"; readonly message: string };

/** Les capacités qui ne demandent AUCUN modèle, et ce qu'elles rendent quand on les appelle sans image. */
export function isModelBacked(capability: VisionCapability): boolean {
  return MODEL_BACKED_CAPABILITIES.includes(capability);
}

/** Vrai si `c` est une capacité connue. Ne lève pas : le refus est le métier de l'appelant. */
export function isCapability(c: unknown): c is VisionCapability {
  return typeof c === "string" && (CAPABILITIES as readonly string[]).includes(c);
}

/**
 * Exécute une capacité de la chaîne.
 *
 * `image` porte ce que l'appelant a **déjà lu** (métadonnées, dimensions, format) et, pour les capacités
 * sémantiques, les octets encodés en base64. Une capacité de modèle **sans modèle résolu** rend un refus nommé
 * — elle ne rend **jamais** un `{status: "BLOCKED"}` muet ni une métadonnée déguisée en analyse.
 */
export async function runCapability(
  capability: VisionCapability,
  image: { metadata: unknown; dimensions: unknown; format: unknown; base64?: string },
  deps: VisionDeps,
): Promise<CapabilityOutcome> {
  if (!isCapability(capability)) {
    return { capability, status: "failed", message: `capacité inconnue : ${String(capability)} (connues : ${CAPABILITIES.join(", ")})` };
  }

  if (!isModelBacked(capability)) {
    const value =
      capability === "metadata" ? image.metadata : capability === "dimensions" ? image.dimensions : image.format;
    return { capability, status: "held", value };
  }

  // Capacité sémantique : le modèle d'abord, la question ensuite.
  const resolution = await resolveVisionModel(deps);
  if (!resolution.ok) {
    return { capability, status: "unavailable", code: resolution.code, message: resolution.message };
  }

  if (!image.base64) {
    return {
      capability,
      status: "failed",
      message: `capacité ${capability} : aucune image fournie (base64 attendu) — rien n'a été analysé.`,
    };
  }

  const prompt =
    capability === "ocr"
      ? "Extrais tout le texte visible de cette image, tel qu'il apparaît. Si aucun texte n'est visible, réponds exactement : (aucun texte)."
      : "Décris cette image en trois phrases factuelles : ce qu'elle montre, les éléments lisibles, et ce qui n'est pas déterminable.";

  try {
    const text = await deps.generate(prompt, resolution.model, image.base64);
    if (text.trim().length === 0) {
      return { capability, status: "failed", message: `le modèle ${resolution.model} a rendu une réponse vide — rien n'est affirmé.` };
    }
    return { capability, status: "held", value: { model: resolution.model, text: text.trim() } };
  } catch (err) {
    return {
      capability,
      status: "failed",
      message: `échec du modèle ${resolution.model} : ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
