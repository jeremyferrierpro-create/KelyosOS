import { test, expect } from "@playwright/test";

/**
 * 050 — voix conversationnelle : l'orbe ne cache plus le bureau en mode docké,
 * la Q/R passe par /api/voice/ask, le TTS déclare son moteur.
 * Reconnaissance + synthèse neutralisées (stubs) : on prouve la chaîne UI,
 * pas l'acoustique — même limite dite que P059.
 */
const VOICE_STUBS = `
  (() => {
    const synth = {
      speak: (utterance) => {
        setTimeout(() => utterance.onstart?.(), 0);
        setTimeout(() => utterance.onend?.(), 5);
      },
      cancel: () => {},
      getVoices: () => [],
      onvoiceschanged: null,
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    class FakeRecognition {
      constructor() {
        this.lang = ""; this.continuous = true; this.interimResults = false; this.maxAlternatives = 1;
        this.onresult = null; this.onerror = null; this.onend = null;
      }
      start() {
        const phrase = window.__voicePhrase ?? "";
        setTimeout(() => {
          const alternative = [{ transcript: phrase, confidence: 0.99 }];
          const results = Object.assign(alternative, { isFinal: true });
          this.onresult?.({ resultIndex: 0, results });
          this.onend?.();
        }, 10);
      }
      stop() {}
    }
    for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) {
      Object.defineProperty(window, name, { value: FakeRecognition, configurable: true });
    }
  })();
`;

test.describe("050 — orbe docké + Q/R + TTS déclaré", () => {
  test("orbe docké par défaut : bureau visible, toggle vers overlay", async ({ page, context }) => {
    await context.addInitScript({ content: VOICE_STUBS });
    await page.goto("/");
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await page.getByTestId("voice-trigger").click();
    const orb = page.getByTestId("voice-orb");
    await expect(orb).toBeVisible();
    // Par défaut : docké, le bureau reste derrière (pas de plein écran).
    await expect(orb).toHaveAttribute("data-layout", "docked");
    // Bascule vers overlay puis retour.
    await page.getByTestId("voice-dock-toggle").click();
    await expect(orb).toHaveAttribute("data-layout", "overlay");
    await page.getByTestId("voice-dock-toggle").click();
    await expect(orb).toHaveAttribute("data-layout", "docked");
    await page.getByTestId("voice-close").click();
    await expect(orb).toHaveCount(0);
  });

  test("Q/R : phrase hors grammaire → réponse du modèle local, 0 mission", async ({ page, context }) => {
    await context.addInitScript({ content: VOICE_STUBS });
    await page.route("**/api/voice/ask", (route) =>
      route.fulfill({ json: { ok: true, data: { text: "Bonjour ! Que puis-je préparer pour vous ?", model: "qwen3:1.7b", provider: "ollama", role: "converse", grounded: false } } }),
    );
    await page.goto("/");
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await page.getByTestId("voice-trigger").click();
    await page.getByTestId("voice-input").fill("raconte-moi une histoire de dragon");
    await page.getByTestId("voice-submit").click();
    const outcome = page.getByTestId("voice-outcome");
    await expect(outcome).toHaveAttribute("data-status", "refused");
    await expect(outcome).toContainText("Bonjour ! Que puis-je préparer pour vous ?");
    await expect(outcome).toContainText("qwen3:1.7b");
  });

  test("TTS : mention du moteur affichée après réponse", async ({ page, context }) => {
    await context.addInitScript({ content: VOICE_STUBS });
    await page.route("**/api/voice/ask", (route) =>
      route.fulfill({ json: { ok: true, data: { text: "Réponse courte.", model: "qwen3:1.7b", provider: "ollama", role: "converse", grounded: false } } }),
    );
    await page.goto("/");
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await page.getByTestId("voice-trigger").click();
    await page.getByTestId("voice-input").fill("quel temps fait-il sur mars");
    await page.getByTestId("voice-submit").click();
    await expect(page.getByTestId("voice-outcome")).toContainText("Réponse courte.");
    // Le sidecar étant éteint en E2E, le repli navigateur est déclaré.
    await expect(page.getByTestId("voice-tts-engine")).toContainText("navigateur");
  });
});
