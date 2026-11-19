/**
 * Spec 060 / T041 — mapping rôles→modèles : validation catalogue fermé.
 */
import { describe, it, expect } from "vitest";
import {
  VOICE_MODEL_ROLES,
  modelSettingKey,
  resolveRoleModels,
  validateModelChoice,
  applyModelOverrides,
} from "./model-roles";
import { VRAM_ROLE_POLICY } from "./vram-budget";

const CATALOGUE = new Set(["qwen3:1.7b", "lfm3:1.7b", "nomic-embed-text", "qwen2.5-coder:3b", "llama3.2:1b"]);
const DEFAULTS = { brain: "qwen3:1.7b", memory: "nomic-embed-text", code: "qwen2.5-coder:3b" };

describe("model-roles · catalogue fermé", () => {
  it("rôles admis = brain/memory/code — voice exclu (llama-server, FR-014)", () => {
    expect(VOICE_MODEL_ROLES).toEqual(["brain", "memory", "code"]);
    expect(modelSettingKey("brain")).toBe("voice.model.brain");
  });

  it("validateModelChoice : modèle absent du catalogue → refusé NOMMÉ", () => {
    const v = validateModelChoice("brain", "gpt-4o", CATALOGUE);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toContain("absent du catalogue");
  });

  it("validateModelChoice : rôle inconnu / nom invalide → refusé", () => {
    expect(validateModelChoice("voice", "qwen3:1.7b", CATALOGUE).ok).toBe(false);
    expect(validateModelChoice("brain", "a".repeat(90), CATALOGUE).ok).toBe(false);
    expect(validateModelChoice("brain", "evil'; DROP", CATALOGUE).ok).toBe(false);
    expect(validateModelChoice("brain", "qwen3:1.7b", CATALOGUE).ok).toBe(true);
  });
});

describe("model-roles · résolution", () => {
  it("réglage valide → source setting ; absent/invalide → défaut honnête", () => {
    const rows = [
      { key: "voice.model.brain", value: "lfm3:1.7b" },
      { key: "voice.model.code", value: "modele-inexistant:9b" }, // hors catalogue
    ];
    const out = resolveRoleModels(rows, CATALOGUE, DEFAULTS);
    expect(out.find((e) => e.role === "brain")).toEqual({ role: "brain", model: "lfm3:1.7b", source: "setting" });
    expect(out.find((e) => e.role === "code")).toEqual({ role: "code", model: "qwen2.5-coder:3b", source: "default" });
    expect(out.find((e) => e.role === "memory")?.source).toBe("default");
  });

  it("applyModelOverrides remplace le modèle sans toucher résidence/estimation", () => {
    const policies = applyModelOverrides(
      VRAM_ROLE_POLICY as unknown as Record<string, typeof VRAM_ROLE_POLICY.brain>,
      [{ role: "brain", model: "lfm3:1.7b", source: "setting" }],
    );
    expect(policies.brain.model).toBe("lfm3:1.7b");
    expect(policies.brain.residency).toBe("resident");
    expect(policies.brain.estMiB).toBe(VRAM_ROLE_POLICY.brain.estMiB);
  });
});
