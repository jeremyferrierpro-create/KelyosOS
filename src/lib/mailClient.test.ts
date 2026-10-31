/**
 * Feature 022 / P057 — T022 : tests du client PUR `mailClient`.
 *
 * Ce que ni les modules purs ni les routes ne peuvent voir, dans l'ordre de gravité :
 *   1. **Un refus n'est jamais un vide.** Une `401`, une `403` de portée, une `409` de transition ou
 *      un corps non JSON lèvent une `MailClientError` portant le code machine, le MESSAGE SERVEUR
 *      TEL QUEL et le `correlationId`. Rendre `[]` présenterait « rien à envoyer » comme un constat
 *      alors que c'est une panne (FR-015) ;
 *   2. **L'écran n'a pas le mot « envoyé ».** Le libellé projeté est celui de `MAIL_STATE_LABELS`, la
 *      table du SERVEUR — le test la compare par identité, et vérifie qu'aucun libellé ne promet un
 *      envoi ;
 *   3. **L'état se recalcule avec la fonction du serveur** (`deriveState`, `canDispatch`) et l'écart
 *      est DIT (`stateMatch`) : deux implémentations d'un même cycle pourraient se contredire ;
 *   4. **Rien n'est deviné ni pré-arrondi** : un identifiant non-UUID et une décision inconnue sont
 *      refusés AVANT l'appel (aucune requête ne part), et `windowMs` traverse TEL QUEL parce que le
 *      juge est le serveur ;
 *   5. **Aucun module de serveur dans le bundle** — invariant scanné sur le source, parce qu'un
 *      `import` de `repository` ne rougit dans aucun des tests ci-dessus.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAIL_FETCH_LIMIT,
  MailClientError,
  clampLimit,
  composeFromDocument,
  decideMail,
  dispatchMail,
  dispatchUrl,
  fetchMailQueue,
  itemUrl,
  listUrl,
  toGovernedMail,
  withinRouteLimit,
} from "./mailClient";
import { MAX_LIST, MAIL_STATE_LABELS, SMTP_NOT_CONFIGURED } from "@/lib/mail/limits";
import { PAGINATION_MAX_LIMIT } from "@/lib/kernel/contracts";

const MSG = "33333333-3333-4333-8333-333333333333";
const DOC = "44444444-4444-4444-8444-444444444444";
const NOW = new Date("2026-10-29T12:00:00.000Z");
const FUTURE = "2026-10-29T13:00:00.000Z";
const PAST = "2026-10-29T11:00:00.000Z";

/** Une demande d'envoi telle que la route la rend (`MailRow` complet, `state` dérivé). */
function mailJson(overrides: Record<string, unknown> = {}) {
  return {
    id: MSG,
    documentId: DOC,
    toEmail: "client@exemple.fr",
    toName: "Client Épreuve",
    subject: "Devis DE-2026-0007 — récapitulatif (1\u202f234,56 EUR)",
    body: "Bonjour Client Épreuve,\n\nVoici le récapitulatif du devis DE-2026-0007.",
    storedState: "approval_required",
    state: "approval_required",
    errorCode: null,
    providerMessageId: null,
    attempts: 0,
    expiresAt: FUTURE,
    decidedAt: null,
    decidedBy: null,
    createdAt: "2026-10-29T11:30:00.000Z",
    updatedAt: "2026-10-29T11:30:00.000Z",
    ...overrides,
  };
}

function queueJson(overrides: Record<string, unknown> = {}) {
  return {
    messages: [mailJson()],
    count: 1,
    truncated: false,
    transport: { status: "blocked", missing: ["KELYOS_SMTP_HOST", "KELYOS_SMTP_PORT"] },
    limit: MAIL_FETCH_LIMIT,
    ...overrides,
  };
}

/** La signature du faux : celle d'un `fetch`, pour que `mock.calls` reste un couple (url, options). */
type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

function respond(data: unknown, status = 200, correlationId = "corr-x") {
  return vi.fn<FetchFn>(async () =>
    new Response(JSON.stringify({ ok: status < 400, data, correlationId }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function refuse(code: string, message: string, status: number, details?: unknown, correlationId = "corr-refus") {
  return vi.fn<FetchFn>(async () =>
    new Response(JSON.stringify({ ok: false, error: { code, message, details }, correlationId }), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
}

function callsOf(fn: ReturnType<typeof respond>) {
  return fn.mock.calls.map((c) => ({ url: String(c[0]), init: c[1] as RequestInit | undefined }));
}

/** Le source du client, pour les invariants qui ne testent pas un comportement. */
function clientSource(): string {
  return readFileSync(fileURLToPath(new URL("./mailClient.ts", import.meta.url)), "utf8");
}

afterEach(() => vi.unstubAllGlobals());

// ---------------------------------------------------------------- 1. URLs et identifiants

describe("une seule fabrique d'URL, et l'identifiant jugé AVANT l'appel", () => {
  it("la borne demandée reste sous les deux bornes du serveur (MAX_LIST et la route)", () => {
    expect(MAIL_FETCH_LIMIT).toBeLessThanOrEqual(Math.min(MAX_LIST, PAGINATION_MAX_LIMIT));
    expect(withinRouteLimit(Math.min(MAX_LIST, PAGINATION_MAX_LIMIT))).toBe(true);
    expect(withinRouteLimit(Math.min(MAX_LIST, PAGINATION_MAX_LIMIT) + 1)).toBe(false);
    expect(withinRouteLimit(0)).toBe(false);
  });

  it("`clampLimit` ramène dans la borne sans jamais inventer zéro", () => {
    expect(clampLimit(0)).toBe(1);
    expect(clampLimit(-5)).toBe(1);
    expect(clampLimit(10_000)).toBe(MAIL_FETCH_LIMIT);
    expect(clampLimit(Number.NaN)).toBe(MAIL_FETCH_LIMIT);
    expect(clampLimit(3.7)).toBe(3);
  });

  it("`listUrl` porte la borne CLAMPÉE, jamais la valeur brute", () => {
    expect(listUrl()).toBe(`/api/mail?limit=${MAIL_FETCH_LIMIT}`);
    expect(listUrl(0)).toBe("/api/mail?limit=1");
  });

  it("un identifiant non-UUID est refusé AVANT toute requête", () => {
    const spy = respond(queueJson());
    vi.stubGlobal("fetch", spy);
    expect(() => itemUrl("pas-un-uuid")).toThrow(MailClientError);
    expect(() => dispatchUrl("../../etc/passwd")).toThrow(/Identifiant de message illisible/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("`dispatchUrl` dérive de `itemUrl` : une seule écriture du chemin", () => {
    expect(dispatchUrl(MSG)).toBe(`${itemUrl(MSG)}/dispatch`);
    expect(dispatchUrl(MSG)).toBe(`/api/mail/${MSG}/dispatch`);
  });
});

// ---------------------------------------------------------------- 2. Un refus n'est pas un vide

describe("refus typés — le message du runtime traverse intact", () => {
  it("401 : l'erreur porte code, message et correlationId — jamais une file vide", async () => {
    vi.stubGlobal("fetch", refuse("unauthorized", "Session absente ou expirée.", 401));
    await expect(fetchMailQueue(10, NOW)).rejects.toMatchObject({
      name: "MailClientError",
      code: "unauthorized",
      status: 401,
      message: "Session absente ou expirée.",
      correlationId: "corr-refus",
    });
  });

  it("403 de portée : le motif du serveur est conservé MOT POUR MOT", async () => {
    const reason = "Portée mail:read absente pour ce principal.";
    vi.stubGlobal("fetch", refuse("forbidden", reason, 403));
    const err = await fetchMailQueue(10, NOW).catch((e) => e);
    expect(err).toBeInstanceOf(MailClientError);
    expect(err.message).toBe(reason);
    expect(err.status).toBe(403);
  });

  it("409 de composition : le code du DOMAINE et son motif arrivent tels quels (FR-015)", async () => {
    const reason = "Le contact « Client Épreuve » n'a pas d'adresse e-mail : renseigne-la dans le CRM avant de composer.";
    vi.stubGlobal("fetch", refuse("conflict", reason, 409, { code: "no_recipient" }));
    const err = await composeFromDocument(DOC, undefined, NOW).catch((e) => e);
    expect(err.message).toBe(reason);
    expect(err.status).toBe(409);
    expect(err.details).toEqual({ code: "no_recipient" });
  });

  it("503 transport : la décision n'est pas consumée, et l'écran le lit dans le message", async () => {
    const reason =
      "La configuration SMTP est complète, mais aucun transport n'est branché : la liste d'états ne " +
      "porte pas encore « sent », donc une expédition ne peut pas être enregistrée honnêtement.";
    vi.stubGlobal("fetch", refuse("unavailable", reason, 503));
    const err = await dispatchMail(MSG, NOW).catch((e) => e);
    expect(err.code).toBe("unavailable");
    expect(err.status).toBe(503);
    expect(err.message).toBe(reason);
  });

  it("corps non JSON (proxy, page HTML) : refuse, ne rend jamais « file vide »", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>502 Bad Gateway</html>", { status: 502 })));
    const err = await fetchMailQueue(10, NOW).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.status).toBe(502);
  });

  it("runtime injoignable : `network` et status 0 — un échec de transport n'est pas un état du tenant", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    const err = await fetchMailQueue(10, NOW).catch((e) => e);
    expect(err.code).toBe("network");
    expect(err.status).toBe(0);
  });

  it("enveloppe `ok:true` sans `data` : `invalid_response`, pas une file vide", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: true, correlationId: "c" }), { status: 200 })),
    );
    await expect(fetchMailQueue(10, NOW)).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// ---------------------------------------------------------------- 3. Vocabulaire et dérivation

describe("le vocabulaire vient du serveur, et l'état servi se contrôle", () => {
  it("le libellé est celui de la table du serveur — comparé par IDENTITÉ, pas recopié", () => {
    const pending = toGovernedMail(mailJson(), NOW);
    expect(pending.label).toBe(MAIL_STATE_LABELS.approval_required);
    const expired = toGovernedMail(mailJson({ state: "expired", expiresAt: PAST }), NOW);
    expect(expired.label).toBe(MAIL_STATE_LABELS.expired);
  });

  it("aucun libellé ne promet un envoi : le mot « envoyé » n'existe pas dans la table", () => {
    // L'écran ne doit pas pouvoir dire qu'un message est parti : aucun fournisseur n'existe, et la
    // liste fermée des états ne porte pas `sent` (mandat §11.3 — ne pas vendre une simulation).
    const labels = Object.values(MAIL_STATE_LABELS).join(" | ");
    expect(labels).not.toMatch(/envoy[ée]e?s?\b/i);
  });

  it("`stateMatch` est vrai quand l'état servi suit la règle du serveur", () => {
    expect(toGovernedMail(mailJson(), NOW).stateMatch).toBe(true);
    expect(toGovernedMail(mailJson({ state: "expired", expiresAt: PAST }), NOW).stateMatch).toBe(true);
  });

  it("`stateMatch` est FAUX quand le serveur rend un état que `deriveState` ne déduit pas", () => {
    // Un `approved` dont la fenêtre est passée : la fonction du serveur dit `expired`. L'écart se
    // montre au lieu d'être rabattu en silence sur l'un des deux.
    const incoherent = toGovernedMail(mailJson({ storedState: "approved", state: "approved", expiresAt: PAST }), NOW);
    expect(incoherent.state).toBe("approved");
    expect(incoherent.stateMatch).toBe(false);
  });

  it("`smtpBlocked` dit le blocage MESURÉ, et ne le confond pas avec un autre motif", () => {
    const blocked = toGovernedMail(mailJson({ storedState: "blocked", state: "blocked", errorCode: SMTP_NOT_CONFIGURED }), NOW);
    expect(blocked.smtpBlocked).toBe(true);
    // Un `blocked` déjà décidé sans motif n'est pas « aucun fournisseur » : il ne s'affiche pas comme tel.
    expect(toGovernedMail(mailJson({ storedState: "blocked", state: "blocked" }), NOW).smtpBlocked).toBe(false);
    expect(toGovernedMail(mailJson(), NOW).smtpBlocked).toBe(false);
  });

  it("`dispatchable` suit `canDispatch` du serveur : une proposition, pas une autorisation", () => {
    expect(toGovernedMail(mailJson(), NOW).dispatchable).toBe(false); // jamais décidé
    expect(toGovernedMail(mailJson({ storedState: "approved", state: "approved" }), NOW).dispatchable).toBe(true);
    expect(toGovernedMail(mailJson({ storedState: "approved", state: "expired", expiresAt: PAST }), NOW).dispatchable).toBe(false);
    expect(toGovernedMail(mailJson({ storedState: "rejected", state: "rejected" }), NOW).dispatchable).toBe(false);
    expect(
      toGovernedMail(mailJson({ storedState: "blocked", state: "blocked", errorCode: SMTP_NOT_CONFIGURED }), NOW).dispatchable,
    ).toBe(false);
  });

  it.each([
    ["storedState", "sent"],
    ["state", "sent"],
    ["errorCode", "provider_rejected"],
  ] as const)("%s « %s » hors liste fermée : refus typé nommant la valeur", async (field, value) => {
    vi.stubGlobal("fetch", respond(queueJson({ messages: [mailJson({ [field]: value })] })));
    const err = await fetchMailQueue(10, NOW).catch((e) => e);
    expect(err).toBeInstanceOf(MailClientError);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain(String(value));
  });

  it("un identifiant de message mal formé se refuse, il ne devient pas un chemin", () => {
    expect(() => toGovernedMail(mailJson({ id: "msg-1" }), NOW)).toThrow(/identifiant lisible/);
  });

  it("un horodatage illisible se refuse, il ne devient pas `null`", () => {
    expect(() => toGovernedMail(mailJson({ expiresAt: "hier" }), NOW)).toThrow(/expiresAt/);
    expect(() => toGovernedMail(mailJson({ updatedAt: "hier" }), NOW)).toThrow(/updatedAt/);
  });

  it("un nombre de tentatives non entier ou négatif n'est pas un compteur", () => {
    expect(() => toGovernedMail(mailJson({ attempts: 1.5 }), NOW)).toThrow(/attempts/);
    expect(() => toGovernedMail(mailJson({ attempts: -1 }), NOW)).toThrow(/négatif/);
  });

  it("un destinataire ou un objet vide n'est pas affichable : refus, jamais une chaîne creuse", () => {
    expect(() => toGovernedMail(mailJson({ toEmail: "" }), NOW)).toThrow(/toEmail/);
    expect(() => toGovernedMail(mailJson({ subject: "" }), NOW)).toThrow(/subject/);
  });
});

// ---------------------------------------------------------------- 4. Lecture de la file

describe("la file : la borne et la troncature sont RELUES de la réponse", () => {
  it("le verdict de transport est projeté, et `missing` nomme les clés", async () => {
    vi.stubGlobal("fetch", respond(queueJson()));
    const queue = await fetchMailQueue(10, NOW);
    expect(queue.transport).toEqual({ status: "blocked", missing: ["KELYOS_SMTP_HOST", "KELYOS_SMTP_PORT"] });
    expect(queue.countMatch).toBe(true);
    expect(queue.truncated).toBe(false);
    expect(queue.messages[0].label).toBe(MAIL_STATE_LABELS.approval_required);
  });

  it("`configured` est rendu SANS aucune valeur de configuration", async () => {
    vi.stubGlobal("fetch", respond(queueJson({ transport: { status: "configured" } })));
    const queue = await fetchMailQueue(10, NOW);
    expect(queue.transport).toEqual({ status: "configured" });
    expect(JSON.stringify(queue)).not.toMatch(/hasPassword|KELYOS_SMTP_PASSWORD/);
  });

  it("un `blocked` sans clé manquante est une panne, pas un écran : il se refuse", async () => {
    vi.stubGlobal("fetch", respond(queueJson({ transport: { status: "blocked", missing: [] } })));
    await expect(fetchMailQueue(10, NOW)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("un verdict de transport inconnu du code se refuse", async () => {
    vi.stubGlobal("fetch", respond(queueJson({ transport: { status: "degraded" } })));
    const err = await fetchMailQueue(10, NOW).catch((e) => e);
    expect(err.message).toContain("degraded");
  });

  it("`limit` est celui que le SERVEUR a appliqué, pas celui demandé", async () => {
    vi.stubGlobal("fetch", respond(queueJson({ limit: 7 })));
    const queue = await fetchMailQueue(50, NOW);
    expect(queue.limit).toBe(7);
    expect(callsOf(vi.mocked(globalThis.fetch as FetchFn))[0].url).toBe("/api/mail?limit=50");
  });

  it("un compte annoncé qui ne correspond pas aux lignes est DIT, pas corrigé en silence", async () => {
    vi.stubGlobal("fetch", respond(queueJson({ count: 3 })));
    const queue = await fetchMailQueue(10, NOW);
    expect(queue.count).toBe(3);
    expect(queue.messages).toHaveLength(1);
    expect(queue.countMatch).toBe(false);
  });

  it("une liste absente se refuse : `[]` se lirait « rien à envoyer »", async () => {
    vi.stubGlobal("fetch", respond({ count: 0, truncated: false, transport: { status: "configured" } }));
    await expect(fetchMailQueue(10, NOW)).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// ---------------------------------------------------------------- 5. Composition et décisions

describe("composer : le devis est désigné par un UUID, et rien d'autre ne traverse", () => {
  it("un `documentId` non-UUID est refusé AVANT toute requête", async () => {
    const spy = respond({ message: mailJson(), created: true });
    vi.stubGlobal("fetch", spy);
    await expect(composeFromDocument("", undefined, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(composeFromDocument("devis-1", undefined, NOW)).rejects.toMatchObject({ code: "invalid_input" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("le corps ne porte QUE le devis (et la fenêtre si elle est demandée)", async () => {
    vi.stubGlobal("fetch", respond({ message: mailJson(), created: true }));
    await composeFromDocument(DOC, undefined, NOW);
    const body = JSON.parse(String(callsOf(vi.mocked(globalThis.fetch as FetchFn))[0].init?.body));
    expect(body).toEqual({ documentId: DOC });
    // Ni destinataire, ni objet, ni état : ces champs n'ont aucun chemin vers une colonne.
    expect(body).not.toHaveProperty("to");
    expect(body).not.toHaveProperty("subject");
    expect(body).not.toHaveProperty("state");
  });

  it("`windowMs` traverse TEL QUEL, même hors bornes : le juge est le serveur", async () => {
    vi.stubGlobal("fetch", respond({ message: mailJson(), created: true }));
    await composeFromDocument(DOC, 1, NOW); // 1 ms : hors bornes, et pourtant transmis
    const body = JSON.parse(String(callsOf(vi.mocked(globalThis.fetch as FetchFn))[0].init?.body));
    expect(body.windowMs).toBe(1);
  });

  it("`created: false` est un fait, pas une erreur : une demande vivante existait déjà (FR-013)", async () => {
    vi.stubGlobal("fetch", respond({ message: mailJson(), created: false }));
    const result = await composeFromDocument(DOC, undefined, NOW);
    expect(result.created).toBe(false);
    expect(result.message.id).toBe(MSG);
  });
});

describe("décider : deux gestes, aucun troisième", () => {
  it("une action inconnue est refusée AVANT toute requête", async () => {
    const spy = respond({ message: mailJson(), action: "approve" });
    vi.stubGlobal("fetch", spy);
    // @ts-expect-error — un troisième verbe n'existe pas ; le runtime doit le refuser aussi.
    await expect(decideMail(MSG, "cancel", NOW)).rejects.toMatchObject({ code: "invalid_input" });
    expect(spy).not.toHaveBeenCalled();
  });

  it("la décision part en PATCH sur l'item, et l'action relue est celle appliquée", async () => {
    vi.stubGlobal("fetch", respond({ message: mailJson({ storedState: "approved", state: "approved" }), action: "approve" }));
    const result = await decideMail(MSG, "approve", NOW);
    expect(result.action).toBe("approve");
    expect(result.message.state).toBe("approved");
    const sent = callsOf(vi.mocked(globalThis.fetch as FetchFn))[0];
    expect(sent.url).toBe(`/api/mail/${MSG}`);
    expect(sent.init?.method).toBe("PATCH");
    expect(JSON.parse(String(sent.init?.body))).toEqual({ action: "approve" });
  });

  it("un écho d'action différent de la demande est un désaccord : il se refuse", async () => {
    vi.stubGlobal("fetch", respond({ message: mailJson({ storedState: "rejected", state: "rejected" }), action: "reject" }));
    await expect(decideMail(MSG, "approve", NOW)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("une seconde décision rend son code et son action VERBATIM", async () => {
    const reason = "Ce message a déjà reçu sa décision : une décision ne se réécrit pas.";
    vi.stubGlobal("fetch", refuse("conflict", reason, 409, { code: "already_decided", action: "reject" }));
    const err = await decideMail(MSG, "reject", NOW).catch((e) => e);
    expect(err.message).toBe(reason);
    expect(err.details).toEqual({ code: "already_decided", action: "reject" });
  });
});

describe("expédier : le seul verdict est le blocage MESURÉ", () => {
  it("sans fournisseur : `blocked`, son motif et ses clés manquantes, aucun identifiant de fournisseur", async () => {
    vi.stubGlobal(
      "fetch",
      respond({
        message: mailJson({ storedState: "blocked", state: "blocked", errorCode: SMTP_NOT_CONFIGURED, attempts: 1 }),
        outcome: "blocked",
        errorCode: SMTP_NOT_CONFIGURED,
        missing: ["KELYOS_SMTP_HOST"],
      }),
    );
    const result = await dispatchMail(MSG, NOW);
    expect(result.outcome).toBe("blocked");
    expect(result.errorCode).toBe(SMTP_NOT_CONFIGURED);
    expect(result.missing).toEqual(["KELYOS_SMTP_HOST"]);
    expect(result.message.providerMessageId).toBeNull();
    expect(result.message.smtpBlocked).toBe(true);
    expect(callsOf(vi.mocked(globalThis.fetch as FetchFn))[0].url).toBe(`/api/mail/${MSG}/dispatch`);
  });

  it("un verdict d'envoi réussi n'est pas représentable : `sent` se refuse", async () => {
    vi.stubGlobal(
      "fetch",
      respond({ message: mailJson(), outcome: "sent", errorCode: null, missing: [] }),
    );
    const err = await dispatchMail(MSG, NOW).catch((e) => e);
    expect(err.code).toBe("invalid_response");
    expect(err.message).toContain("sent");
  });

  it("un blocage SANS motif n'est pas un blocage : refus", async () => {
    vi.stubGlobal("fetch", respond({ message: mailJson(), outcome: "blocked", errorCode: null, missing: [] }));
    await expect(dispatchMail(MSG, NOW)).rejects.toMatchObject({ code: "invalid_response" });
  });
});

// ---------------------------------------------------------------- 6. Pureté du bundle

describe("aucun chemin de serveur dans le bundle, aucune liste recopiée", () => {
  it("le client n'importe ni base, ni dépôt, ni transport, ni module `node:`", () => {
    const source = clientSource();
    for (const forbidden of [/@\/lib\/db/, /mail\/repository/, /mail\/transport/, /from ["']node:/, /from ["']neon/]) {
      expect(source, `mailClient importe ${forbidden}`).not.toMatch(forbidden);
    }
  });

  it("le vocabulaire est IMPORTÉ du serveur, jamais réécrit dans le client", () => {
    const source = clientSource();
    expect(source).toMatch(/from "@\/lib\/mail\/limits"/);
    expect(source).toMatch(/from "@\/lib\/mail\/outbox"/);
    // `approval_required` n'apparaît pas dans le client : la liste des états est celle du serveur.
    expect(source).not.toContain("approval_required");
    expect(source).not.toMatch(/MAIL_STATE_LABELS\s*=\s*\{/);
  });
});
