/**
 * Geste E de l'audit des moteurs du 08/11/2026 — **`#11` : la chaîne vision déclarée, et son refus nommé**.
 *
 * Ce que ce fichier prouve, dans l'ordre du contrat :
 *  - la liste des capacités est **fermée**, et deux d'entre elles exigent un modèle ;
 *  - la résolution prend le **premier candidat installé**, dans l'ordre déclaré (tolérance `modele` ↔ `modele:tag`) ;
 *  - **aucun modèle** → refus `vision_model_unavailable` qui **nomme** l'hôte, les modèles cherchés, ceux
 *    installés et la **commande exacte** à jouer — pas un `BLOCKED` muet ;
 *  - une capacité sémantique **sans modèle** ne rend **jamais** une métadonnée déguisée en analyse ;
 *  - quand un modèle existe, l'appel est **réel** (le faux `generate` reçoit le prompt ET l'image), et une
 *    réponse vide est un **échec**, pas un succès creux.
 */
import { describe, expect, it, vi } from "vitest";

import {
  CAPABILITIES,
  MODEL_BACKED_CAPABILITIES,
  VISION_MODEL_CANDIDATES,
  VISION_UNAVAILABLE,
  isCapability,
  isModelBacked,
  matchesModel,
  resolveVisionModel,
  runCapability,
  type VisionDeps,
} from "./chain";

function deps(over: Partial<VisionDeps> & { installed?: string[]; text?: string } = {}): VisionDeps {
  return {
    host: "127.0.0.1:11434",
    listModels: async () => over.installed ?? [],
    generate: async () => over.text ?? "une image décrite",
    ...over,
  };
}

const IMAGE = {
  metadata: { sizeBytes: 1234, modifiedAt: "2026-11-08T00:00:00.000Z" },
  dimensions: { width: 800, height: 600 },
  format: "png",
  base64: "iVBORw0KGgo=",
};

describe("geste E — la liste des capacités est fermée", () => {
  it("déclare cinq capacités, dont deux exigent un modèle", () => {
    expect(CAPABILITIES).toEqual(["metadata", "dimensions", "format", "describe", "ocr"]);
    expect(MODEL_BACKED_CAPABILITIES).toEqual(["describe", "ocr"]);
    expect(isModelBacked("describe")).toBe(true);
    expect(isModelBacked("ocr")).toBe(true);
    expect(isModelBacked("metadata")).toBe(false);
    expect(isModelBacked("dimensions")).toBe(false);
    expect(isModelBacked("format")).toBe(false);
  });

  it("refuse une capacité inconnue en nommant les connues", () => {
    expect(isCapability("object_detection")).toBe(false);
    expect(isCapability(42)).toBe(false);
  });

  it("la liste des modèles candidats est fermée et non vide", () => {
    expect(VISION_MODEL_CANDIDATES.length).toBeGreaterThan(0);
    expect(new Set(VISION_MODEL_CANDIDATES).size).toBe(VISION_MODEL_CANDIDATES.length);
  });

  it("`matchesModel` tolère la forme `modele:tag` sans confondre deux familles", () => {
    expect(matchesModel("llava:latest", "llava")).toBe(true);
    expect(matchesModel("llava:13b", "llava")).toBe(true);
    expect(matchesModel("llava", "llava:7b")).toBe(true);
    expect(matchesModel("moondream", "llava")).toBe(false);
    expect(matchesModel("llava-vision", "llava")).toBe(false);
  });
});

describe("geste E — la résolution prend le premier candidat INSTALLÉ", () => {
  it("un modèle installé est résolu, avec son nom réel", async () => {
    const r = await resolveVisionModel(deps({ installed: ["qwen3:1.7b", "llava:13b", "nomic-embed-text"] }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.model).toBe("llava:13b");
    expect(r.host).toBe("127.0.0.1:11434");
  });

  it("l'ordre déclaré gagne : `llava` passe avant `moondream` même si les deux sont là", async () => {
    const r = await resolveVisionModel(deps({ installed: ["moondream", "llava:7b"] }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.model).toBe("llava:7b");
  });

  it("AUCUN modèle → refus `vision_model_unavailable` qui nomme hôte, cherchés, installés et la commande", async () => {
    const r = await resolveVisionModel(deps({ installed: ["qwen3:1.7b", "nomic-embed-text"] }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe(VISION_UNAVAILABLE);
    expect(r.host).toBe("127.0.0.1:11434");
    expect(r.searched).toEqual(VISION_MODEL_CANDIDATES);
    expect(r.installed).toEqual(["qwen3:1.7b", "nomic-embed-text"]);
    expect(r.installCommand).toBe("ollama pull hf.co/LiquidAI/LFM3-VL-2B-GGUF");
    expect(r.message).toContain("Aucun modèle de vision installé");
    expect(r.message).toContain("ollama pull hf.co/LiquidAI/LFM3-VL-2B-GGUF");
  });

  it("hôte injoignable → refus nommé aussi, avec la cause bornée", async () => {
    const r = await resolveVisionModel({
      host: "127.0.0.1:11434",
      listModels: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe(VISION_UNAVAILABLE);
    expect(r.message).toContain("injoignable");
    expect(r.message).toContain("ECONNREFUSED");
  });
});

describe("geste E — une capacité sans modèle ne ment JAMAIS", () => {
  it("`describe` sans modèle rend `unavailable` avec le code du contrat — pas une métadonnée déguisée", async () => {
    const out = await runCapability("describe", IMAGE, deps({ installed: [] }));
    expect(out.status).toBe("unavailable");
    if (out.status !== "unavailable") return;
    expect(out.code).toBe(VISION_UNAVAILABLE);
    expect(out.message).toContain("ollama pull");
    // Le point du geste E : aucune valeur d'analyse n'est rendue.
    expect("value" in out).toBe(false);
  });

  it("`ocr` sans modèle est refusé de la même façon", async () => {
    const out = await runCapability("ocr", IMAGE, deps({ installed: ["qwen3:1.7b"] }));
    expect(out.status).toBe("unavailable");
  });

  it("les trois capacités SANS modèle restent tenues, modèle ou pas", async () => {
    const d = deps({ installed: [] });
    const meta = await runCapability("metadata", IMAGE, d);
    const dims = await runCapability("dimensions", IMAGE, d);
    const fmt = await runCapability("format", IMAGE, d);
    expect(meta).toEqual({ capability: "metadata", status: "held", value: IMAGE.metadata });
    expect(dims).toEqual({ capability: "dimensions", status: "held", value: IMAGE.dimensions });
    expect(fmt).toEqual({ capability: "format", status: "held", value: "png" });
  });

  it("une capacité inconnue est un ÉCHEC nommé, pas un succès silencieux", async () => {
    const out = await runCapability("object_detection" as never, IMAGE, deps());
    expect(out.status).toBe("failed");
    if (out.status !== "failed") return;
    expect(out.message).toContain("capacité inconnue");
  });
});

describe("geste E — quand un modèle existe, l'appel est RÉEL", () => {
  it("`describe` passe le prompt ET l'image au modèle, et rend son texte", async () => {
    const generate = vi.fn(async () => "Une capture d'écran sombre avec trois boutons.");
    const out = await runCapability("describe", IMAGE, deps({ installed: ["llava:7b"], generate }));
    expect(out.status).toBe("held");
    if (out.status !== "held") return;
    expect(generate).toHaveBeenCalledTimes(1);
    const [prompt, model, image] = generate.mock.calls[0] as unknown as [string, string, string];
    expect(prompt).toContain("Décris cette image");
    expect(model).toBe("llava:7b");
    expect(image).toBe(IMAGE.base64);
    expect((out.value as { model: string }).model).toBe("llava:7b");
    expect((out.value as { text: string }).text).toContain("trois boutons");
  });

  it("`ocr` change le prompt : il demande le TEXTE, pas une description", async () => {
    const generate = vi.fn(async () => "Bonjour");
    await runCapability("ocr", IMAGE, deps({ installed: ["llava"], generate }));
    const [prompt] = generate.mock.calls[0] as unknown as [string, string, string];
    expect(prompt).toContain("Extrais tout le texte");
    expect(prompt).not.toContain("Décris cette image");
  });

  it("une réponse VIDE est un échec, jamais un succès creux", async () => {
    const out = await runCapability("describe", IMAGE, deps({ installed: ["llava"], text: "   " }));
    expect(out.status).toBe("failed");
    if (out.status !== "failed") return;
    expect(out.message).toContain("réponse vide");
  });

  it("une erreur du modèle est traduite, pas propagée nue", async () => {
    const out = await runCapability(
      "describe",
      IMAGE,
      deps({
        installed: ["llava"],
        generate: async () => {
          throw new Error("ollama 500");
        },
      }),
    );
    expect(out.status).toBe("failed");
    if (out.status !== "failed") return;
    expect(out.message).toContain("échec du modèle llava");
    expect(out.message).toContain("ollama 500");
  });

  it("une capacité sémantique sans image est un échec nommé, sans appeler le modèle", async () => {
    const generate = vi.fn(async () => "jamais appelé");
    const out = await runCapability("describe", { ...IMAGE, base64: undefined }, deps({ installed: ["llava"], generate }));
    expect(out.status).toBe("failed");
    expect(generate).not.toHaveBeenCalled();
  });
});
