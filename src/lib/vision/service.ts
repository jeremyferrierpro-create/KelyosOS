/**
 * Moteur `#11` — **couture serveur** de la chaîne vision.
 *
 * Le module `chain.ts` est pur (dépendances injectées) ; ce fichier l'alimente avec le **monde réel** :
 * Ollama en bouclage (même hôte et même délai que le planificateur, `plannerConfig`), et la lecture du fichier
 * image **déjà faite** par l'outil `image.analyze` (aucune I/O ajoutée ici).
 *
 * Aucun service cloud n'est appelé : le propriétaire a tranché (LLM local, gratuit, illimité). Un modèle absent
 * est un **refus nommé**, jamais une bascule silencieuse vers un fournisseur en ligne.
 */
import { plannerConfig } from "@/lib/planner/config";
import { resolveVisionModel, runCapability, type CapabilityOutcome, type VisionCapability, type VisionDeps } from "./chain";

/** Les dépendances réelles : Ollama local uniquement. */
export function realVisionDeps(fetchImpl: typeof fetch = fetch): VisionDeps {
  const cfg = plannerConfig();
  return {
    host: cfg.ollamaUrl.replace(/^https?:\/\//, ""),
    async listModels() {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5_000);
      try {
        const res = await fetchImpl(`${cfg.ollamaUrl}/api/tags`, { signal: ctrl.signal });
        if (!res.ok) throw new Error(`ollama /api/tags ${res.status}`);
        const body = (await res.json()) as { models?: Array<{ name: string }> };
        return (body.models ?? []).map((m) => m.name);
      } finally {
        clearTimeout(timer);
      }
    },
    async generate(prompt, model, imageBase64) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.max(cfg.planTimeoutMs, 120_000));
      try {
        const res = await fetchImpl(`${cfg.ollamaUrl}/api/generate`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ model, prompt, images: [imageBase64], stream: false, think: false }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`ollama /api/generate ${res.status}`);
        const body = (await res.json()) as { response?: string };
        return body.response ?? "";
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Ce que l'outil `image.analyze` sait déjà : métadonnées, dimensions, format, et les octets. */
export interface ImageFacts {
  readonly metadata: unknown;
  readonly dimensions: unknown;
  readonly format: unknown;
  readonly base64?: string;
}

/**
 * Exécute les capacités demandées et rend un **rapport honnête** : ce qui est tenu, ce qui est refusé (avec son
 * code et sa marche à suivre), ce qui a échoué. C'est ce que l'outil `image.analyze` renvoie désormais à la place
 * du `semanticAnalysis: { status: "BLOCKED" }` figé.
 */
export async function analyzeImage(
  requested: readonly VisionCapability[],
  facts: ImageFacts,
  deps: VisionDeps = realVisionDeps(),
): Promise<{
  outcomes: CapabilityOutcome[];
  model: { ok: boolean; model: string | null; host: string; installCommand: string | null; message: string };
}> {
  const outcomes: CapabilityOutcome[] = [];
  for (const capability of requested) {
    outcomes.push(await runCapability(capability, facts, deps));
  }
  const resolution = await resolveVisionModel(deps);
  return {
    outcomes,
    model: resolution.ok
      ? { ok: true, model: resolution.model, host: resolution.host, installCommand: null, message: `modèle ${resolution.model} résolu sur ${resolution.host}` }
      : {
          ok: false,
          model: null,
          host: resolution.host,
          installCommand: resolution.installCommand,
          message: resolution.message,
        },
  };
}
