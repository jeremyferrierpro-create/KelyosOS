import { test, expect } from "@playwright/test";

/** Recette d'interface interceptée : ne prouve PAS une connexion réelle à Gmail. */
const account = { id: "a", email: "demo@example.com", provider: "gmail", label: null, state: "connected", isDefault: true, connectedAt: null, lastAuthError: null, scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/calendar.events"] };
const message = { id: "m", threadId: "th", from: "Marie <marie@example.com>", to: "demo@example.com", subject: "Préparer notre rendez-vous", snippet: "Bonjour, pouvez-vous confirmer ?", date: "2026-11-09T09:00:00Z", unread: true, labels: ["INBOX"], rfcMessageId: "<m@example.com>", references: null, attachments: [{ id: "ATT1", filename: "devis.pdf", mime: "application/pdf", size: 42000 }] };
const ok = (data: unknown) => ({ ok: true, data });

test("049 — onglets et quatre groupes ; refus Mail sans faux compte absent", async ({ page }) => {
  await page.route("**/api/mail/accounts", route => route.fulfill({ status: 401, json: { ok: false, error: { message: "Jeton requis." } } }));
  await page.goto("/");
  await page.locator('[data-dock-item="settings"]').click({ timeout: 45000 });
  // 9 onglets depuis l'ajout Connecteurs/Messagerie/Danger (6 à la rédaction).
  await expect(page.getByRole("tab")).toHaveCount(9);
  await page.getByTestId("settings-tab-messagerie").click();
  await expect(page.getByTestId("settings-panel-messagerie")).toBeVisible();
  await expect(page.getByTestId("settings-panel-general")).toHaveCount(0);
  // 6 espaces dock (Gestion/Projet/IA/Outils/Pilotage/Système) — 4 à la rédaction.
  await expect(page.locator("[data-dock-group]")).toHaveCount(6);
  await page.locator('[data-dock-item="mail"]').click();
  await expect(page.getByText("Comptes non accessibles", { exact: true })).toBeVisible();
  await expect(page.getByText("Connectez votre première boîte Gmail", { exact: true })).toHaveCount(0);
});

test("049 — lecture sûre, génération, brouillon et revue avant envoi (services interceptés)", async ({ page }) => {
  const calls: Array<{ mode?: string; body?: string; confirmed?: boolean; reviewToken?: string; accountId?: string }> = [];
  await page.route("**/api/mail/accounts", route => route.fulfill({ json: ok({ accounts: [account], oauth: { configured: true, reason: null, redirectUri: "http://127.0.0.1/callback" } }) }));
  await page.route("**/api/mail/messages?*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("action") === "labels") return route.fulfill({ json: ok({ messages: [], estimate: 1, account: account.email, labels: [{ id: "INBOX", name: "INBOX", type: "system", unread: 1 }] }) });
    if (url.searchParams.get("action") === "events") return route.fulfill({ json: ok({ events: [{ id: "e1", title: "Point client", start: "2026-11-10T10:00:00+01:00", end: null, location: "Paris", link: "https://calendar.google.com/x" }] }) });
    return route.fulfill({ json: ok(url.searchParams.has("id") ? { ...message, body: "Bonjour\n<script>window.mailInjected=true</script>\nPouvez-vous confirmer le rendez-vous ?", html: '<h2>Titre</h2><p>Bonjour <a href="https://exemple.fr/x" target="_blank" rel="noopener noreferrer nofollow">le lien</a></p> [image : logo]' } : { messages: [message], estimate: 1, account: account.email }) });
  });
  await page.route("**/api/mail/messages", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const input = route.request().postDataJSON();
    await route.fulfill({ json: ok({ [input.op ?? "read"]: "m" }) });
  });
  await page.route("**/api/mail/reply/suggest", route => route.fulfill({ json: ok({ body: "Bonjour Marie, merci pour votre message.", provider: "ollama" }) }));
  await page.route("**/api/mail/reply", async route => {
    const input = route.request().postDataJSON(); calls.push(input);
    if (input.mode === "compose-review") {
      await route.fulfill({ json: ok({ token: "compose-1", to: "marie@exemple.fr", subject: input.subject ?? "Test" }) });
    } else {
      await route.fulfill({ json: ok(input.mode === "review" ? { token: "review-1", to: "marie@example.com", subject: "Re: Préparer notre rendez-vous" } : { id: "draft-1", mode: input.mode }) });
    }
  });
  await page.goto("/");
  await page.locator('[data-dock-item="mail"]').click({ timeout: 45000 });
  await page.getByRole("button", { name: /Préparer notre rendez-vous/ }).click();
  const reader = page.getByRole("main", { name: "Lecture du message" });
  await expect(reader.getByRole("heading", { name: "Titre" })).toBeVisible();
  await expect(reader.getByRole("link", { name: "le lien" })).toHaveAttribute("href", "https://exemple.fr/x");
  await expect(reader.getByRole("link", { name: "le lien" })).toHaveAttribute("target", "_blank");
  await expect(reader).toContainText("[image : logo]");
  expect(await page.evaluate(() => (window as unknown as { mailInjected?: boolean }).mailInjected)).toBeUndefined();
  await reader.getByRole("button", { name: "Texte", exact: true }).click();
  await expect(reader).toContainText("<script>");
  expect(await page.evaluate(() => (window as unknown as { mailInjected?: boolean }).mailInjected)).toBeUndefined();
  await page.getByRole("button", { name: "Répondre", exact: true }).click();
  await page.getByRole("button", { name: "Proposer une réponse avec Ollama" }).click();
  await expect(page.getByLabel("Texte de la réponse")).toHaveValue("Bonjour Marie, merci pour votre message.");
  expect(calls).toHaveLength(0);
  await page.getByRole("button", { name: "Enregistrer le brouillon Gmail" }).click();
  await expect(page.getByRole("status")).toContainText("Rien n’a été envoyé");
  expect(calls[0]).toMatchObject({ accountId: "a", mode: "draft", confirmed: false });
  await page.getByRole("button", { name: "Relire avant envoi" }).click();
  await expect(page.getByRole("region", { name: "Validation de l’envoi" })).toBeVisible();
  expect(calls.every(c => c.mode !== "send")).toBe(true);
  await page.getByLabel("Texte de la réponse").fill("Texte modifié");
  await expect(page.getByRole("region", { name: "Validation de l’envoi" })).toHaveCount(0);
  await page.getByRole("button", { name: "Relire avant envoi" }).click();
  await page.getByRole("button", { name: "Valider et envoyer cette réponse" }).click();
  await expect(page.getByRole("status")).toContainText("Gmail a confirmé");
  expect(calls.filter(c => c.mode === "send")).toEqual([{ accountId: "a", messageId: "m", body: "Texte modifié", mode: "send", confirmed: true, reviewToken: "review-1" }]);
  await page.getByRole("button", { name: "Nouveau message" }).click();
  await page.getByLabel("Destinataires").fill("marie@exemple.fr");
  await page.getByLabel("Objet du nouveau message").fill("Essai CRUD");
  await page.getByLabel("Corps du nouveau message").fill("Bonjour, essai d'envoi.");
  await page.getByRole("button", { name: "Relire avant envoi" }).last().click();
  await expect(page.getByRole("region", { name: "Validation du nouvel envoi" })).toBeVisible();
  await page.getByRole("button", { name: "Valider et envoyer ce message" }).click();
  await expect(page.getByRole("status")).toContainText("Nouveau message envoyé");
  expect(calls.filter(c => c.mode === "compose-send")).toHaveLength(1);
  await page.getByRole("button", { name: "Gérer les comptes" }).click();
  await expect(page.getByTestId("settings-panel-messagerie")).toBeVisible();
});

  test("049 — Mail sans agenda : tri, pièces jointes, nouveau message (services interceptés)", async ({ page }) => {
  await page.route("**/api/mail/accounts", route => route.fulfill({ json: ok({ accounts: [account], oauth: { configured: true, reason: null, redirectUri: "http://127.0.0.1/callback" } }) }));
  await page.route("**/api/mail/messages?*", route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("action") === "labels") return route.fulfill({ json: ok({ messages: [], estimate: 1, account: account.email, labels: [{ id: "INBOX", name: "INBOX", type: "system", unread: 1 }] }) });
    return route.fulfill({ json: ok(url.searchParams.has("id") ? { ...message, body: "Voir pièce jointe.", html: null } : { messages: [message], estimate: 1, account: account.email }) });
  });
  await page.route("**/api/mail/messages", async route => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({ json: ok({ archive: "m" }) });
  });
  await page.goto("/");
  await page.locator('[data-dock-item="mail"]').click({ timeout: 45000 });
  await expect(page.getByLabel("Rechercher dans les mails")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Agenda" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ouvrir l’Agenda" })).toBeVisible();
  await page.getByRole("button", { name: /Préparer notre rendez-vous/ }).click();
  await expect(page.getByText("devis.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Archiver" }).click();
  await expect(page.getByRole("status")).toContainText("Message archivé");
});

test("050 — application Agenda dissociée : liste, création, relecture (services interceptés)", async ({ page }) => {
  await page.route("**/api/mail/accounts", route => route.fulfill({ json: ok({ accounts: [account], oauth: { configured: true, reason: null, redirectUri: "http://127.0.0.1/callback" } }) }));
  await page.route("**/api/calendar?*", route => route.fulfill({ json: ok({ events: [{ id: "e1", title: "Point client ACME", start: "2026-11-10T10:00:00+01:00", end: null, location: "Paris", link: "" }] }) }));
  await page.route("**/api/calendar", async route => {
    if (route.request().method() !== "POST") return route.continue();
    const input = route.request().postDataJSON();
    if (input.op === "create") {
      await route.fulfill({ json: ok({ event: { id: "e2", title: input.title, startAt: input.startAt ?? input.start, endAt: null, location: "", description: null } }) });
    } else if (input.op === "get") {
      await route.fulfill({ json: ok({ event: { id: "e1", title: "Point client ACME", startAt: "2026-11-10T10:00:00+01:00", endAt: null, location: "Paris", description: "Ordre du jour" } }) });
    } else {
      await route.fulfill({ json: ok({ deleted: input.id ?? "e1" }) });
    }
  });
  await page.goto("/");
  await page.locator('[data-dock-item="calendar"]').click({ timeout: 45000 });
  await expect(page.getByTestId("calendar-app")).toBeVisible();
  await expect(page.getByText("Point client ACME")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nouveau rendez-vous" })).toBeVisible();
  await page.getByRole("button", { name: "Nouveau rendez-vous" }).click();
  await page.getByLabel("Titre du rendez-vous").fill("Démo CRM");
  await page.getByLabel("Début", { exact: true }).fill("2026-11-12T10:00");
  await page.getByRole("button", { name: "Créer le rendez-vous" }).click();
  await expect(page.getByRole("status")).toContainText("Rendez-vous créé");
  await page.getByText("Point client ACME").first().click();
  await expect(page.getByRole("heading", { name: "Point client ACME" })).toBeVisible();
});
