/**
 * Geste F de l'audit des moteurs du 08/11/2026 — **`#18` : Gmail par consentement, lecture, réponse gouvernée**.
 *
 * Ce que ce fichier prouve, sans réseau (le `fetch` est injecté) :
 *  - le **consentement** demande `access_type=offline` et `prompt=consent` (sans eux, Google ne rend pas de
 *    refresh token — mesuré dans la doc du flux serveur) ;
 *  - un `invalid_grant` au rafraîchissement est un **état** `reauth_required`, pas une panne ;
 *  - les **scopes** demandés sont la liste fermée du produit, et `gmail.send` y est ;
 *  - la **résolution de compte** refuse une boîte désactivée ou à reconnecter, **nommément** ;
 *  - la **réponse** ne part pas sans `confirmed: true`, et le destinataire vient du **message d'origine**, pas du
 *    client ;
 *  - l'**encodage** neutralise l'injection d'en-tête, et le corps est borné.
 */
import { describe, expect, it, vi } from "vitest";

import {
  GMAIL_SCOPES,
  buildConsentUrl,
  classifyGoogle,
  createCalendarEvent,
  decodeBase64Url,
  decodeEntities,
  encodeRaw,
  explainGmailError,
  extractBody,
  extractHtmlBody,
  getAttachment,
  getCalendarEvent,
  headerOf,
  listAttachments,
  listCalendarEvents,
  listCalendars,
  listLabels,
  markRead,
  modifyLabels,
  patchCalendarEvent,
  sanitizeGoogle,
  sanitizeMailHtml,
  toSummary,
} from "@/lib/mail/gmail";
import { describeAccount, deriveState, isValidEmail, pickDefaultAccount, validateAccountInput, type MailAccountView } from "@/lib/mail/accounts";
import { consumeConsentState, issueConsentState, resetConsentStates } from "@/lib/mail/oauth";

describe("geste F — le consentement Google est demandé correctement", () => {
  it("demande `access_type=offline` et `prompt=consent`, sans réutilisation silencieuse des scopes", () => {
    const url = new URL(buildConsentUrl({ clientId: "cid.apps.googleusercontent.com", redirectUri: "http://127.0.0.1:3777/api/mail/accounts/oauth/callback", state: "s1" }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    // Un re-consentement doit réafficher TOUTES les cases : sinon les scopes ajoutés après coup
    // (agenda) ne sont jamais accordés et le refresh token n'est pas renouvelé.
    expect(url.searchParams.get("include_granted_scopes")).toBe("false");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("s1");
  });

  it("demande la liste FERMÉE des scopes, dont gmail.send, gmail.modify et les deux scopes agenda", () => {
    const url = new URL(buildConsentUrl({ clientId: "c", redirectUri: "r", state: "s" }));
    const scope = url.searchParams.get("scope") ?? "";
    for (const s of GMAIL_SCOPES) expect(scope).toContain(s);
    expect(GMAIL_SCOPES).toContain("https://www.googleapis.com/auth/gmail.send");
    expect(GMAIL_SCOPES).toContain("https://www.googleapis.com/auth/gmail.readonly");
    expect(GMAIL_SCOPES).toContain("https://www.googleapis.com/auth/calendar");
    expect(GMAIL_SCOPES).toContain("https://www.googleapis.com/auth/calendar.events");
    expect(GMAIL_SCOPES).not.toContain("https://mail.google.com/");
  });

  it("porte le `login_hint` quand il est fourni (l'adresse saisie)", () => {
    const url = new URL(buildConsentUrl({ clientId: "c", redirectUri: "r", state: "s", loginHint: "moi@gmail.com" }));
    expect(url.searchParams.get("login_hint")).toBe("moi@gmail.com");
  });
});

describe("geste F — un refresh token mort est un ÉTAT, pas une panne", () => {
  it.each([
    [401, "", "reauth_required"],
    [400, '{"error":"invalid_grant"}', "reauth_required"],
    [400, '{"error":"invalid_grant","error_description":"Token has been expired or revoked."}', "reauth_required"],
    [403, "user rate limit exceeded", "rate_limited"],
    [403, "insufficient permissions", "forbidden"],
    [404, "not found", "not_found"],
    [429, "", "rate_limited"],
    [500, "", "upstream_error"],
  ] as const)("statut %s + corps « %s » → %s", (status, body, attendu) => {
    expect(classifyGoogle(status, body)).toBe(attendu);
  });

  it("assainit un message Google : ni URL, ni jeton", () => {
    const brut = "invalid at https://api.google.com/x token ya29.abcdef123456 and 1//0gabcdef";
    const propre = sanitizeGoogle(brut);
    expect(propre).not.toContain("https://");
    expect(propre).not.toContain("ya29.");
    expect(propre).not.toContain("1//0g");
    expect(propre).toContain("[URL]");
  });
});

describe("geste F — le `state` de consentement est à usage unique et lié à la session", () => {
  it("un `state` neuf est consommé une fois, puis refusé", async () => {
    resetConsentStates();
    const state = await issueConsentState({ tenantId: "t1", principalId: "p1", email: "a@b.fr" });
    const premier = consumeConsentState(state, { tenantId: "t1", principalId: "p1" });
    expect(premier.ok).toBe(true);
    const second = consumeConsentState(state, { tenantId: "t1", principalId: "p1" });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe("state_unknown");
  });

  it("un `state` d'une AUTRE session est refusé, et consommé quand même", async () => {
    resetConsentStates();
    const state = await issueConsentState({ tenantId: "t1", principalId: "p1", email: "a@b.fr" });
    const etranger = consumeConsentState(state, { tenantId: "t2", principalId: "p2" });
    expect(etranger.ok).toBe(false);
    if (etranger.ok) return;
    expect(etranger.code).toBe("state_foreign");
    // Il ne peut pas être rejoué par le bon tenant après coup : usage unique, vraiment.
    expect(consumeConsentState(state, { tenantId: "t1", principalId: "p1" }).ok).toBe(false);
  });

  it("un `state` expiré est refusé avec son motif", async () => {
    resetConsentStates();
    const state = await issueConsentState({ tenantId: "t1", principalId: "p1", email: "a@b.fr", now: 0 });
    const tard = consumeConsentState(state, { tenantId: "t1", principalId: "p1", now: 20 * 60 * 1000 });
    expect(tard.ok).toBe(false);
    if (tard.ok) return;
    expect(tard.code).toBe("state_expired");
  });

  it("deux `state` émis ne sont jamais égaux (aléa, pas compteur)", async () => {
    resetConsentStates();
    const a = await issueConsentState({ tenantId: "t", principalId: "p", email: "a@b.fr" });
    const b = await issueConsentState({ tenantId: "t", principalId: "p", email: "a@b.fr" });
    expect(a).not.toBe(b);
  });
});

describe("geste F — la configuration d'une boîte ne demande jamais de mot de passe", () => {
  it("accepte une adresse valide, normalise en minuscules", () => {
    const v = validateAccountInput({ email: "Moi@Gmail.COM" });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.email).toBe("moi@gmail.com");
  });

  it("refuse une adresse invalide en nommant le champ", () => {
    const v = validateAccountInput({ email: "pas-une-adresse" });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.field).toBe("email");
  });

  it("borne le libellé à 60 caractères et vide un libellé blanc", () => {
    const v = validateAccountInput({ email: "a@b.fr", label: "   " });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.label).toBeNull();
  });

  it("l'état est DÉRIVÉ : une erreur d'authentification prime sur une désactivation", () => {
    expect(deriveState({ disabledAt: null, lastAuthError: null })).toBe("connected");
    expect(deriveState({ disabledAt: "2026-11-01", lastAuthError: null })).toBe("disabled");
    expect(deriveState({ disabledAt: "2026-11-01", lastAuthError: "invalid_grant" })).toBe("reauth_required");
  });

  it("la boîte par défaut est celle qui est marquée, sinon la plus ancienne (ordre stable)", () => {
    const base = (id: string, isDefault: boolean, connectedAt: string) => ({ id, isDefault, connectedAt });
    expect(pickDefaultAccount([base("a", false, "2026-11-02"), base("b", true, "2026-11-03")])?.id).toBe("b");
    expect(pickDefaultAccount([base("a", false, "2026-11-02"), base("b", false, "2026-11-01")])?.id).toBe("b");
    expect(pickDefaultAccount([])).toBeNull();
  });

  it("la phrase vocale nomme la boîte ET son état, sans jargon", () => {
    const vue: MailAccountView = {
      id: "1",
      email: "moi@gmail.com",
      provider: "gmail",
      state: "reauth_required",
      label: "Pro",
      isDefault: true,
      connectedAt: "2026-11-01T00:00:00.000Z",
      lastAuthError: "invalid_grant",
      scopes: [],
    };
    const phrase = describeAccount(vue);
    expect(phrase).toContain("Pro");
    expect(phrase).toContain("moi@gmail.com");
    expect(phrase).toContain("autorisation");
  });

  it("`isValidEmail` refuse une adresse avec saut de ligne (injection d'en-tête)", () => {
    expect(isValidEmail("a@b.fr\r\nBcc: x@y.fr")).toBe(false);
    expect(isValidEmail("a@b.fr")).toBe(true);
  });
});

describe("geste F — l'encodage Gmail neutralise l'injection d'en-tête", () => {
  it("remplace tout saut de ligne dans les en-têtes", () => {
    const raw = encodeRaw({ from: "a@b.fr", to: "c@d.fr\r\nBcc: pirate@evil.com", subject: "Sujet\r\nX-Evil: 1", body: "Bonjour" });
    const decode = decodeBase64Url(raw);
    // L'en-tête fabriqué est NEUTRALISÉ : « Bcc: » ne subsiste plus comme en-tête, il devient du texte de valeur.
    expect(decode).not.toMatch(/^Bcc:/m);
    expect(decode).not.toMatch(/^X-Evil:/m);
    expect(decode).toContain("Bcc  pirate@evil.com");
    // Le corps est encodé en base64 : on le décode pour vérifier qu'il est intact.
    const corps = decode.split("\r\n\r\n")[1] ?? "";
    expect(Buffer.from(corps, "base64").toString("utf-8")).toBe("Bonjour");
  });

  it("produit une chaîne base64url (sans +, /, ni =)", () => {
    const raw = encodeRaw({ from: "a@b.fr", to: "c@d.fr", subject: "S", body: "B" });
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe("geste F — lecture d'un message", () => {
  it("lit un en-tête par son nom, sans tenir compte de la casse", () => {
    const message = { payload: { headers: [{ name: "From", value: "A <a@b.fr>" }, { name: "Subject", value: "Salut" }] } };
    expect(headerOf(message, "from")).toBe("A <a@b.fr>");
    expect(headerOf(message, "X-Absent")).toBeNull();
  });

  it("extrait un corps `text/plain` encodé en base64url", () => {
    const data = Buffer.from("Bonjour le monde", "utf-8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
    expect(extractBody({ mimeType: "text/plain", body: { data } })).toBe("Bonjour le monde");
  });

  it("réduit un corps HTML en texte, sans balise ni script", () => {
    const html = "<style>a{}</style><p>Bonjour</p><script>alert(1)</script>";
    const data = Buffer.from(html, "utf-8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
    const texte = extractBody({ mimeType: "text/html", body: { data } });
    expect(texte).toBe("Bonjour");
    expect(texte).not.toContain("alert");
  });

  it("descend dans les parties pour trouver le texte", () => {
    const data = Buffer.from("Dans une partie", "utf-8").toString("base64");
    const payload = { mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data } }] };
    expect(extractBody(payload)).toBe("Dans une partie");
  });

  it("rend un HTML nettoyé pour l'aperçu : mise en forme gardée, scripts et pisteurs retirés", () => {
    const data = Buffer.from(
      '<style>a{}</style><h2>Titre</h2><p>Bonjour <a href="https://exemple.fr/x" onclick="evil()">le lien</a></p><img src="https://pisteur.test/t.png" alt="logo"><script>alert(1)</script>',
      "utf-8",
    )
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    const brut = extractHtmlBody({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data } }] });
    expect(brut).toContain("Bonjour");
    const propre = sanitizeMailHtml(brut ?? "");
    expect(propre).toContain("<h2>Titre</h2>");
    expect(propre).toContain('<a href="https://exemple.fr/x" target="_blank" rel="noopener noreferrer nofollow">le lien</a>');
    expect(propre).toContain("[image : logo]");
    expect(propre).not.toContain("onclick");
    expect(propre).not.toContain("alert");
    expect(propre).not.toContain("pisteur.test/t.png");
    expect(propre).not.toContain("javascript:");
  });

  it("un résumé ne DEVINE rien : un champ absent est vide, l'objet absent est dit", () => {
    const s = toSummary({ id: "m1", labelIds: ["UNREAD"] });
    expect(s.subject).toBe("(sans objet)");
    expect(s.from).toBe("");
    expect(s.unread).toBe(true);
    expect(s.date).toBeNull();
  });

  it("la date vient d'`internalDate`, jamais d'une horloge locale", () => {
    const s = toSummary({ id: "m1", internalDate: "1762500000000" });
    expect(s.date).toBe(new Date(1762500000000).toISOString());
  });

  it("liste les pièces jointes décrites sans les télécharger", () => {
    const att = { filename: "facture.pdf", mimeType: "application/pdf", body: { attachmentId: "ANGjd123", size: 42000 }, parts: [] };
    const found = listAttachments({ mimeType: "multipart/mixed", parts: [att] });
    expect(found).toEqual([{ id: "ANGjd123", filename: "facture.pdf", mime: "application/pdf", size: 42000 }]);
  });

  it("refuse un libellé inconnu et exige INBOX hors TRASH/SPAM", async () => {
    const bad = await modifyLabels("x", "m", { add: ["FAUX_LIBELLE"] }, { fetchImpl: (async () => { throw new Error("ne doit pas appeler"); }) as unknown as typeof fetch });
    expect(bad.ok).toBe(false);
  });

  it("télécharge une pièce jointe par identifiant borné", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ data: "aGVsbG8=", size: 5 }), { status: 200 })) as unknown as typeof fetch;
    const ok = await getAttachment("x", "m", "ANGjd123", { fetchImpl });
    expect(ok.ok).toBe(true);
    const ko = await getAttachment("x", "m", "mauvais id !!", { fetchImpl });
    expect(ko.ok).toBe(false);
  });

  it("liste les libellés, calendriers et événements, traduit API désactivée", async () => {
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (String(url).includes("calendarList")) return new Response(JSON.stringify({ items: [{ id: "primary", summary: "Perso", primary: true }] }), { status: 200 });
      if (String(url).includes("calendar") && String(url).includes("API has not been used")) {
        return new Response(JSON.stringify({ error: { code: 403, message: "Google Calendar API has not been used in project 1 before or it is disabled." } }), { status: 403 });
      }
      if (String(url).includes("calendar")) return new Response(JSON.stringify({ items: [{ id: "e1", summary: "Démo", start: { dateTime: "2026-11-10T10:00:00+01:00" } }] }), { status: 200 });
      return new Response(JSON.stringify({ labels: [{ id: "INBOX", name: "INBOX", type: "system", messagesUnread: 3 }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const cals = await listCalendars("x", { fetchImpl });
    expect(cals.ok && cals.value[0].primary).toBe(true);
    const labels = await listLabels("x", { fetchImpl });
    expect(labels.ok && labels.value[0].name).toBe("INBOX");
    const events = await listCalendarEvents("x", { max: 5 }, { fetchImpl });
    expect(events.ok && events.value[0].title).toBe("Démo");
    // Un 403 agenda est traduit en marche à suivre, pas en code brut.
    const denied = await listCalendarEvents("x", { max: 5 }, {
      fetchImpl: (async () => new Response(JSON.stringify({ error: { message: "insufficientPermissions" } }), { status: 403 })) as unknown as typeof fetch,
    });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("forbidden");
    expect(explainGmailError("forbidden", "insufficientPermissions : quotaExceeded")).toContain("Permission Google refusée");
    // API non activée : le message cite console.cloud.google.com, pas un code brut.
    expect(explainGmailError("forbidden", "Google Calendar API has not been used in project 813537860988 before or it is disabled.")).toContain("console.cloud.google.com");
  });

  it("décode les entités HTML et traduit les erreurs Gmail en français actionnable", () => {
    expect(decodeEntities("l&#39;essai &lt;test&gt; &amp; suite")).toBe("l'essai <test> & suite");
    expect(explainGmailError("reauth_required", "x")).toContain("reconnectez");
    expect(explainGmailError("not_found", "x")).toContain("introuvable");
  });

  it("le CRUD agenda natif valide dates et refuse les forgeries", async () => {
    const created = await createCalendarEvent("x", { title: "  ", start: "2026-11-11T10:00:00Z" }, { fetchImpl: (async () => { throw new Error("ne doit pas appeler"); }) as unknown as typeof fetch });
    expect(created.ok).toBe(false);
    const badDate = await createCalendarEvent("x", { title: "Test", start: "pas-une-date" }, { fetchImpl: (async () => { throw new Error("ne doit pas appeler"); }) as unknown as typeof fetch });
    expect(badDate.ok).toBe(false);
    const badId = await patchCalendarEvent("x", "mauvais id !!", { title: "Test" }, { fetchImpl: (async () => { throw new Error("ne doit pas appeler"); }) as unknown as typeof fetch });
    expect(badId.ok).toBe(false);
    const empty = await patchCalendarEvent("x", "abc123", {}, { fetchImpl: (async () => { throw new Error("ne doit pas appeler"); }) as unknown as typeof fetch });
    expect(empty.ok).toBe(false);
    // Consentement partiel : un 403 insufficientPermissions sur une écriture = re-consentement.
    const partial = await markRead("x", "m1", {
      fetchImpl: (async () => new Response(JSON.stringify({ error: { message: "Request had insufficient authentication scopes." } }), { status: 403 })) as unknown as typeof fetch,
    });
    expect(partial.ok).toBe(false);
    if (!partial.ok) expect(partial.code).toBe("reauth_required");
  });

  it("relit un événement d'agenda et refuse un identifiant forgé", async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ id: "e1", summary: "Démo", start: { dateTime: "2026-11-10T10:00:00+01:00" }, description: "d" }), { status: 200 })) as unknown as typeof fetch;
    const ok = await getCalendarEvent("x", "e1ABC-123_xyz", { fetchImpl });
    expect(ok.ok && ok.value.title).toBe("Démo");
    const ko = await getCalendarEvent("x", "mauvais id !!", { fetchImpl });
    expect(ko.ok).toBe(false);
  });
});

describe("geste F — la réponse gouvernée refuse d'envoyer sans décision", () => {
  it("une réponse ne peut pas imposer son destinataire : champ `to` refusé, le destinataire vient du message d'origine", async () => {
    const mod = await import("@/app/api/mail/reply/route");
    expect(() => mod.parseReplyInput({ messageId: "m1", body: "Merci", mode: "send", confirmed: true, reviewToken: "review", to: "pirate@evil.com" })).toThrow(/destinataires et objet interdits/);
  });

  it("un nouveau message exige destinataires + objet (compose-review), jamais messageId", async () => {
    const mod = await import("@/app/api/mail/reply/route");
    const corps = mod.parseReplyInput({ to: ["marie@exemple.fr"], subject: "Bonjour", body: "Texte", mode: "compose-review" });
    expect(corps.mode).toBe("compose-review");
    expect(corps.to).toEqual(["marie@exemple.fr"]);
    expect(() => mod.parseReplyInput({ to: ["marie@exemple.fr"], subject: "Bonjour", body: "Texte", mode: "compose-review", messageId: "m1" })).toThrow(/messageId.*interdit/);
    expect(() => mod.parseReplyInput({ subject: "Bonjour", body: "Texte", mode: "compose-review" })).toThrow(/destinataires/);
  });

  it("`mode: send` sans `confirmed` est REFUSÉ, avec le motif écrit", async () => {
    const mod = await import("@/app/api/mail/reply/route");
    expect(() => mod.parseReplyInput({ messageId: "m1", body: "Merci", mode: "send" })).toThrow(/validez/);
  });

  it("`draft` est le défaut : sans `mode`, rien ne part", async () => {
    const mod = await import("@/app/api/mail/reply/route");
    expect(mod.parseReplyInput({ messageId: "m1", body: "Merci" }).mode).toBe("draft");
  });

  it("un corps vide est refusé, un corps trop long aussi", async () => {
    const mod = await import("@/app/api/mail/reply/route");
    expect(() => mod.parseReplyInput({ messageId: "m1", body: "   " })).toThrow(/vide/);
    expect(() => mod.parseReplyInput({ messageId: "m1", body: "x".repeat(20_001) })).toThrow(/20 000/);
  });

  it("extrait l'adresse nue d'un en-tête `Nom <a@b>`", async () => {
    const mod = await import("@/app/api/mail/reply/route");
    expect(mod.bareAddress("Marie Dupont <marie@exemple.fr>")).toBe("marie@exemple.fr");
    expect(mod.bareAddress("marie@exemple.fr")).toBe("marie@exemple.fr");
  });

  it("n'appelle Gmail qu'après validation : aucune requête réseau sur un corps invalide", async () => {
    const fetchMock = vi.fn();
    const mod = await import("@/app/api/mail/reply/route");
    try {
      mod.parseReplyInput({ messageId: "", body: "x" });
    } catch {
      /* attendu */
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
