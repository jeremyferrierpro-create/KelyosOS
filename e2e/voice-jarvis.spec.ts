import { test, expect } from "@playwright/test";

/**
 * 051 — parcours Jarvis gouverné : le modèle PROPOSE, le noyau DÉCIDE, l'humain ACCORDE.
 *
 * Preuve SANS acte base réelle : la route `/api/voice/propose` est interceptée, jamais
 * exécutée — 0 écriture, 0 mission. La preuve live P11 (base Neon réelle) reste SUSPENDUE
 * à l'acte daté du propriétaire (plan § 8.2, T033).
 *
 * LIMITE DITE : stubs acoustiques comme 050 (reconnaissance + synthèse neutralisées) ;
 * on prouve la chaîne UI → propose → panneau, PAS le microphone.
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

test.describe("051 — parcours Jarvis gouverné (refus + proposition, 0 acte)", () => {
  test("parcours refus : proposition incomplète → pas d'exécution, 0 fenêtre voix", async ({ page, context }) => {
    await context.addInitScript({ content: VOICE_STUBS });
    await page.route("**/api/voice/propose", (route) =>
      route.fulfill({
        json: {
          kind: "proposal",
          proposal: {
            tool: "crm.contact.create",
            args: {},
            state: "incomplete",
            missingFields: ["name", "email"],
            expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          },
          question: { field: "name", asked: 1, left: 4 },
        },
      }),
    );
    await page.goto("/");
    // Le serveur de dev partagé peut être lent au premier test (compilation + hydratation).
    // Premier test = on attend le bureau, pas seulement le trigger (hydratation Neon).
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 60_000 });
    await page.getByTestId("voice-trigger").click();
    await page.getByTestId("voice-input").fill("crée un client pour le projet X");
    await page.getByTestId("voice-submit").click();
    // Deux layouts portent le panneau (docké + overlay) : strict mode = first().
    const panel = page.getByTestId("voice-jarvis-proposal").first();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("data-tool", "crm.contact.create");
    // question/missing : le docké porte -docked, l'overlay porte le nu — first() ciblé.
    await expect(page.getByTestId("voice-jarvis-question-docked").first()).toContainText("name");
    await expect(page.getByTestId("voice-jarvis-missing-docked").first()).toContainText("name");
    // 0 fenêtre créée pour la voix : seul le compteur wins compte (aucune AppId voix)
    await expect(page.getByTestId("voice-outcome")).toHaveAttribute("data-status", "refused");
  });

  test("parcours approuvé-démo : proposition complète → en attente d'accord, 0 exécution sans décision", async ({ page, context }) => {
    await context.addInitScript({ content: VOICE_STUBS });
    await page.route("**/api/voice/propose", (route) =>
      route.fulfill({
        json: {
          kind: "proposal",
          proposal: {
            tool: "crm.contact.create",
            args: { name: "JARVIS-051-Demo", email: "jarvis-051@demo.test" },
            state: "awaiting_consent",
            missingFields: [],
            expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          },
        },
      }),
    );
    await page.goto("/");
    await page.waitForSelector("[data-dock-item='dashboard']", { timeout: 30_000 });
    await page.getByTestId("voice-trigger").click();
    await page.getByTestId("voice-input").fill("crée un client JARVIS-051-Demo jarvis-051@demo.test");
    await page.getByTestId("voice-submit").click();
    const panel = page.getByTestId("voice-jarvis-proposal");
    await expect(panel.first()).toBeVisible();
    await expect(panel.first()).toHaveAttribute("data-state", "awaiting_consent");
    // L'exécution passe par l'approbation gouvernée : rien n'est créé ici (0 acte).
    await expect(page.getByTestId("voice-outcome")).toHaveAttribute("data-status", "refused");
  });
});
